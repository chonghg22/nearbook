// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { logOut } from './auth/log-out'
import { endWebPushForLogout, rememberWebPushOwner, syncWebPush, webPushIsOn } from './web-push'

const mocked = vi.hoisted(() => ({ api: vi.fn(), signOut: vi.fn() }))
vi.mock('./api-client', () => ({ authenticatedApiFetch: mocked.api }))
vi.mock('./auth/client', () => ({ createClient: () => ({ auth: { signOut: mocked.signOut } }) }))
vi.mock('./pwa-privacy.mjs', () => ({ clearPwaCaches: async () => {} }))

const HERE = 'https://push.invalid/here'
const OWNER = 'nearbook-web-push'
const order: string[] = []
const unsubscribe = vi.fn()
let subscribed: boolean
let onServer: string[]
const deleted = () => mocked.api.mock.calls.filter(([path]) => path.endsWith('/delete')).map(([, init]) => JSON.parse(init.body))

beforeEach(() => {
  localStorage.clear()
  order.length = 0
  subscribed = true
  onServer = [HERE, 'https://push.invalid/phone']
  unsubscribe.mockReset().mockImplementation(async () => { order.push('unsubscribe'); subscribed = false; return true })
  mocked.signOut.mockReset().mockImplementation(async () => { order.push('signOut') })
  mocked.api.mockReset().mockImplementation(async (path: string) => {
    if (!path.endsWith('/delete')) return Response.json({ data: { subscriptions: onServer.map((endpoint) => ({ endpoint })) } })
    order.push('delete')
    return Response.json({})
  })
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: {
    getRegistration: async () => ({ pushManager: { getSubscription: async () => (subscribed ? { endpoint: HERE, unsubscribe } : null) } }),
  } })
  vi.stubGlobal('location', { replace: vi.fn() })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(navigator, 'serviceWorker')
})

it('logging out removes only this browser, in the browser and on the server, before the session ends', async () => {
  rememberWebPushOwner('me')
  await logOut()
  expect(deleted()).toEqual([{ endpoint: HERE }])
  expect(order.at(-1)).toBe('signOut')
  expect(order).toContain('unsubscribe')
  expect(localStorage.getItem(OWNER)).toBeNull()
})

it('logging out without web push asks nothing, also where the browser has no push at all', async () => {
  subscribed = false
  await logOut()
  Reflect.deleteProperty(navigator, 'serviceWorker')
  await logOut()
  expect(mocked.api).not.toHaveBeenCalled()
  expect(mocked.signOut).toHaveBeenCalledTimes(2)
})

it('a server that does not answer, or refuses, neither stops the logout nor keeps the subscription', async () => {
  mocked.api.mockRejectedValue(new TypeError('network'))
  await logOut()
  expect(subscribed).toBe(false)
  expect(mocked.signOut).toHaveBeenCalledTimes(1)
  vi.useFakeTimers()
  subscribed = true
  mocked.api.mockImplementation(() => new Promise(() => {}))
  unsubscribe.mockImplementation(() => new Promise(() => {}))
  const done = endWebPushForLogout()
  await vi.advanceTimersByTimeAsync(2_000)
  await expect(done).resolves.toBeUndefined()
})

it('what could not be removed at logout is removed when a page opens next, signed in or not', async () => {
  for (const user of [null, 'me', 'someone-else']) {
    subscribed = true
    unsubscribe.mockRejectedValueOnce(new Error('busy'))
    await logOut()
    expect(subscribed).toBe(true)
    await syncWebPush(user)
    expect(subscribed).toBe(false)
    expect(localStorage.getItem(OWNER)).toBeNull()
  }
})

it('signing in over another account removes the subscription that account left', async () => {
  rememberWebPushOwner('last-reader')
  onServer = ['https://push.invalid/phone']
  await syncWebPush('me')
  expect(subscribed).toBe(false)
  expect(deleted()).toEqual([])
})

it('keeps a subscription turned on before this version, asks once, and keeps it when it cannot be sure', async () => {
  mocked.api.mockResolvedValueOnce(new Response(null, { status: 503 }))
  await syncWebPush('me')
  await syncWebPush(null) // also how a lost connection looks
  expect(localStorage.getItem(OWNER)).toBeNull()
  await syncWebPush('me')
  await syncWebPush('me')
  expect(mocked.api).toHaveBeenCalledTimes(2)
  expect(unsubscribe).not.toHaveBeenCalled()
})

it('is on only when this browser is registered for this account', async () => {
  expect(await webPushIsOn()).toBe(true)
  onServer = ['https://push.invalid/phone']
  expect(await webPushIsOn()).toBe(false)
  subscribed = false
  expect(await webPushIsOn()).toBe(false)
})
