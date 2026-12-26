import { test, expect, type BrowserContext } from '@playwright/test'
import { createHmac } from 'node:crypto'

const base = 'http://127.0.0.1:3100'
// Optional: ACCOUNT_CAPTURE_DIR saves the screens of the mobile project for review.
const captures = process.env.ACCOUNT_CAPTURE_DIR
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
// Must match AUTH_JWT_SECRET in playwright.config.ts (isolated test value, not an account secret).
const E2E_AUTH_SECRET = 'isolated-e2e-auth-secret-0123456789abcdef'
async function signIn(context: BrowserContext) {
  const exp = Math.floor(Date.now() / 1000) + 3600
  const unsigned = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: 'leaver', sid: 's', prv: 'kakao', nick: '검증 독자', exp, iss: 'nearbook-api', aud: 'nearbook' })}`
  const value = `${unsigned}.${createHmac('sha256', E2E_AUTH_SECRET).update(unsigned).digest('base64url')}`
  await context.addCookies([{ name: 'nb_at', value, url: base, sameSite: 'Lax', httpOnly: true }])
}

test.beforeEach(async ({ context }) => {
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.hostname === '127.0.0.1' && ['3100', '4101'].includes(url.port)) await route.continue()
    else await route.abort('blockedbyclient')
  })
})

test('account menu → confirm → deleted and signed out', async ({ page, context }, info) => {
  const shot = async (name: string, fullPage = true) => {
    if (captures && info.project.name === 'mobile') await page.screenshot({ path: `${captures}/${name}.png`, fullPage, animations: 'disabled' })
  }
  await signIn(context)
  await page.goto('/me')
  await page.evaluate(() => localStorage.setItem('nearbook-anonymous-id', 'anon_before'))
  await page.getByRole('banner').locator('button[aria-haspopup="menu"]', { hasText: '검증 독자' }).click()
  const entry = page.getByRole('menuitem', { name: '계정 삭제' })
  await expect(entry).toBeVisible()
  await shot('1-menu', false)
  await entry.click()

  await expect(page).toHaveURL(/\/me\/delete-account$/)
  const submit = page.getByRole('button', { name: '계정 삭제', exact: true })
  await expect(submit).toBeDisabled()
  await shot('2-confirm')
  await page.getByRole('checkbox').check()
  await expect(submit).toBeEnabled()
  await shot('3-confirm-checked')

  // First attempt fails: nothing is claimed as deleted, the session stays and a retry is possible.
  await page.route('**/auth-api/account', (route) => route.fulfill({ status: 503, json: { error: 'unavailable' } }), { times: 1 })
  await submit.click()
  await expect(page.getByRole('main').getByRole('alert')).toContainText('확인하지 못했습니다')
  expect((await context.cookies()).some((cookie) => cookie.name === 'nb_at')).toBe(true)
  await shot('4-failed')

  await submit.click()
  await expect(page).toHaveURL(/\/account-deletion\/complete$/)
  await expect(page.getByRole('heading', { name: '계정을 삭제했습니다' })).toBeVisible()
  expect((await context.cookies()).some((cookie) => /^nb_(at|rt)$/.test(cookie.name))).toBe(false)
  expect(await page.evaluate(() => localStorage.getItem('nearbook-anonymous-id'))).not.toBe('anon_before')
  await expect(page.getByRole('banner').getByRole('link', { name: '로그인' })).toBeVisible()
  await shot('5-complete')

  await page.goto('/me/delete-account')
  await expect(page).toHaveURL(/\/login\?next=/)
})

test('the deletion guide is public and complete', async ({ page }, info) => {
  const response = await page.goto('/account-deletion')
  expect(response?.status()).toBe(200)
  const main = page.getByRole('main')
  await expect(main.getByRole('heading', { name: '계정 삭제 안내' })).toBeVisible()
  await expect(main).toContainText('우리동네책')
  await expect(main).toContainText('Jack Laps')
  for (const heading of ['직접 삭제하기', '로그인할 수 없을 때', '삭제되는 것', '남는 것과 그 이유', '카카오 연결 끊기'])
    await expect(main.getByRole('heading', { name: heading })).toBeVisible()
  await expect(main.locator('a[href^="mailto:"]')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  if (captures && info.project.name === 'mobile') await page.screenshot({ path: `${captures}/6-guide.png`, fullPage: true })
  await main.getByRole('link', { name: '계정 삭제하러 가기' }).click()
  await expect(page).toHaveURL(/\/login\?next=/)
})

test('a lost answer followed by an ended session never suggests signing in again', async ({ page, context }) => {
  await signIn(context)
  await page.goto('/me/delete-account')
  await page.getByRole('checkbox').check()
  const submit = page.getByRole('button', { name: '계정 삭제', exact: true })
  const alert = page.getByRole('main').getByRole('alert')
  await page.route('**/auth-api/account', (route) => route.abort('connectionreset'), { times: 1 })
  await submit.click()
  await expect(alert).toContainText('확인하지 못했습니다')
  await page.route('**/auth-api/account', (route) => route.fulfill({ status: 401, json: {} }), { times: 1 })
  await submit.click()
  await expect(alert).toContainText('이미 삭제됐을 수 있습니다')
  await expect(alert).toContainText('로그인하지 말고')
})

for (const signedIn of [true, false]) {
  test(`feedback sent ${signedIn ? 'while signed in carries the account token' : 'without login stays anonymous'}`, async ({ page, context }) => {
    if (signedIn) await signIn(context)
    await page.goto('/feedback')
    await page.getByLabel(/^제목/).fill('검증 제목')
    await page.getByLabel(/^내용/).fill('검증 본문입니다')
    const sent = page.waitForRequest((request) => request.method() === 'POST' && new URL(request.url()).pathname === '/api/feedback')
    await page.getByRole('button', { name: '의견 보내기' }).click()
    const authorization = (await sent).headers().authorization
    const token = (await context.cookies()).find((cookie) => cookie.name === 'nb_at')?.value
    expect(authorization).toBe(signedIn ? `Bearer ${token}` : undefined)
    await expect(page.getByRole('heading', { name: '소중한 의견 감사합니다!' })).toBeVisible()
  })
}
