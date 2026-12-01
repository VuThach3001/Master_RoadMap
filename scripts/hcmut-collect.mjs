export async function collectRegistration(page, marker) {
  const rounds = await marker.evaluate((element) => {
    const round = /HK\s*\d{3}|đợt\s*\d/i
    return [...element.querySelectorAll('option, [role="option"], tr')]
      .map((item) => {
        const fields = item.cells?.length ? [...item.cells] : [item]
        return fields.map((field) => field.textContent.replace(/\s+/g, ' ').trim())
      })
      .filter((fields) => round.test(fields.join(' ')) || (fields.length >= 4 && /^\d+$/.test(fields[0])))
  })
  return { status: rounds.length ? 'ok' : 'unavailable', rounds }
}

function visibleTimetableRows(previousRowsJson = null) {
  const rows = [...document.querySelectorAll('table tbody tr')].flatMap((row) => {
    if (!row.getClientRects().length) return []
    const cells = [...row.querySelectorAll(':scope > td')].map((cell) => cell.innerText.replace(/\s+/g, ' ').trim())
    return cells.length >= 6 && cells.filter(Boolean).length >= 4 ? [cells] : []
  })
  return previousRowsJson === null ? rows : rows.length > 0 && JSON.stringify(rows) !== previousRowsJson
}

export async function collectTimetable(page, headerTable) {
  const headers = await headerTable.locator('th').allTextContents()
  const semesterSelect = page.locator('select:visible').filter({
    has: page.locator('option').filter({ hasText: /\b20\d{3}\b|20\d{2}\s*[-–]\s*20\d{2}/ }),
  }).first()
  if (await semesterSelect.count()) {
    const current = await semesterSelect.inputValue()
    if (!current) {
      const term = await semesterSelect.locator('option:not([disabled])').evaluateAll((options) => {
        return options.find((option) => option.value && /20\d{2}/.test(option.textContent))?.value
      })
      if (term) await semesterSelect.selectOption(term)
    }
  }
  if (!(await page.evaluate(visibleTimetableRows)).length) {
    const show = page.getByRole('button', { name: /^(xem(?: thời khóa biểu| tkb)?|tra cứu)$/i }).filter({ visible: true })
    if (await show.count() === 1 && await show.isEnabled()) await show.click()
  }
  const rows = []
  const seen = new Set()
  const next = page.locator(
    '.ant-pagination-next button, .p-paginator-next, .MuiTablePagination-actions button[title*="next" i], ' +
    'button[aria-label="Next page" i], button[aria-label="Trang sau" i], button[title="Trang sau" i]',
  ).filter({ visible: true }).first()
  let previousRows = []
  let pages = 0
  let status = 'ok'
  try {
    for (; pages < 20;) {
      await page.waitForFunction(visibleTimetableRows, JSON.stringify(previousRows))
      const pageRows = await page.evaluate(visibleTimetableRows)
      for (const row of pageRows) {
        const key = JSON.stringify(row)
        if (!seen.has(key)) rows.push(row)
        seen.add(key)
      }
      pages += 1
      if (!await next.count() || !await next.isEnabled()) break
      if (pages === 20) {
        status = 'partial'
        break
      }
      previousRows = pageRows
      await next.click()
    }
  } catch {
    status = rows.length ? 'partial' : 'unavailable'
  }
  const pageDetails = await page.evaluate(() => ({
    visibleTables: [...document.querySelectorAll('table')].filter((table) => table.getClientRects().length)
      .map((table) => ({ headRows: table.tHead?.rows.length ?? 0, bodyRows: table.tBodies[0]?.rows.length ?? 0 })),
    semesterControls: [...document.querySelectorAll('select, [role="combobox"]')]
      .filter((control) => control.getClientRects().length)
      .map((control) => (control.selectedOptions?.[0]?.textContent || control.textContent || '').trim().slice(0, 100))
      .slice(0, 5),
    updateText: document.body.innerText.split('\n').find((line) => /cập nhật|last update/i.test(line))?.trim(),
    notices: [...document.querySelectorAll('[role="alert"], .ant-empty-description, .p-datatable-emptymessage')]
      .filter((element) => element.getClientRects().length)
      .map((element) => element.innerText.trim().slice(0, 180)).filter(Boolean).slice(0, 5),
  }))
  return { status, headers, rows, pages, ...pageDetails }
}

