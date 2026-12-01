import { chromium } from 'playwright'
import { createCipheriv, createPublicKey, publicEncrypt, randomBytes } from 'node:crypto'
import { writeFile } from 'node:fs/promises'

const mybk = 'https://mybk.hcmut.edu.vn'
const lms = 'https://lms.hcmut.edu.vn'
const cas = 'https://sso.hcmut.edu.vn'
const username = process.env.HCMUT_USERNAME
const password = process.env.HCMUT_PASSWORD
const formCheck = process.argv.includes('--form-check')
const reportPublicKey = process.env.HCMUT_REPORT_PUBLIC_KEY

const portals = [
  {
    name: 'MyBK registration',
    target: new URL('/dkmh/dangKyMonHocForm.action', mybk),
    markerState: 'attached',
    verify: (page) => page.locator('select, [role="listbox"], table').filter({
      hasText: /HK\s*\d{3}|đợt\s*\d/i,
    }).first(),
    sample: (page, marker) => marker.evaluate((element) => {
      const round = /HK\s*\d{3}|đợt\s*\d/i
      return [...element.querySelectorAll('option, [role="option"], tr')]
        .map((item) => item.textContent.replace(/\s+/g, ' ').trim())
        .filter((label) => round.test(label))
        .slice(0, 3)
    }),
  },
  {
    name: 'MyBK timetable',
    target: new URL('/app/he-thong-quan-ly/sinh-vien/tkb', mybk),
    entry: '/app/login',
    loginLink: 'a[href$="/app/login?type=cas"]',
    verify: (page) => page.getByRole('table').filter({ hasText: /mã môn|môn học|học phần/i }).first(),
    sample: sampleTimetable,
  },
  {
    name: 'BK-LMS courses',
    target: new URL('/my/courses.php', lms),
    entry: '/login/index.php',
    loginLink: 'a[href$="/login/index.php?authCAS=CAS"]',
    verify: (page) => page.locator('main a[href*="/course/view.php?id="], #region-main a[href*="/course/view.php?id="]').first(),
    sample: sampleLms,
  },
]

async function sampleTimetable(page, headingTable) {
  const headers = await headingTable.locator('th').allTextContents()
  const classRows = page.locator('table tr:visible').filter({
    has: page.locator('td').filter({ hasText: /^\s*[A-Z]{2,4}\s*\d{3,5}\s*$/ }),
  })
  await classRows.first().waitFor({ state: 'visible' })
  const rows = await classRows.evaluateAll((elements) => elements.slice(0, 3).map((row) =>
    [...row.cells].map((cell) => cell.innerText.replace(/\s+/g, ' ').trim())))
  return { headers, rows }
}

async function sampleLms(page, course) {
  const courseSample = await course.evaluate((link) => ({
    title: link.innerText.trim(),
    link: link.href,
  }))
  const calendarUrl = new URL('/calendar/view.php?view=upcoming', lms)
  const response = await page.goto(calendarUrl.href, { waitUntil: 'domcontentloaded' }).catch(() => null)
  const current = new URL(page.url())
  if (!response?.ok() || current.origin !== lms || current.pathname !== calendarUrl.pathname) {
    return { course: courseSample, calendar: 'unavailable' }
  }
  const events = await page.locator('#region-main a[href*="/mod/assign/view.php"], #region-main a[href*="/mod/quiz/view.php"]')
    .evaluateAll((links) => links.slice(0, 3).map((link) => {
      const detailPage = new URL(link.href)
      detailPage.search = new URLSearchParams({ id: detailPage.searchParams.get('id') })
      return {
        link: detailPage.href,
        eventText: link.closest('.event, article, .card')?.innerText.trim().slice(0, 500) ?? '',
      }
    }))
  return { course: courseSample, events }
}

async function writeEncryptedSample(samples) {
  const recipient = createPublicKey({ key: Buffer.from(reportPublicKey, 'base64'), format: 'der', type: 'spki' })
  if (recipient.asymmetricKeyType !== 'rsa' || recipient.asymmetricKeyDetails.modulusLength < 3072) throw new Error()
  const contentKey = randomBytes(32)
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', contentKey, iv)
  const payload = JSON.stringify({ checkedAt: new Date().toISOString(), samples })
  const ciphertext = Buffer.concat([cipher.update(payload, 'utf8'), cipher.final()])
  const wrappedKey = publicEncrypt({ key: recipient, oaepHash: 'sha256' }, contentKey)
  const envelope = Object.fromEntries(Object.entries({
    wrappedKey, iv, tag: cipher.getAuthTag(), ciphertext,
  }).map(([name, value]) => [name, value.toString('base64')]))
  await writeFile(process.env.HCMUT_REPORT_PATH, JSON.stringify(envelope), { flag: 'wx' })
}

