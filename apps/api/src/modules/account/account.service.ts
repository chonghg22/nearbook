import { Injectable, Logger, UnauthorizedException } from '@nestjs/common'
import {
  and,
  authIdentities,
  authSessions,
  db,
  eq,
  events,
  feedback,
  gt,
  isNull,
  libraryCards,
  ne,
  notificationLogs,
  notificationPreferences,
  pushSubscriptions,
  searchLogs,
  sql,
  users,
  wishlists,
} from '@nearbook/db'
import { lockUser } from '../../common/lock-user'
import { APPLE_PROVIDER } from '../auth/apple/apple-login.service'
import { ProviderUnlinkService } from './provider-unlink.service'

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0]

/**
 * Every table with a user_id. Deleted explicitly: events/feedback/search_logs are only
 * `ON DELETE SET NULL`, and the rest must not depend on the cascade existing in the target DB.
 * book_acquisition_attempts is left alone: production grants the app only SELECT/INSERT there, so a
 * DELETE would fail the whole transaction. It holds a hash of the random id deleted here, and a time.
 */
const OWNED_TABLES = [
  events,
  feedback,
  searchLogs,
  notificationLogs,
  notificationPreferences,
  pushSubscriptions,
  wishlists,
  libraryCards,
  authSessions,
  authIdentities,
] as const

@Injectable()
export class AccountService {
  private readonly logger = new Logger(AccountService.name)

  constructor(private readonly unlink: ProviderUnlinkService) {}

  /** All or nothing. An account that is already gone is a success, so retries are safe. */
  async deleteAccount(supabaseUserId: string, sessionId: string | undefined): Promise<void> {
    const jobs = await db.transaction(async (tx) => {
      await this.limitWaiting(tx)
      // Sign-in locks the identity before touching the user row; take the locks in the same order.
      const identities = await tx
        .select({ id: authIdentities.id, provider: authIdentities.provider, providerUserId: authIdentities.providerUserId })
        .from(authIdentities)
        .where(
          sql`${authIdentities.userId} = (SELECT u.id FROM nearbook.users u WHERE u.supabase_user_id = ${supabaseUserId})`
        )
        .for('update')
      const user = await lockUser(tx, supabaseUserId)
      if (!user) return null
      // Access tokens stay valid for minutes after logout; a logged-out session must not delete anything.
      const [session] = sessionId
        ? await tx
            .select({ id: authSessions.id })
            .from(authSessions)
            .where(
              and(
                eq(authSessions.id, sessionId),
                eq(authSessions.userId, user.id),
                isNull(authSessions.revokedAt),
                gt(authSessions.expiresAt, new Date())
              )
            )
            .for('update')
        : []
      if (!session) throw new UnauthorizedException()

      const queued = await this.unlink.enqueue(tx, identities)
      await this.deleteRows(tx, user.id)
      return queued
    })
    if (!jobs) return
    // No identifier: the log must not outlive the account it describes.
    this.logger.log('account deleted')
    await this.unlink.runNow(jobs)
  }

  /**
   * Apple told us that this person ended the connection or deleted the Apple account. Apple requires the data to go
   * after `consent-revoked` (TN3194), and after `account-deleted` nobody can sign in again.
   *
   * Only an account whose every Apple sign-in came before the event goes. A later sign-in means the person connected
   * again, and notices can arrive late or after our own deletion. An equal time counts as later: seconds may be cut
   * off, and a deletion cannot be undone while a kept account can still be deleted.
   */
  async deleteAfterAppleRevocation(sub: string, eventAt: number): Promise<void> {
    const deleted = await db.transaction(async (tx) => {
      await this.limitWaiting(tx)
      const [identity] = await tx
        .select({ id: authIdentities.id, userId: authIdentities.userId })
        .from(authIdentities)
        .where(and(
          eq(authIdentities.provider, APPLE_PROVIDER),
          eq(authIdentities.providerUserId, sub)
        ))
        .for('update')
      if (!identity) return false
      await tx.select({ id: users.id }).from(users).where(eq(users.id, identity.userId)).for('update')
      // A session row's created_at is the sign-in itself; refreshing never changes it. Compared in the database,
      // because the column has no time zone and was written by its now().
      const [later] = await tx
        .select({ id: authSessions.id })
        .from(authSessions)
        .where(and(
          eq(authSessions.userId, identity.userId),
          eq(authSessions.provider, APPLE_PROVIDER),
          sql`${authSessions.createdAt} >= to_timestamp(${eventAt})::timestamp`
        ))
        .limit(1)
      if (later) return false
      const others = await tx
        .select({ id: authIdentities.id })
        .from(authIdentities)
        .where(and(eq(authIdentities.userId, identity.userId), ne(authIdentities.id, identity.id)))
      if (others.length) {
        // No account has two logins today. If that changes, the other login keeps its data.
        await tx.delete(authSessions).where(and(eq(authSessions.userId, identity.userId), eq(authSessions.provider, APPLE_PROVIDER)))
        await tx.delete(authIdentities).where(eq(authIdentities.id, identity.id))
        return false
      }
      await this.deleteRows(tx, identity.userId)
      return true
    })
    if (deleted) this.logger.log('account deleted after an Apple notice')
  }

  private async limitWaiting(tx: Transaction) {
    await tx.execute(
      sql`SELECT set_config('lock_timeout', '3000ms', true), set_config('statement_timeout', '5000ms', true)`
    )
  }

  private async deleteRows(tx: Transaction, userId: number) {
    for (const table of OWNED_TABLES) await tx.delete(table).where(eq(table.userId, userId))
    const removed = await tx.delete(users).where(eq(users.id, userId)).returning({ id: users.id })
    // Row-level security or a trigger can skip a row without an error; never report that as deleted.
    if (removed.length !== 1) throw new Error('account row was not deleted')
  }
}
