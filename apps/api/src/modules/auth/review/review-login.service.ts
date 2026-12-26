import { HttpException, HttpStatus, Injectable, Logger, OnModuleInit, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { SessionService, type IssuedSession } from '../session.service'
import { ReviewAttemptLimiter } from './review-attempt-limiter'
import { matchesReviewCredentials, parseReviewCredentials, type ReviewCredentials } from './review-credentials'
import { ReviewHashQueue } from './review-hash-queue'
import { addReviewSamples } from './review-samples'

/** The only identity this login can open. It is never taken from the request, so no input reaches another account. */
export const REVIEW_PROVIDER = 'review'
const REVIEW_IDENTITY = 'app-review'
const REVIEW_NICKNAME = '심사용 계정 (Reviewer)'
const REVOKE_TIMEOUT_MS = 3_000

/** 앱 심사자가 카카오 계정 없이 로그인하는 길. 환경변수 두 개가 모두 올바를 때만 켜진다. */
@Injectable()
export class ReviewLoginService implements OnModuleInit {
  private readonly logger = new Logger(ReviewLoginService.name)
  private readonly credentials: ReviewCredentials | null
  private readonly limiter = new ReviewAttemptLimiter()
  private readonly hashing = new ReviewHashQueue()

  constructor(
    config: ConfigService,
    private readonly sessions: SessionService,
  ) {
    const id = config.get<string>('REVIEW_LOGIN_ID')
    const hash = config.get<string>('REVIEW_LOGIN_PASSWORD_HASH')
    const signing = (config.get<string>('AUTH_JWT_SECRET') ?? '').length >= 32
    this.credentials = signing ? parseReviewCredentials(id, hash) : null
    if (this.credentials) this.logger.log('review login is on')
    else if (id || hash) this.logger.warn('review login is off: REVIEW_LOGIN_ID, REVIEW_LOGIN_PASSWORD_HASH or AUTH_JWT_SECRET is missing or malformed')
  }

  /**
   * Starting while off ends every session this login opened, so turning it on again cannot revive them.
   * A slow or missing database must not keep the API from starting; refresh still refuses these sessions while off.
   */
  async onModuleInit() {
    if (this.enabled) return
    let timer: NodeJS.Timeout | undefined
    const ended = await Promise.race([
      this.sessions.revokeProvider(REVIEW_PROVIDER, REVOKE_TIMEOUT_MS).then(() => true, () => false),
      new Promise<false>((resolve) => { timer = setTimeout(() => resolve(false), REVOKE_TIMEOUT_MS) }),
    ])
    clearTimeout(timer)
    if (!ended) this.logger.warn('review sessions could not be ended; restart the API while the login is off before turning it on again')
  }

  get enabled() {
    return this.credentials !== null
  }

  /** `clientIp` is null when the caller's address is unknown; only the shared limit applies then. */
  async signIn(id: string, password: string, clientIp: string | null, userAgent?: string): Promise<IssuedSession> {
    const credentials = this.credentials
    const giveBack = credentials && this.limiter.take(clientIp)
    if (!credentials || !giveBack) throw new HttpException('too_many_attempts', HttpStatus.TOO_MANY_REQUESTS)
    const matches = this.hashing.run(() => matchesReviewCredentials(credentials, id, password))
    if (!matches) {
      // Nothing was checked, so this must not use up the reviewer's attempts. The answer is the same for any id.
      giveBack()
      throw new ServiceUnavailableException('login_busy')
    }
    if (!(await matches)) {
      this.logger.warn('review login failed')
      throw new UnauthorizedException('login_failed')
    }
    giveBack()

    const session = await this.sessions.signIn(REVIEW_PROVIDER, REVIEW_IDENTITY, REVIEW_NICKNAME, userAgent)
    // Missing examples are not worth refusing the reviewer.
    await addReviewSamples(session.user.id).catch(() => this.logger.error('review samples could not be added'))
    return session
  }
}
