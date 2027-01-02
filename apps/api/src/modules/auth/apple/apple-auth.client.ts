import { createPublicKey, type JsonWebKey } from 'crypto'
import { Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { JwtService } from '@nestjs/jwt'
import { isAppleId, parseApplePrivateKey } from './apple-key'
import { open, seal } from './secret-box'

const ISSUER = 'https://appleid.apple.com'
const KEYS_URL = `${ISSUER}/auth/keys`
const TOKEN_URL = `${ISSUER}/auth/token`
const REVOKE_URL = `${ISSUER}/auth/revoke`
const TIMEOUT_MS = 5_000
const KEYS_TTL_MS = 24 * 60 * 60 * 1000
/** An unknown key id may be a forged token, so it must not make us ask Apple every time. */
const KEYS_RETRY_MS = 60 * 1000
const CLOCK_TOLERANCE_SECONDS = 30

interface AppleConfig {
  clientId: string
  teamId: string
  keyId: string
  privateKey: string
  encryptionKey: Buffer
}

interface AppleJwk extends JsonWebKey {
  kid: string
  alg: string
}

export interface AppleIdentity {
  sub: string
  nonce: string
  issuedAt: number
  expiresAt: number
}

export interface AppleAccountEvent {
  type: string
  sub: string
  /** Seconds since the epoch, or null when Apple did not say. */
  at: number | null
}

/** `rejected`: the credential is unusable. `unavailable`: Apple, the network or our own settings failed. */
export class AppleAuthError extends Error {
  constructor(readonly reason: 'rejected' | 'unavailable') {
    super(reason)
  }
}

function readConfig(config: ConfigService): AppleConfig | null {
  const clientId = config.get<string>('APPLE_CLIENT_ID')?.trim()
  const teamId = config.get<string>('APPLE_TEAM_ID')?.trim()
  const keyId = config.get<string>('APPLE_KEY_ID')?.trim()
  const privateKey = parseApplePrivateKey(config.get<string>('APPLE_PRIVATE_KEY'))
  const encryptionKey = Buffer.from(config.get<string>('APPLE_TOKEN_ENCRYPTION_KEY')?.trim() ?? '', 'base64')
  if (!clientId || !isAppleId(teamId) || !isAppleId(keyId) || !privateKey || encryptionKey.length !== 32) return null
  return { clientId, teamId, keyId, privateKey, encryptionKey }
}

/** Every call to Sign in with Apple. Tokens and provider messages are never logged. */
@Injectable()
export class AppleAuthClient {
  private readonly logger = new Logger(AppleAuthClient.name)
  private readonly config: AppleConfig | null
  private readonly jwt = new JwtService({})
  private keys = new Map<string, AppleJwk>()
  private keysFetchedAt = 0
  private loading: Promise<void> | null = null

  constructor(config: ConfigService) {
    this.config = readConfig(config)
    if (!this.config && config.get<string>('APPLE_PRIVATE_KEY'))
      this.logger.warn('Apple sign-in is off: an APPLE_* setting is missing or malformed')
  }

  get enabled() {
    return this.config !== null
  }

  private required(): AppleConfig {
    if (!this.config) throw new AppleAuthError('unavailable')
    return this.config
  }

  sealToken(token: string) {
    return seal(token, this.required().encryptionKey)
  }

  openToken(sealed: string) {
    return open(sealed, this.required().encryptionKey)
  }

  /** Signature, issuer, audience and expiry. The caller checks the nonce and its single use. */
  async verifyIdentityToken(token: string): Promise<AppleIdentity> {
    const claims = await this.verify(token)
    const { sub, nonce, iat, exp } = claims
    if (typeof sub !== 'string' || !sub || sub.length > 128 || typeof nonce !== 'string' || typeof iat !== 'number' || typeof exp !== 'number')
      throw new AppleAuthError('rejected')
    return { sub, nonce, issuedAt: iat, expiresAt: exp }
  }

  /** Server-to-server notice. `events` is a JSON string inside the signed token; an object is accepted too. */
  async verifyNotification(token: string): Promise<AppleAccountEvent> {
    const claims = await this.verify(token, true)
    try {
      const event = (typeof claims.events === 'string' ? JSON.parse(claims.events) : claims.events) as Record<string, unknown>
      if (typeof event.type !== 'string' || typeof event.sub !== 'string' || !event.sub) throw new Error()
      const time = Number(event.event_time ?? NaN)
      // The documented example is in seconds; milliseconds are recognised by size.
      return { type: event.type, sub: event.sub, at: time > 0 ? (time > 1e11 ? time / 1000 : time) : null }
    } catch {
      throw new AppleAuthError('rejected')
    }
  }

  private async verify(token: string, notice = false): Promise<Record<string, unknown>> {
    const { clientId } = this.required()
    let header: { kid?: unknown; alg?: unknown }
    try {
      header = JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString('utf8'))
    } catch {
      throw new AppleAuthError('rejected')
    }
    const key = typeof header?.kid === 'string' ? await this.signingKey(header.kid) : undefined
    // Signed with a key we may not ask for yet. A person can sign in again, but a refused notice may never come back.
    if (!key && notice && typeof header?.kid === 'string' && Date.now() - this.keysFetchedAt < KEYS_RETRY_MS) throw new AppleAuthError('unavailable')
    // The algorithm comes from Apple's published key, never from the token alone.
    if (!key || key.alg !== header.alg || !['RS256', 'ES256'].includes(key.alg)) throw new AppleAuthError('rejected')
    try {
      return await this.jwt.verifyAsync(token, {
        publicKey: createPublicKey({ key, format: 'jwk' }).export({ type: 'spki', format: 'pem' }) as string,
        algorithms: [key.alg as 'RS256' | 'ES256'],
        issuer: ISSUER,
        audience: clientId,
        clockTolerance: CLOCK_TOLERANCE_SECONDS,
      })
    } catch {
      throw new AppleAuthError('rejected')
    }
  }

  private async signingKey(kid: string): Promise<AppleJwk | undefined> {
    const known = this.keys.get(kid)
    const age = Date.now() - this.keysFetchedAt
    if (known ? age < KEYS_TTL_MS : age < KEYS_RETRY_MS) return known
    try {
      await (this.loading ??= this.loadKeys().finally(() => { this.loading = null }))
    } catch {
      if (known) return known
      throw new AppleAuthError('unavailable')
    }
    return this.keys.get(kid)
  }

  private async loadKeys() {
    const response = await fetch(KEYS_URL, { signal: AbortSignal.timeout(TIMEOUT_MS) })
    const body = (await response.json()) as { keys?: AppleJwk[] }
    if (!response.ok || !body.keys?.length) throw new Error('no keys')
    this.keys = new Map(body.keys.map((key) => [key.kid, key]))
    this.keysFetchedAt = Date.now()
  }

  /** Trades the single-use code for the refresh token that account deletion has to revoke later. */
  async exchangeCode(code: string, sub: string): Promise<string> {
    const response = await this.post(TOKEN_URL, { grant_type: 'authorization_code', code })
    const body = (await response.json().catch(() => null)) as { refresh_token?: unknown; id_token?: unknown; error?: unknown } | null
    if (!response.ok) {
      if (body?.error === 'invalid_grant') throw new AppleAuthError('rejected')
      this.logger.error(`Apple token exchange failed: status=${response.status} error=${knownError(body?.error)}`)
      throw new AppleAuthError('unavailable')
    }
    if (typeof body?.refresh_token !== 'string' || typeof body.id_token !== 'string') throw new AppleAuthError('unavailable')
    // A code of another Apple account must not be attached to this one.
    if ((await this.verify(body.id_token)).sub !== sub) throw new AppleAuthError('rejected')
    return body.refresh_token
  }

  /** Apple answers 200 for a token that is already invalid, so repeating this is safe. */
  async revoke(refreshToken: string): Promise<void> {
    const response = await this.post(REVOKE_URL, { token: refreshToken, token_type_hint: 'refresh_token' })
    if (response.ok) return
    const body = (await response.json().catch(() => null)) as { error?: unknown } | null
    this.logger.error(`Apple revoke failed: status=${response.status} error=${knownError(body?.error)}`)
    throw new AppleAuthError('unavailable')
  }

  private async post(url: string, fields: Record<string, string>): Promise<Response> {
    const { clientId, teamId, keyId, privateKey } = this.required()
    const clientSecret = await this.jwt.signAsync({}, {
      privateKey, algorithm: 'ES256', keyid: keyId, issuer: teamId, subject: clientId, audience: ISSUER, expiresIn: 300,
    })
    try {
      return await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, ...fields }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
    } catch {
      throw new AppleAuthError('unavailable')
    }
  }
}

const ERRORS = ['invalid_request', 'invalid_client', 'invalid_grant', 'unauthorized_client', 'unsupported_grant_type', 'invalid_scope']
const knownError = (value: unknown) => (typeof value === 'string' && ERRORS.includes(value) ? value : 'unknown')
