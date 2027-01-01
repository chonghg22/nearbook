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
  await syncIosPush('me')
  expect(post).not.toHaveBeenCalled()
  expect(await turnOnIosPush()).toBe('on')
  await syncIosPush('someone-else')
  expect(writes()).toEqual(['PUT'])
  await syncIosPush('me')
  expect(post).toHaveBeenLastCalledWith({ type: 'push-status' })
  expect(await turnOffIosPush()).toBe(true)
  await syncIosPush('me')
  expect(writes()).toEqual(['PUT', 'PUT', 'DELETE'])
})

it('registers nothing when permission is denied or Apple gave no token', async () => {
  post.mockResolvedValueOnce({ permission: 'denied' })
  expect(await turnOnIosPush()).toBe('denied')
  post.mockResolvedValueOnce({ permission: 'granted' })
  expect(await turnOnIosPush()).toBe('failed')
  await syncIosPush('me')
  expect(writes()).toEqual([])
})
