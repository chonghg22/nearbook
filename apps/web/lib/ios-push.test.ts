// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { __resetAuthClientForTests } from './auth/client'
import { askIosApp, hasIosBridge } from './ios-bridge'
import { syncIosPush, turnOffIosPush, turnOnIosPush } from './ios-push'

const post = vi.fn()
const fetcher = vi.fn()
const session = { access_token: 'token', expires_at: Date.now() / 1000 + 900, user: { id: 'me', app_metadata: { provider: 'apple' }, user_metadata: {} } }
const granted = { permission: 'granted', token: 'ab'.repeat(32), environment: 'production' }
const writes = () => fetcher.mock.calls.filter(([url]) => url === '/api/me/ios-device').map(([, init]) => init.method)
const releases = () => fetcher.mock.calls.filter(([url]) => url === '/api/me/ios-device/release')

beforeEach(() => {
  localStorage.clear()
  __resetAuthClientForTests()
  post.mockReset().mockResolvedValue(granted)
  fetcher.mockReset().mockImplementation(async (url: string) => (url === '/auth-api/session' ? Response.json({ session }) : new Response(null, { status: 204 })))
  vi.stubGlobal('fetch', fetcher)
  Object.assign(window, { webkit: { messageHandlers: { nearbook: { postMessage: post } } } })
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone) NearBookiOS/1.0.0')
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  delete (window as { webkit?: unknown }).webkit
})

it('uses the bridge only in the app and turns unknown errors into one reason', async () => {
  for (const [thrown, reason] of [[new Error('canceled'), 'canceled'], ['unavailable', 'unavailable'], [new Error('ASAuthorizationError 1000'), 'failed']] as const) {
    post.mockRejectedValueOnce(thrown)
    await expect(askIosApp('push-status')).rejects.toMatchObject({ reason })
  }
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone)')
  expect(hasIosBridge()).toBe(false)
  await expect(askIosApp('push-status')).rejects.toMatchObject({ reason: 'unavailable' })
})

it('registers again only for the account that turned alerts on here, and never after turning off', async () => {
  expect(await turnOnIosPush()).toBe('on')
  await syncIosPush('someone-else')
  expect(writes()).toEqual(['PUT'])
  await syncIosPush('me')
  expect(post).toHaveBeenLastCalledWith({ type: 'push-status' })
  expect(await turnOffIosPush()).toBe(true)
  await syncIosPush('me')
  expect(writes()).toEqual(['PUT', 'PUT', 'DELETE'])
})

it('an account that did not turn alerts on here removes what another account left on this phone', async () => {
  await turnOnIosPush()
  await syncIosPush('someone-else')
  const [, init] = releases()[0]!
  expect(init).toMatchObject({ method: 'POST', body: JSON.stringify({ token: granted.token }) })
  // 이미 맞춘 상태는 다시 보내지 않고, 실패했으면 다음에 다시 보낸다.
  await syncIosPush('someone-else')
  expect(releases()).toHaveLength(1)
  fetcher.mockImplementation(async () => new Response(null, { status: 503 }))
  await syncIosPush('third')
  await syncIosPush('third')
  expect(releases()).toHaveLength(3)
})

it('ends the registration when permission is taken away and registers again when it is given back', async () => {
  await turnOnIosPush()
  post.mockResolvedValue({ permission: 'denied' })
  await syncIosPush('me')
  await syncIosPush('me')
  expect(writes()).toEqual(['PUT', 'DELETE'])
  post.mockResolvedValue(granted)
  await syncIosPush('me')
  expect(writes()).toEqual(['PUT', 'DELETE', 'PUT'])
})

it('changes nothing when the app does not answer', async () => {
  await turnOnIosPush()
  post.mockRejectedValue(new Error('failed'))
  await syncIosPush('me')
  expect(writes()).toEqual(['PUT'])
})

it('registers nothing when permission is denied or Apple gave no token', async () => {
  post.mockResolvedValueOnce({ permission: 'denied' })
  expect(await turnOnIosPush()).toBe('denied')
  post.mockResolvedValueOnce({ permission: 'granted' })
  expect(await turnOnIosPush()).toBe('failed')
  await syncIosPush('me')
  expect(writes()).toEqual([])
})
