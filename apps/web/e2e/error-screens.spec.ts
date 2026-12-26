import { expect, test, type Page } from '@playwright/test'

async function expectNoLeakOrOverflow(page: Page) {
  const text = await page.locator('body').innerText()
  expect(text).not.toMatch(/fixture-internal-detail|undefined|TypeError|digest|127\.0\.0\.1|This page could not be found|Application error/i)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
}

for (const [name, path] of [
  ['unknown address', '/no-such-page'],
  ['unknown address with several parts', '/a/b/c'],
  ['unknown region', '/region/atlantis'],
  ['unknown notice', '/notices/999999'],
] as const) {
  test(`${name}: Korean 404 that stays out of search results`, async ({ page }) => {
    const response = await page.goto(path)
    expect(response?.status()).toBe(404)
    await expect(page.getByRole('heading', { level: 1, name: '찾는 화면이 없어요' })).toBeVisible()
    const robots = await page.locator('meta[name="robots"]').evaluateAll((tags) => tags.map((tag) => tag.getAttribute('content')))
    expect(robots.length).toBeGreaterThan(0)
    for (const content of robots) expect(content).toContain('noindex')
    await expectNoLeakOrOverflow(page)

    const main = page.getByRole('main')
    await expect(main.getByRole('link', { name: '홈으로' })).toHaveAttribute('href', '/')
    await main.getByRole('link', { name: '책 검색' }).click()
    await expect(page).toHaveURL(/\/search$/)
  })
}

test('page error: Korean guidance inside the usual layout, and retry loads the page again', async ({ page }) => {
  await page.goto('/notices/500')
  await expect(page.getByRole('heading', { level: 1, name: '화면을 열지 못했어요' })).toBeVisible()
  await expect(page.getByRole('banner')).toBeVisible()
  await expect(page.getByRole('contentinfo')).toBeVisible()
  await expectNoLeakOrOverflow(page)

  const reload = page.waitForRequest((request) => request.isNavigationRequest() && request.url().endsWith('/notices/500'))
  await page.getByRole('button', { name: '다시 시도' }).click()
  await reload
  await page.getByRole('main').getByRole('link', { name: '홈으로' }).click()
  await expect(page).toHaveURL(/3100\/$/)
  await expect(page.getByRole('heading', { name: '화면을 열지 못했어요' })).toHaveCount(0)
})

test('layout error: standalone Korean screen that recovers on retry', async ({ page }) => {
  // The install prompt in the root layout calls this on every page; failing it takes the layout itself down.
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('fixed')) window.matchMedia = () => { throw new Error('fixture-internal-detail') }
  })
  await page.goto('/qna')
  await expect(page.getByRole('heading', { level: 1, name: '화면을 열지 못했어요' })).toBeVisible()
  await expect(page).toHaveTitle('화면을 열지 못했어요 | 우리동네책')
  await expect(page.locator('html')).toHaveAttribute('lang', 'ko')
  await expect(page.getByRole('contentinfo')).toHaveCount(0)
  await expectNoLeakOrOverflow(page)
  await expect(page.getByRole('link', { name: '책 검색' })).toHaveAttribute('href', '/search')
  await expect(page.getByRole('link', { name: '홈으로' })).toHaveAttribute('href', '/')
  // Styles must come with the screen, not from the layout it replaces.
  expect(await page.getByRole('button', { name: '다시 시도' }).evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgb(47, 112, 79)')

  await page.evaluate(() => sessionStorage.setItem('fixed', '1'))
  await page.getByRole('button', { name: '다시 시도' }).click()
  await expect(page.getByRole('contentinfo')).toBeVisible()
  await expect(page.getByRole('heading', { name: '화면을 열지 못했어요' })).toHaveCount(0)
})
