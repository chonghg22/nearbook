import { Injectable, Logger } from '@nestjs/common'
import {
  authIdentities,
  authSessions,
  bookAcquisitionAttempts,
  db,
  eq,
  events,
  feedback,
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
import { acquisitionSubjectHash } from '../jeongbonaru/book-acquisition-limiter.service'

/**
 * Every table with a user_id. Deleted explicitly: events/feedback/search_logs are only
 * `ON DELETE SET NULL`, and the rest must not depend on the cascade existing in the target DB.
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
  async deleteAccount(supabaseUserId: string): Promise<void> {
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

      for (const table of OWNED_TABLES) await tx.delete(table).where(eq(table.userId, user.id))
      await tx
        .delete(bookAcquisitionAttempts)
        .where(eq(bookAcquisitionAttempts.subjectHash, acquisitionSubjectHash(supabaseUserId)))
      await tx.delete(users).where(eq(users.id, user.id))
      return true
    })
    // No identifier: the log must not outlive the account it describes.
    if (deleted) this.logger.log('account deleted')
  }
}
