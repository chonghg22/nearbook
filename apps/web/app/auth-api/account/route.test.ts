import { createHmac } from 'node:crypto'
import { beforeEach, expect, it, vi } from 'vitest'
import { DELETE } from './route'

const mocked = vi.hoisted(() => ({ cookies: new Map<string, string>() }))
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (mocked.cookies.has(name) ? { name, value: mocked.cookies.get(name) } : undefined),
    getAll: () => [...mocked.cookies].map(([name, value]) => ({ name, value })),
  }),
}))

const SECRET = 'isolated-test-secret-0123456789abcdef'
const ORIGIN = 'https://near.example'
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
function token(sub: string, secret = SECRET) {
  const exp = Math.floor(Date.now() / 1000) + 600
  const unsigned = `${encode({ alg: 'HS256' })}.${encode({ sub, sid: 's', prv: 'kakao', exp, iss: 'nearbook-api', aud: 'nearbook' })}`
  return `${unsigned}.${createHmac('sha256', secret).update(unsigned).digest('base64url')}`
}
const fetchMock = vi.fn()
const call = (headers: Record<string, string>) => DELETE(new Request(`${ORIGIN}/auth-api/account`, { method: 'DELETE', headers }))
const cleared = (response: Response) => response.headers.getSetCookie().filter((cookie) => /Max-Age=0/i.test(cookie)).map((cookie) => cookie.split('=')[0])

beforeEach(() => {
  vi.stubEnv('AUTH_JWT_SECRET', SECRET)
  vi.stubEnv('INTERNAL_API_URL', 'http://api.example.test')
  fetchMock.mockReset().mockResolvedValue(new Response(null, { status: 204 }))
  vi.stubGlobal('fetch', fetchMock)
  mocked.cookies = new Map([['nb_at', token('owner')], ['nb_rt', 'r'.repeat(43)], ['sb-old-auth', 'x']])
})

it('deletes the signed-in account with its own token and clears every session cookie', async () => {
  const response = await call({ origin: ORIGIN, authorization: `Bearer ${token('owner')}` })
  expect(response.status).toBe(200)
  expect(cleared(response).sort()).toEqual(['nb_at', 'nb_rt', 'sb-old-auth'])
  expect(fetchMock).toHaveBeenCalledOnce()
  const [url, init] = fetchMock.mock.calls[0]!
  expect(url).toBe('http://api.example.test/me')
  expect(init).toMatchObject({ method: 'DELETE', headers: { Authorization: `Bearer ${mocked.cookies.get('nb_at')}` } })
  expect(init.body).toBeUndefined()
})

it.each<[string, Record<string, string>, number]>([
  ['another origin', { origin: 'https://evil.example', authorization: `Bearer ${token('owner')}` }, 403],
  ['no origin', { authorization: `Bearer ${token('owner')}` }, 403],
  ['cookies alone', { origin: ORIGIN }, 401],
  ['a forged bearer', { origin: ORIGIN, authorization: `Bearer ${token('owner', 'x'.repeat(40))}` }, 401],
  ['a page still showing another account', { origin: ORIGIN, authorization: `Bearer ${token('previous')}` }, 409],
])('never reaches the API for %s', async (_case, headers, status) => {
  const response = await call(headers)
  expect(response.status).toBe(status)
  expect(response.headers.getSetCookie()).toEqual([])
  expect(fetchMock).not.toHaveBeenCalled()
})

it('requires a live session cookie', async () => {
  mocked.cookies.clear()
  expect((await call({ origin: ORIGIN, authorization: `Bearer ${token('owner')}` })).status).toBe(401)
  expect(fetchMock).not.toHaveBeenCalled()
})

it.each([[500, 503], [429, 503], [401, 401]])('keeps the session for a retry when the API answers %i', async (upstream, status) => {
  fetchMock.mockResolvedValue(new Response(null, { status: upstream }))
  const response = await call({ origin: ORIGIN, authorization: `Bearer ${token('owner')}` })
  expect(response.status).toBe(status)
  expect(response.headers.getSetCookie()).toEqual([])
})

it('reports a lost response as unconfirmed instead of failed or done', async () => {
  fetchMock.mockRejectedValue(new Error('timeout'))
  const response = await call({ origin: ORIGIN, authorization: `Bearer ${token('owner')}` })
  expect(response.status).toBe(503)
  expect(response.headers.getSetCookie()).toEqual([])
})
