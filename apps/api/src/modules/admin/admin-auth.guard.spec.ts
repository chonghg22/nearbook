import { ExecutionContext, UnauthorizedException } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { AdminAuthGuard } from './admin-auth.guard'

const token = 'a'.repeat(64)

function testGuard(configuredToken?: string, authorization?: string) {
  const response = { setHeader: jest.fn() }
  const context = {
    switchToHttp: () => ({
      getRequest: () => ({ headers: { authorization } }),
      getResponse: () => response,
    }),
  } as unknown as ExecutionContext
  const config = new ConfigService()
  jest.spyOn(config, 'get').mockReturnValue(configuredToken)
  return { authorize: () => new AdminAuthGuard(config).canActivate(context), response }
}

describe('AdminAuthGuard', () => {
  it.each([
    [undefined, `Bearer ${token}`],
    ['short', 'Bearer short'],
    [token, undefined],
    [token, 'Bearer user-session'],
    [token, `Bearer ${'b'.repeat(64)}`],
  ])('rejects missing, unconfigured, malformed and mismatched tokens', (configured, supplied) => {
    expect(testGuard(configured, supplied).authorize).toThrow(UnauthorizedException)
  })

  it('accepts the server token and marks responses as non-cacheable', () => {
    const { authorize, response } = testGuard(token, `Bearer ${token}`)
    expect(authorize()).toBe(true)
    expect(response.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store')
  })
})