function moodleActivityLink(href, origin) {
  const url = new URL(href, origin)
  const id = url.searchParams.get('id')
  if (url.origin !== origin || !id || !/^\d+$/.test(id)) return null
  url.search = new URLSearchParams({ id })
  url.hash = ''
  return url.href
}

async function collectActivityDetails(page, link) {
  const requested = new URL(link)
  const response = await page.goto(link, { waitUntil: 'domcontentloaded' }).catch(() => null)
  const current = new URL(page.url())
  if (!response?.ok() || current.origin !== requested.origin || current.pathname !== requested.pathname ||
      current.searchParams.get('id') !== requested.searchParams.get('id')) {
    return { status: 'unavailable' }
  }
  return page.evaluate(() => {
    const wanted = /^(due(?: date)?|submission status|ngày đến hạn|hạn chót|hạn cuối|hạn nộp|thời hạn|trạng thái (?:nộp bài|bài nộp)|tình trạng nộp bài|ngày nộp|phải nộp|đến hạn)\b/iu
    const entries = [...document.querySelectorAll('#region-main tr, .submissionstatustable tr')].map((row) =>
      [...row.cells].map((cell) => cell.innerText.trim()))
    for (const element of document.querySelectorAll('.activity-dates > div, [data-region="activity-dates"] > div')) {
      const label = element.querySelector('strong, b, .font-weight-bold')?.innerText.trim()
      const value = label ? element.innerText.trim().slice(label.length).replace(/^:\s*/, '').trim() : ''
      entries.push([label, value])
    }
    const fields = Object.fromEntries(entries.flatMap(([label, value]) => {
      return label && value && wanted.test(label.replace(/:$/, '') + ' ') ? [[label.replace(/:$/, ''), value]] : []
    }))
    const title = document.querySelector('#page-header h1, main h1, h1')?.textContent.trim() ?? ''
    return { status: Object.keys(fields).length ? 'ok' : 'calendar-only', title, fields }
  })
}

export async function collectLms(page, courseMarker) {
  const origin = new URL(page.url()).origin
  const courseLinks = 'main a[href*="/course/view.php?id="], #region-main a[href*="/course/view.php?id="]'
  await courseMarker.waitFor({ state: 'visible' })
  const courses = await page.locator(courseLinks).evaluateAll((links) => links.map((link) => ({
    title: link.innerText.trim(),
    link: link.href,
  })))
  const coursesByLink = new Map(courses.filter(({ title }) => title).map(({ title, link }) =>
    [moodleActivityLink(link, origin), title]))
  coursesByLink.delete(null)

  const calendarUrl = new URL('/calendar/view.php?view=upcoming', origin)
  const response = await page.goto(calendarUrl.href, { waitUntil: 'domcontentloaded' }).catch(() => null)
  const current = new URL(page.url())
  if (!response?.ok() || current.origin !== origin || current.pathname !== calendarUrl.pathname) {
    return { status: 'partial', courses: Object.fromEntries(coursesByLink), calendar: 'unavailable', events: [] }
  }
  const listed = await page.locator('#region-main a[href*="/mod/assign/view.php"], #region-main a[href*="/mod/quiz/view.php"]')
    .evaluateAll((links) => links.map((link) => ({
      href: link.href,
      calendarText: link.closest('.event, article, .card')?.innerText.trim() ?? '',
    })))
  const eventsByLink = new Map()
  for (const { href, calendarText } of listed) {
    const link = moodleActivityLink(href, origin)
    if (link && calendarText) eventsByLink.set(link, { link, calendarText })
  }
  const events = [...eventsByLink.values()]
  for (const event of events.slice(0, 10)) {
    event.details = await collectActivityDetails(page, event.link)
  }
  return {
    status: events.length > 10 || events.some((event) => event.details?.status === 'unavailable') ? 'partial' : 'ok',
    courses: Object.fromEntries(coursesByLink),
    calendar: calendarUrl.href,
    events,
  }
}
