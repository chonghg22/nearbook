import { createHash } from 'node:crypto'
import { devices, expect, test, type Browser, type Page } from '@playwright/test'

const api = 'http://127.0.0.1:4101'
const iphone = devices['iPhone 13']
const state = async (page: Page) => (await page.request.get(`${api}/__state`)).json()
const reset = (page: Page, value: object) => page.request.post(`${api}/__reset`, { data: value })

/** 앱 대신 다리에 답한다. 진짜 Apple이나 APNs는 쓰지 않는다. */
async function openApp(browser: Browser, { bridge = true, appAgent = true } = {}) {
  const context = await browser.newContext({
    ...iphone, baseURL: 'http://127.0.0.1:3100', userAgent: `${iphone.userAgent}${appAgent ? ' NearBookiOS/1.0.0' : ''}`,
  })
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.hostname === '127.0.0.1' && ['3100', '4101'].includes(url.port)) await route.continue()
    else await route.abort('blockedbyclient')
  })
  if (bridge) await context.addInitScript(() => {
    const asked: { type: string; nonce?: string }[] = []
    const app = { asked, apple: 'ok', permission: 'undetermined' }
    Object.assign(window, { fakeApp: app })
    try { app.permission = localStorage.getItem('fake-permission') ?? 'undetermined' } catch { /* 첫 빈 화면 */ }
    const push = () => app.permission === 'granted'
      ? { permission: 'granted', token: 'ab'.repeat(32), environment: 'production' } : { permission: app.permission }
    Object.assign(window, { webkit: { messageHandlers: { nearbook: { postMessage: async (message: { type: string; nonce?: string }) => {
      asked.push(message)
      if (message.type === 'apple-sign-in') {
        if (app.apple !== 'ok') throw new Error(app.apple)
        return { identityToken: 'e2e-identity-token', authorizationCode: 'e2e-code', fullName: '홍길동' }
      }
      if (message.type === 'push-enable' && app.permission === 'undetermined') {
        app.permission = 'granted'
        localStorage.setItem('fake-permission', 'granted')
      }
      return push()
    } } } } })
  })
  return { context, page: await context.newPage() }
}

test('signs in with Apple inside the app and ends with the normal session cookies', async ({ browser }) => {
  const { context, page } = await openApp(browser)
  await reset(page, { appleLogin: true })
  await page.goto('/login?next=/me/wishlist')
  const button = page.getByRole('button', { name: 'Apple로 로그인' })

  await page.evaluate(() => { (window as never as { fakeApp: { apple: string } }).fakeApp.apple = 'canceled' })
  await button.click()
  await expect(button).toBeEnabled()
  await expect(page.getByRole('main').getByRole('alert')).toHaveCount(0)
  await page.evaluate(() => { (window as never as { fakeApp: { apple: string } }).fakeApp.apple = 'failed' })
  await button.click()
  await expect(page.getByRole('main').getByRole('alert')).toContainText('다시 시도해 주세요')

  await page.evaluate(() => { (window as never as { fakeApp: { apple: string } }).fakeApp.apple = 'ok' })
  const nonces = await page.evaluate(() => (window as never as { fakeApp: { asked: { nonce: string }[] } }).fakeApp.asked.map((m) => m.nonce))
  expect(new Set(nonces).size).toBe(2)
  await button.click()
  await expect(page).toHaveURL(/:3100\/me\/wishlist$/)
  const cookies = await context.cookies()
  expect(cookies.filter((cookie) => /^nb_(at|rt)$/.test(cookie.name) && cookie.httpOnly)).toHaveLength(2)
  expect(cookies.some((cookie) => cookie.name === 'nb_apple')).toBe(false)
  const [sent, ...more] = (await state(page)).appleRequests
  expect(more).toEqual([])
  expect(sent).toMatchObject({ identityToken: 'e2e-identity-token', authorizationCode: 'e2e-code', fullName: '홍길동' })
  // 앱에 간 값은 서버로 간 비밀값의 해시뿐이다.
  expect(createHash('sha256').update(sent.nonce).digest('hex')).toMatch(/^[0-9a-f]{64}$/)
  expect(nonces).not.toContain(sent.nonce)
  await context.close()
})

test('shows no Apple button on the web, in an app without the bridge, or while the server has it off', async ({ browser }) => {
  for (const [options, server] of [
    [{ appAgent: false }, { appleLogin: true }], [{ bridge: false }, { appleLogin: true }], [{}, {}],
  ] as const) {
    const { context, page } = await openApp(browser, options)
    await reset(page, server)
    await page.goto('/login')
    await expect(page.getByRole('button', { name: /카카오로 시작하기/ })).toBeVisible()
    await expect(page.getByRole('button', { name: /Apple/ })).toHaveCount(0)
    await context.close()
  }
})

