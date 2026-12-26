import { test, expect, type Page } from '@playwright/test'

// 이 시험은 화면 밀림(CLS)만 본다. 스크립트와 검색 응답을 늦춰 임시 화면과 뼈대가 반드시 그려지게 한다.
const books = Array.from({ length: 10 }, (_, i) => ({
  isbn: `97911611${String(i).padStart(5, '0')}`,
  title: `밀림 검증 책 ${i + 1}`,
  author: '검증 저자',
  publisher: '검증 출판사',
  coverUrl: null,
  exactMatch: true,
}))

type Shift = { value: number; nodes: string[] }

async function openSlowly(page: Page, path: string) {
  await page.addInitScript(() => {
    const shifts: Shift[] = []
    Object.assign(window, { __shifts: shifts })
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean; sources: { node: Node | null }[] })[]) {
        if (!entry.hadRecentInput) shifts.push({ value: entry.value, nodes: entry.sources.map(({ node }) => node?.nodeName ?? 'removed') })
      }
    }).observe({ type: 'layout-shift', buffered: true })
  })
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.hostname !== '127.0.0.1' || !['3100', '4101'].includes(url.port)) return route.abort('blockedbyclient')
    if (url.pathname.startsWith('/_next/static/') && url.pathname.endsWith('.js')) await new Promise((done) => setTimeout(done, 700))
    if (url.pathname === '/api/search') {
      await new Promise((done) => setTimeout(done, 700))
      return route.fulfill({ json: { data: { items: books, total: 25, page: 1, pageSize: 10 } } })
    }
    return route.continue()
  })
  await page.goto(path, { waitUntil: 'commit' })
  // 임시 화면이 실제로 그려진 뒤에 본문으로 바뀌어야 의미 있는 시험이다.
  await expect(page.locator('[data-search-fallback]')).toBeVisible()
  await expect(page.getByRole('contentinfo')).toBeHidden()
}

async function expectNoShift(page: Page) {
  await expect(page.locator('[data-search-fallback]')).toHaveCount(0)
  await expect(page.locator('body > footer')).toHaveCSS('visibility', 'visible')
  await page.waitForTimeout(300)
  const shifts = await page.evaluate(() => (window as unknown as { __shifts: Shift[] }).__shifts)
  expect(shifts.reduce((sum, shift) => sum + shift.value, 0), JSON.stringify(shifts)).toBeLessThan(0.02)
}

for (const [width, height] of [[360, 800], [412, 915], [1280, 900], [1920, 1080]] as const) {
  test(`search does not shift while loading at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await openSlowly(page, `/search?q=${encodeURIComponent('밀림 검증')}`)
    await expect(page.getByText('검색 중...', { exact: false })).toBeVisible()
    await expect(page.getByText('검색결과 25건', { exact: false })).toBeVisible()
    await expectNoShift(page)
  })

  test(`search without a query does not shift while loading at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await openSlowly(page, '/search')
    await expect(page.getByText('인기 검색어')).toBeVisible()
    await expectNoShift(page)
  })
}
