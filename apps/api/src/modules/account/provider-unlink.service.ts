import { Injectable, Logger } from '@nestjs/common'
import { Cron } from '@nestjs/schedule'
import { and, appleRefreshTokens, asc, authIdentities, db, eq, inArray, lte, providerUnlinkJobs } from '@nearbook/db'
import { AppleAuthClient } from '../auth/apple/apple-auth.client'
import { APPLE_PROVIDER } from '../auth/apple/apple-login.service'
import { KakaoOAuthClient } from '../auth/kakao-oauth.client'
import { NotifyService } from '../notify/notify.service'

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0]
type Identity = { id: number; provider: string; providerUserId: string }

const KEEP_MS = 7 * 24 * 60 * 60 * 1000
const MAX_WAIT_MS = 12 * 60 * 60 * 1000
const BATCH = 20

/**
 * Ends the connection at Kakao or Apple after an account is deleted.
 *
 * Our data is deleted first and never waits for the provider: a person's deletion must not fail because another
 * company is down, and Apple says the deletion still has to be fulfilled when its token cannot be revoked (TN3194).
 * The work is saved in the same transaction as the deletion, tried once right away and then every hour.
 * It holds only what the provider needs, and is removed on success or after seven days.
 */
@Injectable()
export class ProviderUnlinkService {
  private readonly logger = new Logger(ProviderUnlinkService.name)

  constructor(
    private readonly kakao: KakaoOAuthClient,
    private readonly apple: AppleAuthClient,
    private readonly notify: NotifyService,
  ) {}

  /** Nothing is saved while a provider is not configured, so deletion then works exactly as before. */
  async enqueue(tx: Transaction, identities: Identity[]): Promise<string[]> {
    const jobs: (typeof providerUnlinkJobs.$inferInsert)[] = []
    for (const { id, provider, providerUserId } of identities) {
      if (provider === 'kakao' && this.kakao.canUnlink) jobs.push({ provider, providerUserId })
      if (provider !== APPLE_PROVIDER) continue
      const [token] = await tx.select().from(appleRefreshTokens).where(eq(appleRefreshTokens.identityId, id))
      if (token) jobs.push({ provider, providerUserId, secretEncrypted: token.tokenEncrypted })
    }
    if (!jobs.length) return []
    return (await tx.insert(providerUnlinkJobs).values(jobs).returning({ id: providerUnlinkJobs.id })).map((job) => job.id)
  }

  /** The account is already gone, so nothing here may turn its deletion into an error. */
  async runNow(ids: string[]) {
    if (!ids.length) return
    try {
      await this.run(await db.select().from(providerUnlinkJobs).where(inArray(providerUnlinkJobs.id, ids)))
    } catch (error) {
      this.logger.warn(`provider unlink will be retried: code=${String((error as { code?: unknown })?.code ?? 'unknown')}`)
    }
  }

  @Cron('17 * * * *')
  async retry() {
    try {
      // Also while a provider is switched off: what is left must still go after seven days.
      await this.run(await db.select().from(providerUnlinkJobs)
        .where(lte(providerUnlinkJobs.nextAttemptAt, new Date()))
        .orderBy(asc(providerUnlinkJobs.nextAttemptAt))
        .limit(BATCH))
    } catch (error) {
      // 42P01: the iOS migration has not been applied yet.
      const code = (error as { code?: unknown })?.code
      if (code !== '42P01') this.logger.error(`provider unlink retry stopped: code=${String(code ?? 'unknown')}`)
    }
  }

  private async run(jobs: (typeof providerUnlinkJobs.$inferSelect)[]) {
    for (const job of jobs) {
      if (await this.isConnectedAgain(job) || await this.unlink(job)) {
        await db.delete(providerUnlinkJobs).where(eq(providerUnlinkJobs.id, job.id))
        continue
      }
      if (Date.now() - job.createdAt.getTime() > KEEP_MS) {
        await db.delete(providerUnlinkJobs).where(eq(providerUnlinkJobs.id, job.id))
        this.logger.error(`provider unlink gave up: provider=${job.provider}`)
        await this.notify.sendDiscord({
          level: 'warn',
          title: '외부 로그인 연결 끊기 실패',
          description: `삭제한 계정의 ${job.provider} 연결을 7일 동안 끊지 못했습니다. 설정과 제공자 상태를 확인해 주세요.`,
          cooldownKey: `provider-unlink-${job.provider}`,
          cooldownMs: 24 * 60 * 60 * 1000,
        })
        continue
      }
      const wait = Math.min(2 ** job.attempts * 30 * 60 * 1000, MAX_WAIT_MS)
      await db.update(providerUnlinkJobs)
        .set({ attempts: job.attempts + 1, nextAttemptAt: new Date(Date.now() + wait) })
        .where(eq(providerUnlinkJobs.id, job.id))
    }
  }

  /** The person signed up again in the meantime; ending that new connection would be wrong. */
  private async isConnectedAgain(job: { provider: string; providerUserId: string }) {
    const [identity] = await db.select({ id: authIdentities.id }).from(authIdentities)
      .where(and(eq(authIdentities.provider, job.provider), eq(authIdentities.providerUserId, job.providerUserId)))
    return Boolean(identity)
  }

  private async unlink(job: { provider: string; providerUserId: string; secretEncrypted: string | null }) {
    try {
      if (job.provider === 'kakao') {
        await this.kakao.unlink(job.providerUserId)
        return true
      }
      const token = job.secretEncrypted && this.apple.openToken(job.secretEncrypted)
      if (!token) throw new Error('token cannot be read')
      await this.apple.revoke(token)
      return true
    } catch {
      // The clients log what an operator can fix. No identifier here: it belongs to a deleted account.
      this.logger.warn(`provider unlink failed: provider=${job.provider}`)
      return false
    }
  }
}
