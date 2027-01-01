import { beforeEach, expect, it, vi } from 'vitest'
import { POST as logout } from '@/app/auth-api/logout/route'
import { GET as readSession } from '@/app/auth-api/session/route'
import { POST as appleLogin } from '@/app/auth-api/apple/session/route'
import { POST as reviewLogin } from '@/app/auth-api/review-login/route'
import { GET as kakaoLogin } from '@/app/auth/callback/route'

const jar = vi.hoisted(() => new Map<string, string>())
vi.mock('next/headers', () => ({ cookies: async () => ({
  get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined),
  getAll: () => [...jar].map(([name, value]) => ({ name, value })),
}) }))
vi.mock('@/lib/auth/server', () => ({ getServerSession: async () => null }))

const ORIGIN = 'https://near.example'
const OLD = 'o'.repeat(43)
const LOST = 'l'.repeat(43)
const STATE = 'state-value-0123456789abcdef'
const now = Math.floor(Date.now() / 1000)
const session = {
  accessToken: 'access.jwt.value', accessTokenExpiresAt: now + 900, refreshToken: 'n'.repeat(43), refreshTokenExpiresAt: now + 86400,
  user: { id: 'new-user', nickname: null, provider: 'apple' },
}
const post = (body: unknown = {}) => new Request(`${ORIGIN}/auth-api/x`, { method: 'POST', headers: { origin: ORIGIN }, body: JSON.stringify(body) })
const logins = {
  kakao: () => kakaoLogin(new Request(`${ORIGIN}/auth/callback?code=test-code&state=${STATE}`)),
  apple: () => appleLogin(post({ identityToken: 'id.token.value', authorizationCode: 'code' })),
  review: () => reviewLogin(post({ username: 'store-reviewer', password: 'typed-value' })),
}
const fetchMock = vi.fn()
let logoutStatus: number | 'down'
let loginStatus: number
const ended = () => fetchMock.mock.calls.filter(([url]) => url.endsWith('/auth/logout')).map(([, init]) => JSON.parse(init.body).refreshToken)
const cookie = (response: Response, name: string) => response.headers.getSetCookie().find((value) => value.startsWith(`${name}=`))

beforeEach(() => {
  jar.clear()
  jar.set('nb_oauth', JSON.stringify({ state: STATE, next: '/me' })).set('nb_apple', 's'.repeat(43))
  logoutStatus = 204
  loginStatus = 200
  vi.stubEnv('INTERNAL_API_URL', 'http://api.example.test')
  fetchMock.mockReset().mockImplementation(async (url: string) => {
    if (!url.endsWith('/auth/logout')) return Response.json(session, { status: loginStatus })
    if (logoutStatus === 'down') throw new TypeError('network')
    return new Response(null, { status: logoutStatus })
  })
  vi.stubGlobal('fetch', fetchMock)
})

it.each(Object.entries(logins))('a %s login ends only the session this browser had before', async (_name, login) => {
  jar.set('nb_rt', OLD)
  const response = await login()
  expect(cookie(response, 'nb_rt')).toContain(session.refreshToken)
  expect(ended()).toEqual([OLD])
  expect(cookie(response, 'nb_out')).toBeUndefined()
})

it.each(Object.entries(logins))('a %s login succeeds while the old session cannot be ended, and remembers it', async (_name, login) => {
  jar.set('nb_rt', OLD)
  logoutStatus = 'down'
  const response = await login()
  expect(cookie(response, 'nb_rt')).toContain(session.refreshToken)
  expect(cookie(response, 'nb_out')).toMatch(new RegExp(`^nb_out=${OLD};(?=.*HttpOnly)(?=.*Secure)`, 'i'))
})

it.each(Object.entries(logins))('a failed or first %s login ends nothing', async (_name, login) => {
  await login()
  jar.set('nb_rt', OLD)
  loginStatus = 401
  await login()
  expect(ended()).toEqual([])
})

it('a logout that does not reach the API signs out here and is finished by a later session read', async () => {
  jar.set('nb_rt', OLD)
  logoutStatus = 503
  const first = await logout(post())
  expect(first.status).toBe(200)
  expect(cookie(first, 'nb_rt')).toMatch(/Max-Age=0/i)
  expect(cookie(first, 'nb_out')).toContain(OLD)
  expect(cookie(first, 'nb_out')).toMatch(/Max-Age=86400;/i)

  jar.delete('nb_rt')
  jar.set('nb_out', OLD)
  // 실패한 재시도는 하루를 새로 시작하지 않는다.
  expect(cookie(await readSession(new Request(`${ORIGIN}/auth-api/session`)), 'nb_out')).toBeUndefined()
  logoutStatus = 204
  expect(cookie(await readSession(new Request(`${ORIGIN}/auth-api/session`)), 'nb_out')).toMatch(/^nb_out=;.*Max-Age=0/i)
  expect(ended()).toEqual([OLD, OLD, OLD])
})

it('a session read never ends the current session and sends no malformed value', async () => {
  jar.set('nb_rt', OLD)
  await readSession(new Request(`${ORIGIN}/auth-api/session`))
  expect(ended()).toEqual([])
  jar.set('nb_out', `bad.${LOST}.${'x'.repeat(44)}`)
  await readSession(new Request(`${ORIGIN}/auth-api/session`))
  expect(ended()).toEqual([LOST])
})
