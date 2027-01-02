import { beforeEach, expect, it, vi } from 'vitest'
import { reviewLoginEnabled } from '@/lib/auth/api'
import { POST } from './route'

vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined, getAll: () => [{ name: 'sb-old-auth', value: 'x' }, { name: 'other', value: 'y' }] }) }))

const ORIGIN = 'https://near.example'
const now = Math.floor(Date.now() / 1000)
const session = {
  accessToken: 'access.jwt.value',
  accessTokenExpiresAt: now + 900,
  refreshToken: 'r'.repeat(43),
  refreshTokenExpiresAt: now + 86400,
  user: { id: 'reviewer', nickname: null, provider: 'review' },
}
const credentials = { username: 'store-reviewer', password: 'typed-value' }
const fetchMock = vi.fn()
const call = (body: unknown = credentials, headers: Record<string, string> = { origin: ORIGIN }) =>
  POST(new Request(`${ORIGIN}/auth-api/review-login`, { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) }))

beforeEach(() => {
  vi.stubEnv('INTERNAL_API_URL', 'http://api.example.test')
  fetchMock.mockReset().mockImplementation(async () => Response.json(session))
  vi.stubGlobal('fetch', fetchMock)
})

it('opens the session with the visitor address and sets the same cookies as Kakao sign-in', async () => {
  const response = await call(credentials, { origin: ORIGIN, 'cf-connecting-ip': '203.0.113.7', 'user-agent': 'app' })
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ ok: true })
  expect(response.headers.get('cache-control')).toBe('private, no-store')
  const [url, init] = fetchMock.mock.calls[0]!
  expect(url).toBe('http://api.example.test/auth/review/session')
  expect(init.headers).toMatchObject({ 'CF-Connecting-IP': '203.0.113.7', 'User-Agent': 'app' })
  expect(JSON.parse(init.body)).toEqual(credentials)
  const cookies = response.headers.getSetCookie()
  for (const name of ['nb_at=access.jwt.value', `nb_rt=${'r'.repeat(43)}`]) {
    const cookie = cookies.find((value) => value.startsWith(name))
    expect(cookie).toMatch(/HttpOnly/i)
    expect(cookie).toMatch(/Secure/i)
    expect(cookie).toMatch(/SameSite=lax/i)
  }
  expect(cookies.filter((value) => /Max-Age=0/i.test(value)).map((value) => value.split('=')[0])).toEqual(['sb-old-auth'])
})

it.each<[string, Record<string, string>]>([
  ['another origin', { origin: 'https://evil.example' }],
  ['no origin', {}],
  ['a null origin', { origin: 'null' }],
])('refuses %s before calling the API', async (_case, headers) => {
  expect((await call(credentials, headers)).status).toBe(403)
  expect(fetchMock).not.toHaveBeenCalled()
})

it.each([['not json', '{'], ['null', 'null'], ['no password', { username: 'a' }], ['an object', { username: 'a', password: {} }], ['a huge value', { username: 'a', password: 'x'.repeat(129) }]])(
  'refuses %s before calling the API',
  async (_case, body) => {
    expect((await call(body)).status).toBe(401)
    expect(fetchMock).not.toHaveBeenCalled()
  }
)

it.each([[401, 401], [400, 401], [404, 404], [429, 429], [500, 503]])('turns API %s into %s without cookies', async (from, to) => {
  fetchMock.mockResolvedValue(new Response('{}', { status: from }))
  const response = await call()
  expect(response.status).toBe(to)
  expect(response.headers.getSetCookie()).toEqual([])
})

it('treats anything but a clear yes as switched off', async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ enabled: true }))
  expect(await reviewLoginEnabled()).toBe(true)
  for (const answer of [new Response('{}', { status: 404 }), Response.json({}), Response.json(null), new Response('<html>')]) {
    fetchMock.mockResolvedValueOnce(answer)
    expect(await reviewLoginEnabled()).toBe(false)
  }
  fetchMock.mockRejectedValueOnce(new Error('down'))
  expect(await reviewLoginEnabled()).toBe(false)
})
