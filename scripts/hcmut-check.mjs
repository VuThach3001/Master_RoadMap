import { chromium } from 'playwright'

const mybk = 'https://mybk.hcmut.edu.vn'
const lms = 'https://lms.hcmut.edu.vn'
const cas = 'https://sso.hcmut.edu.vn'
const username = process.env.HCMUT_USERNAME
const password = process.env.HCMUT_PASSWORD
const formCheck = process.argv.includes('--form-check')

const portals = [
  {
    name: 'MyBK registration',
    target: new URL('/dkmh/dangKyMonHocForm.action', mybk),
    markerState: 'attached',
    verify: (page) => page.locator('select, [role="listbox"], table').filter({
      hasText: /HK\s*\d{3}|đợt\s*\d/i,
    }).first(),
  },
  {
    name: 'MyBK timetable',
    target: new URL('/app/he-thong-quan-ly/sinh-vien/tkb', mybk),
    entry: '/app/login',
    loginLink: 'a[href$="/app/login?type=cas"]',
    verify: (page) => page.getByRole('table').filter({ hasText: /mã môn|môn học|học phần/i }).first(),
  },
  {
    name: 'BK-LMS courses',
    target: new URL('/my/courses.php', lms),
    entry: '/login/index.php',
    loginLink: 'a[href$="/login/index.php?authCAS=CAS"]',
    verify: (page) => page.locator('main a[href*="/course/view.php?id="], #region-main a[href*="/course/view.php?id="]').first(),
  },
]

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
    await portal.verify(page).waitFor({ state: portal.markerState ?? 'visible' })
    console.log(portal.name + ' — protected content verified')
  } catch {
    if (stage === 'waiting for the protected page content') {
      console.error(portal.name + ' — protected page address reached, content marker not confirmed')
      return false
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
    for (const portal of portals) {
      if (await checkPortal(page, portal) === false) process.exitCode = 1
    }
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
