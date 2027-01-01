import { createHash } from 'node:crypto'
import { beforeEach, expect, it, vi } from 'vitest'
import { POST as startSignIn } from './nonce/route'
import { POST as finishSignIn } from './session/route'

const jar = vi.hoisted(() => new Map<string, string>())
vi.mock('next/headers', () => ({ cookies: async () => ({
  get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined),
  getAll: () => [...jar].map(([name, value]) => ({ name, value })),
}) }))

const ORIGIN = 'https://near.example'
const now = Math.floor(Date.now() / 1000)
const session = {
  accessToken: 'access.jwt.value', accessTokenExpiresAt: now + 900, refreshToken: 'r'.repeat(43), refreshTokenExpiresAt: now + 86400,
  user: { id: 'apple-user', nickname: null, provider: 'apple' },
}
const credential = { identityToken: 'id.token.value', authorizationCode: 'code' }
const fetchMock = vi.fn()
const call = (route: typeof startSignIn, body: unknown = credential, origin: string | null = ORIGIN) =>
  route(new Request(`${ORIGIN}/auth-api/apple`, { method: 'POST', headers: origin ? { origin } : {}, body: typeof body === 'string' ? body : JSON.stringify(body) }))

beforeEach(() => {
  jar.clear()
  vi.stubEnv('INTERNAL_API_URL', 'http://api.example.test')
  fetchMock.mockReset().mockImplementation(async (url: string) => Response.json(url.endsWith('/auth/apple') ? { enabled: true } : session))
  vi.stubGlobal('fetch', fetchMock)
})

it('gives the page only the hash and keeps the secret in a cookie for these routes', async () => {
  const response = await call(startSignIn)
  const { nonce } = await response.json()
  const [cookie] = response.headers.getSetCookie()
  const secret = /^nb_apple=([A-Za-z0-9_-]{43});/.exec(cookie!)![1]!
  expect(nonce).toBe(createHash('sha256').update(secret).digest('hex'))
  for (const part of [/HttpOnly/i, /Secure/i, /SameSite=strict/i, /Path=\/auth-api\/apple/i, /Max-Age=600/i]) expect(cookie).toMatch(part)
  expect((await (await call(startSignIn)).json()).nonce).not.toBe(nonce)
})

it('sends the cookie secret, never one from the page, and sets the usual session cookies', async () => {
  jar.set('nb_apple', 's'.repeat(43)).set('sb-old', 'x')
  const response = await call(finishSignIn, { ...credential, fullName: '홍길동', nonce: 'from-the-page' })
  expect(await response.json()).toEqual({ ok: true })
  expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual({ ...credential, fullName: '홍길동', nonce: 's'.repeat(43) })
  const cookies = response.headers.getSetCookie()
  for (const name of ['nb_at=access.jwt.value', `nb_rt=${'r'.repeat(43)}`]) expect(cookies.find((value) => value.startsWith(name))).toMatch(/HttpOnly/i)
  expect(cookies.filter((value) => /Max-Age=0/i.test(value)).map((value) => value.split('=')[0]).sort()).toEqual(['nb_apple', 'sb-old'])
})

it('refuses other origins and incomplete requests without asking the API', async () => {
  jar.set('nb_apple', 's'.repeat(43))
  for (const route of [startSignIn, finishSignIn])
    for (const origin of ['https://evil.example', 'null', null]) expect((await call(route, credential, origin)).status).toBe(403)
  for (const body of ['{', 'null', {}, { ...credential, identityToken: 1 }, { ...credential, authorizationCode: 'x'.repeat(1025) }])
    expect((await call(finishSignIn, body)).status).toBe(401)
  jar.clear()
  expect((await call(finishSignIn)).status).toBe(401)
  expect(fetchMock).not.toHaveBeenCalled()
})

it.each([[401, 401], [400, 401], [404, 404], [503, 503], [429, 503]])('answers %i from the API with %i and no session', async (status, expected) => {
  jar.set('nb_apple', 's'.repeat(43))
  fetchMock.mockImplementation(async () => Response.json({}, { status }))
  const response = await call(finishSignIn)
  expect(response.status).toBe(expected)
  expect(response.headers.getSetCookie().some((value) => value.startsWith('nb_at'))).toBe(false)
  if (status === 404) expect((await call(startSignIn)).status).toBe(404)
})
