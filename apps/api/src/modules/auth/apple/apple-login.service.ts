import { createHash } from 'crypto'
import { Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { appleRefreshTokens, authUsedNonces, db, lt } from '@nearbook/db'
import { SessionService, type IssuedSession } from '../session.service'
import { AppleAuthClient, AppleAuthError } from './apple-auth.client'

export const APPLE_PROVIDER = 'apple'
/** The web gives the app a nonce for ten minutes; an older token was not made for this sign-in. */
const MAX_TOKEN_AGE_SECONDS = 10 * 60

const sha256 = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex')

export interface AppleSignIn {
  identityToken: string
  authorizationCode: string
  /** The secret the web kept in the browser's cookie. The token carries only its SHA-256. */
  nonce: string
  fullName?: string
}

@Injectable()
export class AppleLoginService {
  constructor(
    private readonly apple: AppleAuthClient,
    private readonly sessions: SessionService,
    private readonly config: ConfigService,
  ) {}

  get enabled() {
    return this.apple.enabled && (this.config.get<string>('AUTH_JWT_SECRET') ?? '').length >= 32
  }

  /**
   * An Apple account always opens its own account here. It is never joined to a Kakao account by email:
   * the email is not requested, and a matching address would not prove that both accounts are one person's.
   */
  async signIn(input: AppleSignIn, userAgent?: string): Promise<IssuedSession> {
    try {
      const identity = await this.apple.verifyIdentityToken(input.identityToken)
      if (identity.nonce !== sha256(input.nonce)) throw new AppleAuthError('rejected')
      if (identity.issuedAt < Date.now() / 1000 - MAX_TOKEN_AGE_SECONDS) throw new AppleAuthError('rejected')
      await this.useOnce(identity.nonce, identity.expiresAt)

      const refreshToken = this.apple.sealToken(await this.apple.exchangeCode(input.authorizationCode, identity.sub))
      const nickname = input.fullName?.trim().slice(0, 64) || undefined
      return await this.sessions.signIn(APPLE_PROVIDER, identity.sub, nickname, userAgent, async (tx, identityId) => {
        const values = { tokenEncrypted: refreshToken, updatedAt: new Date() }
        await tx.insert(appleRefreshTokens).values({ identityId, ...values })
          .onConflictDoUpdate({ target: appleRefreshTokens.identityId, set: values })
      })
    } catch (error) {
      if (!(error instanceof AppleAuthError)) throw error
      if (error.reason === 'rejected') throw new UnauthorizedException('login_failed')
      throw new ServiceUnavailableException('login_unavailable')
    }
  }

  /** Only tokens Apple signed reach this, so strangers cannot fill the table. */
  private async useOnce(nonce: string, expiresAt: number) {
    // Kept a little longer than the token itself, which is accepted with a small clock difference.
    await db.delete(authUsedNonces).where(lt(authUsedNonces.expiresAt, new Date(Date.now() - 5 * 60 * 1000)))
    const used = await db.insert(authUsedNonces)
      .values({ nonceHash: sha256(nonce), expiresAt: new Date(expiresAt * 1000) })
      .onConflictDoNothing()
      .returning({ nonceHash: authUsedNonces.nonceHash })
    if (!used.length) throw new AppleAuthError('rejected')
  }
}
