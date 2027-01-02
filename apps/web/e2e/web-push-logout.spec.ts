import { expect, test, type Page } from '@playwright/test'

const api = 'http://127.0.0.1:4101'
const here = 'https://push.invalid/here'
const phone = 'https://push.invalid/phone'
const state = async (page: Page) => (await page.request.get(`${api}/__state`)).json()
const reset = (page: Page, value: object) => page.request.post(`${api}/__reset`, { data: { reviewLogin: true, ...value } })
const kept = async (page: Page) => (await state(page)).webPush.map((row: { owner: string; endpoint: string }) => `${row.owner} ${row.endpoint}`)
const subscribed = (page: Page) => page.evaluate(() => localStorage.getItem('fake-subscription'))

/** 진짜 푸시 서버 대신 구독 하나를 흉내 낸다. */
test.beforeEach(async ({ page }) => {
  await page.addInitScript((endpoint) => {
    const registration = { pushManager: { getSubscription: async () => localStorage.getItem('fake-subscription')
      ? { endpoint, unsubscribe: async () => { localStorage.removeItem('fake-subscription'); return true } } : null } }
    Object.defineProperty(navigator, 'serviceWorker', { value: {
      getRegistration: async () => registration, ready: Promise.resolve(registration), register: async () => registration, addEventListener() {},
    } })
  }, here)
})

async function signIn(page: Page) {
  await page.goto('/login/review?next=/me')
  await page.getByLabel('아이디 (Username)').fill('e2e-reviewer')
  await page.getByLabel('비밀번호 (Password)').fill('e2e-only-password')
  await page.getByRole('button', { name: '로그인 (Sign in)' }).click()
  await expect(page).toHaveURL(/:3100\/me$/)
}
async function logOut(page: Page) {
  await page.getByRole('banner').locator('button[aria-haspopup="menu"]', { hasText: '심사용 계정' }).click()
  await page.getByRole('menuitem', { name: '로그아웃' }).click()
  await expect(page).toHaveURL('http://127.0.0.1:3100/')
  await expect(page.getByRole('banner').getByRole('link', { name: '로그인' })).toBeVisible()
}

for (const webPushDown of [false, true])
  test(`logging out stops web push on this browser only${webPushDown ? ', also while the server fails' : ''}`, async ({ page }) => {
    await reset(page, { webPushDown, webPush: [{ owner: 'reviewer', endpoint: here }, { owner: 'reviewer', endpoint: phone }] })
    await signIn(page)
    await page.evaluate(() => localStorage.setItem('fake-subscription', '1'))
    await page.goto('/')
    await expect.poll(() => page.evaluate(() => localStorage.getItem('nearbook-web-push'))).toBe('reviewer')
    expect(await subscribed(page)).toBe('1')
    await logOut(page)
    expect(await subscribed(page)).toBeNull()
    expect(await kept(page)).toEqual(webPushDown ? [`reviewer ${here}`, `reviewer ${phone}`] : [`reviewer ${phone}`])
  })

test('signing in as someone else removes the web push the last account left here', async ({ page }) => {
  await reset(page, { webPush: [{ owner: 'last-reader', endpoint: here }] })
  await page.goto('/')
  await page.evaluate(() => { localStorage.setItem('fake-subscription', '1'); localStorage.setItem('nearbook-web-push', 'last-reader') })
  await signIn(page)
  await expect.poll(() => subscribed(page)).toBeNull()
})
