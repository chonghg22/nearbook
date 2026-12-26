import type { ExecutionContext } from '@nestjs/common'
import { AuthGuard, OptionalAuthGuard, VerifiedTokenGuard } from './auth.guard'
import type { AuthService } from './auth.service'

jest.mock('./auth.service', () => ({ AuthService: jest.fn() }))

describe('local user lookup after token verification', () => {
  const service = { verifyAccessToken: jest.fn(), findUser: jest.fn() }
  const user = { supabaseUserId: 'verified-id', email: 'test@example.invalid', provider: 'kakao', nickname: 'test' }
  const context = (request: object) => ({ switchToHttp: () => ({ getRequest: () => request }) }) as ExecutionContext
  beforeEach(() => jest.resetAllMocks())

  it('rejects invalid identities without touching the database', async () => {
    service.verifyAccessToken.mockResolvedValue(null)
    const guard = new AuthGuard(service as unknown as AuthService)
    await expect(guard.canActivate(context({ headers: { authorization: 'Bearer invalid' } }))).rejects.toThrow()
    expect(service.findUser).not.toHaveBeenCalled()
  })

  it('does not accept a request when the lookup fails', async () => {
    service.verifyAccessToken.mockResolvedValue(user)
    service.findUser.mockRejectedValue(new Error('database unavailable'))
    const request = { headers: { authorization: 'Bearer verified-token' }, user: undefined }
    await expect(new AuthGuard(service as unknown as AuthService).canActivate(context(request))).rejects.toThrow('database unavailable')
    expect(request.user).toBeUndefined()
  })

  it('refuses a still-valid token of a deleted account and never recreates the user', async () => {
    service.verifyAccessToken.mockResolvedValue(user)
    service.findUser.mockResolvedValue(undefined)
    const headers = { authorization: 'Bearer issued-token' }
    await expect(new AuthGuard(service as unknown as AuthService).canActivate(context({ headers }))).rejects.toMatchObject({ status: 401 })
    const request = { headers, user: undefined }
    await expect(new OptionalAuthGuard(service as unknown as AuthService).canActivate(context(request))).resolves.toBe(true)
    expect(request.user).toBeNull()
  })

  it('accepts an issued token only for its existing user', async () => {
    service.verifyAccessToken.mockResolvedValue(user)
    service.findUser.mockResolvedValue({ id: 1 })
    const request = { headers: { authorization: 'Bearer issued-token' }, user: undefined }
    await expect(new AuthGuard(service as unknown as AuthService).canActivate(context(request))).resolves.toBe(true)
    expect(service.findUser).toHaveBeenCalledWith(user.supabaseUserId)
    expect(request.user).toEqual(user)
  })

  it('lets account deletion be retried after the row is gone, but still requires a valid token', async () => {
    const guard = new VerifiedTokenGuard(service as unknown as AuthService)
    service.verifyAccessToken.mockResolvedValueOnce(user).mockResolvedValueOnce(null)
    const headers = { authorization: 'Bearer issued-token' }
    await expect(guard.canActivate(context({ headers }))).resolves.toBe(true)
    await expect(guard.canActivate(context({ headers }))).rejects.toMatchObject({ status: 401 })
    await expect(guard.canActivate(context({ headers: {} }))).rejects.toMatchObject({ status: 401 })
    expect(service.findUser).not.toHaveBeenCalled()
  })

  it('leaves anonymous optional requests anonymous without touching the database', async () => {
    const request = { headers: {}, user: undefined }
    await expect(new OptionalAuthGuard(service as unknown as AuthService).canActivate(context(request))).resolves.toBe(true)
    expect(request.user).toBeNull()
    expect(service.verifyAccessToken).not.toHaveBeenCalled()
  })
})
