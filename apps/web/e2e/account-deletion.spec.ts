import { test, expect, type BrowserContext, type Page } from '@playwright/test'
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

const reference = (page: Page) => page.evaluate(() => ({
  mine: localStorage.getItem('nearbook_location_ctx')?.includes('111314') ?? false,
  search: localStorage.getItem('nearbook_search_library') !== null,
}))
async function chooseLibraryBeforeSignIn(page: Page) {
  await page.goto('/library/111314')
  await page.getByRole('button', { name: '내 도서관으로 설정' }).click()
  await expect(page.getByText('내 도서관으로 설정했습니다')).toBeVisible()
  await page.goto('/library/111315')
  const search = page.getByRole('searchbox', { name: '이 도서관에서 책 찾기' })
  await search.fill('회귀')
  await search.press('Enter')
  await expect(page).toHaveURL(/\/search\?/)
  await page.evaluate(() => localStorage.setItem('preferredMap', 'naver'))
  expect(await reference(page)).toEqual({ mine: true, search: true })
}

test('my library on this device survives a failed deletion and goes with the account', async ({ page, context }) => {
  await chooseLibraryBeforeSignIn(page)
  await signIn(context)
  const otherTab = await context.newPage()
  await otherTab.goto('/book/9791161571195')
  await expect(otherTab.getByRole('article', { name: '내 도서관 검증 도서관', exact: true })).toBeVisible()

  await page.goto('/me/delete-account')
  await expect(page.getByRole('main')).toContainText('기기에 저장된 내 도서관')
  await page.getByRole('checkbox').check()
  const submit = page.getByRole('button', { name: '계정 삭제', exact: true })
  await page.route('**/auth-api/account', (route) => route.fulfill({ status: 503, json: {} }), { times: 1 })
  await submit.click()
  await expect(page.getByRole('main').getByRole('alert')).toBeVisible()
  expect(await reference(page)).toEqual({ mine: true, search: true })

  await submit.click()
  await expect(page).toHaveURL(/\/account-deletion\/complete$/)
  expect(await reference(page)).toEqual({ mine: false, search: false })
  expect(await page.evaluate(() => localStorage.getItem('preferredMap'))).toBe('naver') // the guide says this stays
  await expect(otherTab).toHaveURL(`${base}/`) // an open tab does not keep showing it either
  for (const tab of [otherTab, page]) {
    await tab.goto('/')
    await expect(tab.getByText('내 동네를 아직 고르지 않았어요')).toBeVisible()
  }
  await page.goto('/book/9791161571195')
  await expect(page.getByRole('link', { name: '검증 도서관', exact: true })).toBeVisible()
  await expect(page.getByRole('article', { name: /^내 도서관/ })).toHaveCount(0)
  await page.goto('/library/111314')
  await expect(page.getByRole('button', { name: '내 도서관으로 설정' })).toBeVisible()
})

test('logging out keeps my library on this device', async ({ page, context }) => {
  await chooseLibraryBeforeSignIn(page)
  await signIn(context)
  await page.goto('/me')
  await page.getByRole('banner').locator('button[aria-haspopup="menu"]', { hasText: '검증 독자' }).click()
  await page.getByRole('menuitem', { name: '로그아웃' }).click()
  await expect(page.getByRole('banner').getByRole('link', { name: '로그인' })).toBeVisible()
  expect(await reference(page)).toEqual({ mine: true, search: true })
  await page.goto('/')
  await expect(page.getByRole('heading', { name: '내 도서관 주변 도서관' })).toBeVisible()
})

test('the deletion guide is public and complete', async ({ page }, info) => {
  const response = await page.goto('/account-deletion')
  expect(response?.status()).toBe(200)
  const main = page.getByRole('main')
  await expect(main.getByRole('heading', { name: '계정 삭제 안내' })).toBeVisible()
  await expect(main).toContainText('우리동네책')
  await expect(main).toContainText('Jack Laps')
  for (const heading of ['직접 삭제하기', '로그인할 수 없을 때', '삭제되는 것', '남는 것과 그 이유', '카카오·Apple 연결 끊기'])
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
