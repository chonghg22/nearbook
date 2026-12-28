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

async function openSlowly(page: Page, path: string, items = books, total = 25) {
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
      return route.fulfill({ json: { data: { items, total, page: 1, pageSize: 10 } } })
    }
    return route.continue()
  })
  await page.goto(path, { waitUntil: 'commit' })
  // 임시 화면이 실제로 그려진 뒤에 본문으로 바뀌어야 의미 있는 시험이다.
  await expect(page.locator('[data-search-fallback]')).toBeVisible()
  await expect(page.getByRole('contentinfo')).toBeHidden()
}

async function expectNoShift(page: Page, limit = 0.04) {
  await expect(page.locator('[data-search-fallback]')).toHaveCount(0)
  await expect(page.locator('body > footer')).toHaveCSS('visibility', 'visible')
  await page.waitForTimeout(300)
  const shifts = await page.evaluate(() => (window as unknown as { __shifts: Shift[] }).__shifts)
  expect(shifts.reduce((sum, shift) => sum + shift.value, 0), JSON.stringify(shifts)).toBeLessThan(limit)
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

  // 결과가 뼈대보다 짧으면 목록 아래 안내 문구는 올라오지만, 푸터가 끌려 올라와서는 안 된다.
  test(`search with one result does not pull the footer up at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await openSlowly(page, `/search?q=${encodeURIComponent('밀림 검증')}`, books.slice(0, 1), 1)
    await expect(page.getByText('검색 중...', { exact: false })).toBeVisible()
    await expect(page.getByText('검색결과 1건', { exact: false })).toBeVisible()
    await expectNoShift(page, 0.1)
  })
}

test('the footer returns when automatic checking for more books stops', async ({ page }) => {
  await page.clock.install()
  let requests = 0
  await page.route('**/api/search?*', async (route) => {
    requests += 1
    await route.fulfill({ json: { data: { items: [], total: 0, page: 1, pageSize: 10, enrichmentPending: true } } })
  })
  await page.goto(`/search?q=${encodeURIComponent('없는 책')}`)
  const footer = page.locator('body > footer')
  await expect(page.getByText('추가 도서 정보를 확인하고 있습니다', { exact: false })).toBeVisible()
  await expect(footer).toHaveCSS('visibility', 'hidden')
  // 처음 한 번과 자동 확인 15번. 2초 간격은 가짜 시계로 넘긴다.
  await expect.poll(async () => { await page.clock.runFor(1000); return requests }, { intervals: [50], timeout: 30000 }).toBe(16)
  await expect(page.getByText('추가 도서 확인이 지연되고 있습니다', { exact: false })).toBeVisible()
  await expect(footer).toHaveCSS('visibility', 'visible')
  await page.getByRole('button', { name: '다시 시도', exact: true }).click()
  await expect(page.getByText('추가 도서 정보를 확인하고 있습니다', { exact: false })).toBeVisible()
  await expect(footer).toHaveCSS('visibility', 'hidden')
})

test('the footer returns when scripts cannot be loaded', async ({ page }) => {
  await page.route('**/_next/static/**/*.js*', (route) => route.abort())
  await page.goto('/search')
  await expect(page.locator('[data-search-fallback]')).toBeVisible()
  // 실제로 기다리지 않고 CSS 애니메이션의 시간을 옮겨 앞뒤를 본다.
  const at = (ms: number) => page.evaluate((time) => {
    const footer = document.querySelector('body > footer')!
    const [reveal] = footer.getAnimations()
    reveal!.currentTime = time
    return getComputedStyle(footer).visibility
  }, ms)
  expect(await at(19000)).toBe('hidden')
  expect(await at(20100)).toBe('visible')
})