function isCas(url) {
  return [cas, mybk].includes(url.origin) && /^\/cas\/login(?:;jsessionid=[^/]+)?$/.test(url.pathname)
}

function isPortalPage(url, portal) {
  return url.origin === portal.target.origin && !isCas(url) &&
    url.pathname !== portal.entry && url.pathname !== '/login/index.php'
}

async function checkPortal(page, portal) {
  let stage = 'opening the protected page'
  try {
    const response = await page.goto(portal.target.href, { waitUntil: 'domcontentloaded' })
    if (!response?.ok()) throw new Error()

    const landed = new URL(page.url())
    if (landed.origin === portal.target.origin && landed.pathname === portal.entry) {
      stage = 'following the HCMUT sign-in link'
      const link = page.locator(portal.loginLink)
      const destination = new URL(await link.getAttribute('href'), landed)
      if (destination.origin !== portal.target.origin || destination.pathname !== portal.entry) throw new Error()
      await link.click()
      await page.waitForURL((url) => isCas(url) || isPortalPage(url, portal))
    }

    if (isCas(new URL(page.url()))) {
      stage = 'checking the HCMUT sign-in form'
      const form = page.locator('form#fm1')
      const userField = form.locator('input[name="username"]')
      const passwordField = form.locator('input[name="password"][type="password"]')
      const submit = form.locator('input[type="submit"], button[type="submit"]')
      await userField.waitFor({ state: 'visible' })
      await passwordField.waitFor({ state: 'visible' })
      await submit.waitFor({ state: 'visible' })

      const current = new URL(page.url())
      const action = await form.evaluate((element) => ({
        url: element.action,
        method: element.method,
        submitOverridesAction: Boolean(element.querySelector('[formaction], [formmethod]')),
      }))
      const destination = new URL(action.url)
      if (!isCas(current) || !isCas(destination) || current.origin !== destination.origin ||
          action.method !== 'post' || action.submitOverridesAction) throw new Error()
      if (formCheck) {
        console.log(portal.name + ' — HCMUT sign-in form found at ' + current.origin)
        return
      }

      stage = 'waiting for HCMUT to accept the sign-in without a prompt'
      await userField.fill(username)
      await passwordField.fill(password)
      await submit.click()
      await page.waitForURL((url) => isPortalPage(url, portal))

      stage = 'reopening the protected page'
      const protectedResponse = await page.goto(portal.target.href, { waitUntil: 'domcontentloaded' })
      if (!protectedResponse?.ok()) throw new Error()
    }

    stage = 'confirming the protected page address'
    const result = new URL(page.url())
    if (formCheck || result.origin !== portal.target.origin || result.pathname !== portal.target.pathname) throw new Error()
    stage = 'waiting for the protected page content'
    const marker = portal.verify(page)
    await marker.waitFor({ state: portal.markerState ?? 'visible' })
    console.log(portal.name + ' — protected content verified')
    if (reportPublicKey) {
      stage = 'reading the requested sample'
      return { source: portal.name, url: portal.target.href, data: await portal.sample(page, marker) }
    }
  } catch {
    if (stage === 'waiting for the protected page content') {
      console.error(portal.name + ' — protected page address reached, content marker not confirmed')
      return false
    }
    if (stage === 'reading the requested sample') {
      console.error(portal.name + ' — sample unavailable')
      return { source: portal.name, url: portal.target.href, status: 'sample unavailable' }
    }
    // Playwright error details can contain URLs, selectors, and field values.
    throw new Error(portal.name + ' — stopped while ' + stage)
  }
}

async function main() {
  if (!formCheck && (!username || !password)) {
    console.error('Set both HCMUT_USERNAME and HCMUT_PASSWORD as GitHub Actions secrets.')
    process.exitCode = 1
    return
  }

  const browser = await chromium.launch(process.env.HCMUT_PROBE_BROWSER ? {
    executablePath: process.env.HCMUT_PROBE_BROWSER,
  } : {})
  try {
    const context = await browser.newContext()
    const page = await context.newPage()
    page.setDefaultTimeout(20_000)
    page.setDefaultNavigationTimeout(25_000)
    const samples = []
    for (const portal of portals) {
      const sample = await checkPortal(page, portal)
      if (sample === false) process.exitCode = 1
      if (sample) samples.push(sample)
    }
    if (reportPublicKey && samples.length && !process.exitCode) await writeEncryptedSample(samples)
  } finally {
    await browser.close()
  }
}

main().catch((error) => {
  // Surface only error messages created by the checks themselves.
  const failedCheck = portals.some(({ name }) => error?.message?.startsWith(name + ' — stopped while '))
  console.error(failedCheck ? error.message : 'Could not run the browser check.')
  process.exitCode = 1
})