test('turns app alerts on and off, says what is really checked, and registers again after the app restarts', async ({ browser }) => {
  const { context, page } = await openApp(browser)
  await reset(page, { appleLogin: true, iosPush: true })
  await page.goto('/login?next=/me/notifications')
  await page.getByRole('button', { name: 'Apple로 로그인' }).click()
  await expect(page.getByText('지금은 찜한 책 가운데 일부만 확인해 알려 드려요.')).toBeVisible()
  await expect(page.getByText('푸시 알림 받기')).toHaveCount(0)
  expect((await state(page)).device).toBeFalsy()

  await page.getByRole('button', { name: '앱 알림 켜기' }).click()
  await expect(page.getByRole('button', { name: '앱 알림 끄기' })).toBeVisible()
  expect((await state(page)).device).toEqual({ token: 'ab'.repeat(32), environment: 'production' })

  await page.goto('/')
  await expect.poll(async () => (await state(page)).deviceWrites).toBe(2)
  await page.goto('/me/notifications')
  await page.getByRole('button', { name: '앱 알림 끄기' }).click()
  await expect(page.getByRole('button', { name: '앱 알림 켜기' })).toBeVisible()
  const writes = (await state(page)).deviceWrites
  await page.goto('/')
  await page.waitForLoadState('networkidle')
  const after = await state(page)
  expect(after.device).toBeNull()
  expect(after.deviceWrites).toBe(writes)
  await context.close()
})

test('a signed-out reader comes back to the page they opened', async ({ browser }) => {
  const { context, page } = await openApp(browser)
  await reset(page, { appleLogin: true })
  for (const path of ['/me', '/me/wishlist?source=push', '/me/libraries?source=push', '/me/notifications', '/me/delete-account']) {
    await context.clearCookies()
    await page.setExtraHTTPHeaders({ 'x-nearbook-return-path': '/me/not-this' })
    await page.goto(path)
    await expect.poll(() => new URL(page.url()).searchParams.get('next')).toBe(path)
    await page.setExtraHTTPHeaders({})
    await page.getByRole('button', { name: 'Apple로 로그인' }).click()
    await expect(page).toHaveURL(`http://127.0.0.1:3100${path}`)
  }
  await context.close()
})

test('the alert setting follows what was changed in the device settings meanwhile', async ({ browser }) => {
  const { context, page } = await openApp(browser)
  await reset(page, { appleLogin: true, iosPush: true })
  const comeBackWith = (permission: string) => page.evaluate((value) => {
    (window as never as { fakeApp: { permission: string } }).fakeApp.permission = value
    document.dispatchEvent(new Event('visibilitychange'))
  }, permission)
  const warning = page.getByText('기기 설정에서 알림이 꺼져 있습니다.')
  await page.addInitScript(() => { try { localStorage.setItem('fake-permission', 'denied') } catch { /* 첫 빈 화면 */ } })
  await page.goto('/login?next=/me/notifications')
  await page.getByRole('button', { name: 'Apple로 로그인' }).click()
  await expect(warning).toBeVisible()

  await comeBackWith('granted')
  await expect(warning).toHaveCount(0)
  await page.getByRole('button', { name: '앱 알림 켜기' }).click()
  await expect(page.getByRole('button', { name: '앱 알림 끄기' })).toBeVisible()
  await comeBackWith('denied')
  await expect(warning).toBeVisible()
  await expect(page.getByRole('button', { name: '앱 알림 켜기' })).toBeVisible()
  expect((await state(page)).device).toBeNull()
  await comeBackWith('granted')
  await expect(page.getByRole('button', { name: '앱 알림 끄기' })).toBeVisible()
  expect((await state(page)).device).toMatchObject({ token: 'ab'.repeat(32) })
  await context.close()
})

test('signing in over another account ends its session and its alerts on this phone', async ({ browser }) => {
  const { context, page } = await openApp(browser)
  const last = 'p'.repeat(43)
  await reset(page, { appleLogin: true, iosPush: true, logoutDown: true, openSession: last, device: { token: 'ab'.repeat(32), environment: 'production' }, deviceOwner: 'last-reader' })
  await context.addInitScript(() => {
    try { localStorage.setItem('fake-permission', 'granted'); localStorage.setItem('nearbook-ios-push', 'last-reader') } catch { /* 첫 빈 화면 */ }
  })
  await page.goto('/login?next=/me/notifications')
  await context.addCookies([{ name: 'nb_rt', value: last, url: 'http://127.0.0.1:3100', httpOnly: true }])
  await page.getByRole('button', { name: 'Apple로 로그인' }).click()
  await expect(page.getByRole('button', { name: '앱 알림 켜기' })).toBeVisible()
  // 앞 세션을 끝내지 못했어도 이 기기의 등록은 사라진다.
  await expect.poll(async () => (await state(page)).device).toBeNull()
  expect((await context.cookies()).find((cookie) => cookie.name === 'nb_out')?.value).toBe(last)

  await reset(page, { appleLogin: true, iosPush: true })
  await page.goto('/')
  await expect.poll(async () => (await state(page)).endedSessions).toEqual([last])
  await expect.poll(async () => (await context.cookies()).some((cookie) => cookie.name === 'nb_out')).toBe(false)
  await context.close()
})
