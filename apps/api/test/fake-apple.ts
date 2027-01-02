import { createHash, generateKeyPairSync, randomBytes } from 'crypto'
import { JwtService } from '@nestjs/jwt'

export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')
const p256 = () => generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string

/** Made for each test run; no real key or account is involved. */
export const appleSettings = () => ({
  APPLE_CLIENT_ID: 'com.near-book.app',
  APPLE_TEAM_ID: 'TEAM000001',
  APPLE_KEY_ID: 'KEY0000001',
  APPLE_PRIVATE_KEY: p256().replace(/\n/g, '\\n'),
  APPLE_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
})
export const apnsSettings = () => ({ APNS_TOPIC: 'com.near-book.app', APNS_KEY_ID: 'KEY0000002', APNS_PRIVATE_KEY: p256() })

/** Stands in for appleid.apple.com and kapi.kakao.com behind `fetch`. Any other address fails the test. */
export class FakeProviders {
  private readonly signer = generateKeyPairSync('rsa', { modulusLength: 2048 })
  private readonly jwt = new JwtService({})
  readonly calls: { url: string; body: URLSearchParams; authorization: string | null }[] = []
  /** Set to change one answer: `token`, `revoke`, `unlink` or `keys`. */
  answers: Record<string, () => Response | Promise<Response>> = {}
  codes = new Map<string, string>()

  readonly fetch = async (input: unknown, init: RequestInit = {}) => {
    const url = String(input)
    const body = new URLSearchParams(String(init.body ?? ''))
    this.calls.push({ url, body, authorization: new Headers(init.headers).get('authorization') })
    const name = { 'https://appleid.apple.com/auth/keys': 'keys', 'https://appleid.apple.com/auth/token': 'token',
      'https://appleid.apple.com/auth/revoke': 'revoke', 'https://kapi.kakao.com/v1/user/unlink': 'unlink' }[url]
    if (!name) throw new Error(`unexpected request: ${url}`)
    if (this.answers[name]) return this.answers[name]()
    if (name === 'keys') return Response.json({ keys: [{ ...this.signer.publicKey.export({ format: 'jwk' }), kid: 'apple-1', alg: 'RS256', use: 'sig' }] })
    if (name === 'token') {
      const sub = this.codes.get(body.get('code') ?? '')
      this.codes.delete(body.get('code') ?? '')
      if (!sub) return Response.json({ error: 'invalid_grant' }, { status: 400 })
      return Response.json({ refresh_token: `refresh-${sub}`, id_token: await this.token({ sub }) })
    }
    return name === 'unlink' ? Response.json({ id: 1 }) : new Response(null, { status: 200 })
  }

  called(name: string) {
    return this.calls.filter((call) => call.url.endsWith(name))
  }

  token(claims: Record<string, unknown>, options: { key?: string; kid?: string; issuer?: string; audience?: string } = {}) {
    const now = Math.floor(Date.now() / 1000)
    return this.jwt.signAsync({ iat: now, exp: now + 3600, ...claims }, {
      algorithm: 'RS256', keyid: options.kid ?? 'apple-1',
      privateKey: options.key ?? (this.signer.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string),
      issuer: options.issuer ?? 'https://appleid.apple.com', audience: options.audience ?? 'com.near-book.app',
    })
  }

  /** What the web sends after the app returns from Apple. */
  async signIn(sub: string, claims: Record<string, unknown> = {}, options: Parameters<FakeProviders['token']>[1] = {}) {
    const nonce = randomBytes(32).toString('base64url')
    const code = randomBytes(8).toString('hex')
    this.codes.set(code, sub)
    return { identityToken: await this.token({ sub, nonce: sha256(nonce), ...claims }, options), authorizationCode: code, nonce }
  }
}
