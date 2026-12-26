import { test, expect, type Page } from '@playwright/test'

const api = 'http://127.0.0.1:4101'
const reset = (page: Page, state: object) => page.request.post(`${api}/__reset`, { data: state })

test.beforeEach(async ({ context }) => {
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.hostname === '127.0.0.1' && ['3100', '4101'].includes(url.port)) await route.continue()
    else await route.abort('blockedbyclient')
  })
})
test.afterEach(({ page }) => reset(page, {}))

test('a reviewer finds the link, recovers from a typo and lands on the saved page', async ({ page, context }) => {
  await reset(page, { reviewLogin: true })
  await page.goto('/login?next=/me/wishlist')
  await page.getByRole('link', { name: '심사용 로그인 (Reviewer sign-in)' }).click()
  await expect(page.getByRole('heading', { name: '심사용 로그인' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

  await page.getByLabel('아이디 (Username)').fill('e2e-reviewer')
  await page.getByLabel('비밀번호 (Password)').fill('wrong')
  const submit = page.getByRole('button', { name: '로그인 (Sign in)' })
  await submit.click()
  await expect(page.getByRole('main').getByRole('alert')).toContainText('Incorrect username or password')
  expect((await context.cookies()).some((cookie) => cookie.name.startsWith('nb_'))).toBe(false)

  await page.getByLabel('비밀번호 (Password)').fill('e2e-only-password')
  await submit.click()
  await expect(page).toHaveURL(/\/me\/wishlist$/)
  await expect(page.getByText('독자 reviewer의 비공개 책')).toBeVisible()
  const cookies = await context.cookies()
  expect(cookies.filter((cookie) => /^nb_(at|rt)$/.test(cookie.name)).every((cookie) => cookie.httpOnly)).toBe(true)
  expect(page.url()).not.toContain('password')
})

test('nothing about it exists while it is off', async ({ page }) => {
  await reset(page, {})
  await page.goto('/login')
  await expect(page.getByRole('button', { name: /카카오로 시작하기/ })).toBeVisible()
  await expect(page.getByText(/심사용|Reviewer/)).toHaveCount(0)
  await page.goto('/login/review')
  await expect(page.getByLabel('비밀번호 (Password)')).toHaveCount(0)
  const response = await page.request.post('/auth-api/review-login', {
    headers: { origin: 'http://127.0.0.1:3100' }, data: { username: 'e2e-reviewer', password: 'e2e-only-password' },
  })
  expect(response.status()).toBe(404)
})
