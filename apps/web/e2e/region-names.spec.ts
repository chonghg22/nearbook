import { test, expect, type Page } from '@playwright/test'

const fixture = 'http://127.0.0.1:4101'
test.beforeEach(async ({ request, context }) => {
  await request.post(`${fixture}/__reset`, { data: {} })
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.hostname === '127.0.0.1' && ['3100', '4101'].includes(url.port)) await route.continue()
    else await route.abort('blockedbyclient')
  })
})
const fits = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)

test('a district saved under its old name still works and shows the current one', async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem('nearbook_location_ctx', JSON.stringify({
      mode: 'region', regionSlug: '인천광역시/서구', lat: 37.54, lng: 126.67, label: '인천광역시 서구',
    }))
  )
  await page.goto('/')
  await expect(page.getByText('인천광역시 서해구', { exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: '내 동네 주변 도서관' })).toBeVisible()
})

test('광주 shows the approved name while the stored value and the request keep the old one', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: '내 동네·도서관 고르기' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: '광주(전남광주통합특별시)', exact: true }).click()
  const request = page.waitForRequest((sent) => sent.url().includes('/by-region'))
  await dialog.getByRole('button', { name: '북구', exact: true }).click()
  expect(new URL((await request).url()).searchParams.get('sido')).toBe('광주광역시')
  await expect(dialog.getByText('광주(전남광주통합특별시) 북구')).toBeVisible()
  await dialog.getByRole('button', { name: '북구 전체를 내 동네로 설정' }).click()
  await expect(page.getByText('광주(전남광주통합특별시) 북구', { exact: true })).toBeVisible()
  expect(await fits(page)).toBe(true)
  const saved = await page.evaluate(() => localStorage.getItem('nearbook_location_ctx'))
  expect(JSON.parse(saved!).regionSlug).toBe('광주광역시/북구')
})

test('the map filter offers the current Incheon districts and fits the screen', async ({ page }) => {
  await page.goto('/libraries')
  await page.getByLabel('시도').selectOption({ label: '전남(전남광주통합특별시)' })
  expect(await fits(page)).toBe(true)
  await page.getByLabel('시도').selectOption('인천광역시')
  await expect(page.getByLabel('시군구').locator('option')).toHaveText([
    '전체 시군구', '강화군', '검단구', '계양구', '남동구', '미추홀구', '부평구', '서해구', '연수구', '영종구', '옹진군', '제물포구',
  ])
})
