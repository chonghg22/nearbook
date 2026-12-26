import { ConfigService } from '@nestjs/config'
import { AuthService } from './auth.service'

jest.mock('@nearbook/db', () => {
  const mocks = { findFirst: jest.fn(), insert: jest.fn() }
  return { mocks, db: { query: { users: { findFirst: mocks.findFirst } }, insert: mocks.insert }, users: { supabaseUserId: 'uid' }, eq: jest.fn() }
})

describe('requireUser', () => {
  const mocks = jest.requireMock('@nearbook/db').mocks
  const service = new AuthService(new ConfigService(), { verify: jest.fn() } as never)

  it('returns the existing row and answers 401 for a deleted account without creating one', async () => {
    mocks.findFirst.mockResolvedValueOnce({ id: 7 }).mockResolvedValueOnce(undefined)
    await expect(service.requireUser('verified-id')).resolves.toEqual({ id: 7 })
    await expect(service.requireUser('verified-id')).rejects.toMatchObject({ status: 401 })
    expect(mocks.insert).not.toHaveBeenCalled()
  })
})

describe('verifyAccessToken order', () => {
  const config = (env: Record<string, string>) => ({ get: (key: string) => env[key] }) as unknown as ConfigService
  const fetchMock = jest.fn()
  beforeEach(() => {
    fetchMock.mockReset()
    global.fetch = fetchMock as unknown as typeof fetch
  })

  it('accepts a Nearbook session token locally without calling Supabase', async () => {
    const sessions = { verify: jest.fn().mockResolvedValue({ sub: 'subject', sid: 's', prv: 'kakao', nick: '독자' }) }
    const service = new AuthService(config({ SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'k' }), sessions as never)
    await expect(service.verifyAccessToken('t')).resolves.toEqual({ supabaseUserId: 'subject', email: '', provider: 'kakao', nickname: '독자', sessionId: 's' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('falls back to Supabase only while it is still configured', async () => {
    const sessions = { verify: jest.fn().mockResolvedValue(null) }
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ id: 'legacy', app_metadata: { provider: 'kakao' } })))
    const legacy = new AuthService(config({ SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'k', NODE_ENV: 'production' }), sessions as never)
    await expect(legacy.verifyAccessToken('t')).resolves.toMatchObject({ supabaseUserId: 'legacy' })

    fetchMock.mockClear()
    const removed = new AuthService(config({ NODE_ENV: 'production' }), sessions as never)
    await expect(removed.verifyAccessToken('t')).resolves.toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('treats an unreachable Supabase as an unverified token instead of failing the request', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'))
    const env = { SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'k', NODE_ENV: 'production' }
    const service = new AuthService(config(env), { verify: jest.fn().mockResolvedValue(null) } as never)
    await expect(service.verifyAccessToken('expired')).resolves.toBeNull()
  })
})
