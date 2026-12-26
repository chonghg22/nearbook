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
  notificationLogs,
  notificationPreferences,
  pushSubscriptions,
  searchLogs,
  sql,
  users,
  wishlists,
} from '@nearbook/db'
import { lockUser } from '../../common/lock-user'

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

  /** All or nothing. An account that is already gone is a success, so retries are safe. */
  async deleteAccount(supabaseUserId: string, sessionId: string | undefined): Promise<void> {
    const deleted = await db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT set_config('lock_timeout', '3000ms', true), set_config('statement_timeout', '5000ms', true)`
      )
      // Sign-in locks the identity before touching the user row; take the locks in the same order.
      await tx
        .select({ id: authIdentities.id })
        .from(authIdentities)
        .where(
          sql`${authIdentities.userId} = (SELECT u.id FROM nearbook.users u WHERE u.supabase_user_id = ${supabaseUserId})`
        )
        .for('update')
      const user = await lockUser(tx, supabaseUserId)
      if (!user) return false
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

      for (const table of OWNED_TABLES) await tx.delete(table).where(eq(table.userId, user.id))
      const removed = await tx.delete(users).where(eq(users.id, user.id)).returning({ id: users.id })
      // Row-level security or a trigger can skip a row without an error; never report that as deleted.
      if (removed.length !== 1) throw new Error('account row was not deleted')
      return true
    })
    // No identifier: the log must not outlive the account it describes.
    if (deleted) this.logger.log('account deleted')
  }
}
