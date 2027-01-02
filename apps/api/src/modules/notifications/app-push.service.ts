import { createHash } from 'crypto'
import { Injectable, Logger, UnauthorizedException } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import {
  and,
  authSessions,
  db,
  eq,
  gt,
  inArray,
  iosDevices,
  isNull,
  lte,
  ne,
  notificationLogs,
  notificationPreferences,
  or,
  pushSubscriptions,
  sql,
  users,
  wishlistPushChecks,
} from '@nearbook/db'
import { AuthService } from '../auth/auth.service'
import type { AuthUser } from '../auth/jwt-payload.interface'
import { ApnsClient, type ApnsEnvironment } from './apns.client'
import { NotificationsService } from './notifications.service'
import { PushService } from './push.service'

/**
 * One log row per book and alert, whether it went to phones, browsers or both.
 * Mail (with the web push that goes out next to it) keeps its own type, so one never silences the other.
 */
export const APP_PUSH_TYPE = 'wishlist_push'
const TAP_PATH = '/me/wishlist?source=push'
const MAX_LOOKUPS = 300

export interface AppPushHit {
  isbn: string
  title: string
  libraryId: number
  libraryName: string
}

/**
 * How far the signed-in person's wishlist is checked:
 * - `full`: every book, in the run that already checks readers with mail alerts
 * - `limited`: in turn, within a daily number of extra lookups
 * - `shared`: only books that were looked up that day for someone else
 * - `no-library`: never, because there is no library to check
 */
export type AppPushCoverage = 'full' | 'limited' | 'shared' | 'no-library'

/** A book that readers without mail wait for at one library. */
export interface WaitingBook {
  isbn: string
  libraryId: number
  libraryName: string
  readers: { userId: number; title: string }[]
  /** An extra lookup already asked about it today. */
  lookedUpToday: boolean
  /** Its last alert did not get through. */
  retryFirst: boolean
}

/** Nobody can mail this account. Kakao and Apple sign-in store no address. */
const noAddress = () => sql`coalesce(${users.email}, '') = ''`
const today = () => sql`(date_trunc('day', now() AT TIME ZONE 'Asia/Seoul') AT TIME ZONE 'Asia/Seoul')`

@Injectable()
export class AppPushService {
  private readonly logger = new Logger(AppPushService.name)
  /** Extra provider lookups a day, app and web together, for readers the mail run does not cover. 0 unless the owner sets it. */
  readonly lookupLimit: number

  constructor(
    private readonly apns: ApnsClient,
    private readonly authService: AuthService,
    private readonly notifications: NotificationsService,
    private readonly webPush: PushService,
    config: ConfigService,
  ) {
    const limit = Number(config.get<string>('WISHLIST_PUSH_DAILY_LOOKUPS')?.trim() || 0)
    this.lookupLimit = Number.isInteger(limit) && limit > 0 ? Math.min(limit, MAX_LOOKUPS) : 0
  }

  /** The iOS app's alerts. */
  get enabled() {
    return this.apns.enabled
  }

  /** Some way to reach a reader without mail. */
  get anyEnabled() {
    return this.enabled || this.webPush.isConfigured()
  }

  async getDevice(auth: AuthUser): Promise<{ registered: boolean; coverage: AppPushCoverage }> {
    const user = await this.authService.requireUser(auth.supabaseUserId)
    const [device] = auth.sessionId
      ? await db.select({ id: iosDevices.sessionId }).from(iosDevices).where(eq(iosDevices.sessionId, auth.sessionId))
      : []
    return { registered: Boolean(device), coverage: await this.coverage(user) }
  }

  private async coverage(user: { id: number; email: string | null; region: string | null }): Promise<AppPushCoverage> {
    if (!(await this.notifications.getDefaultLibraryForUser(user.id, user.region))) return 'no-library'
    const [mail] = await db.select({ userId: notificationPreferences.userId }).from(notificationPreferences).where(and(
      eq(notificationPreferences.userId, user.id),
      eq(notificationPreferences.emailOnAvailable, true),
      eq(notificationPreferences.emailStatus, 'active'),
    ))
    if (mail && user.email) return 'full'
    return this.lookupLimit > 0 ? 'limited' : 'shared'
  }

  /** One device per session and one session per device: the last sign-in on a phone gets its alerts. */
  async register(auth: AuthUser, token: string, environment: ApnsEnvironment) {
    const sessionId = auth.sessionId
    if (!sessionId) throw new UnauthorizedException()
    await db.transaction(async (tx) => {
      // Logout updates this row first and then removes the device, so a late registration cannot outlive it.
      const [session] = await tx.select({ id: authSessions.id }).from(authSessions)
        .where(and(eq(authSessions.id, sessionId), isNull(authSessions.revokedAt), gt(authSessions.expiresAt, new Date())))
        .for('update')
      if (!session) throw new UnauthorizedException()
      await tx.delete(iosDevices).where(and(eq(iosDevices.token, token), ne(iosDevices.sessionId, sessionId)))
      const values = { token, environment, registeredAt: new Date() }
      await tx.insert(iosDevices).values({ sessionId, ...values })
        .onConflictDoUpdate({ target: iosDevices.sessionId, set: values })
    })
  }

  /**
   * Ends what other sessions registered for this phone; the token itself is not stored.
   * Someone who somehow knew a stranger's token could silence that phone, as `register` already allows. The token is
   * 32 random bytes that we never show, and the phone registers again the next time its app is opened.
   */
  async release(auth: AuthUser, token: string) {
    if (!auth.sessionId) throw new UnauthorizedException()
    await db.delete(iosDevices).where(and(eq(iosDevices.token, token), ne(iosDevices.sessionId, auth.sessionId)))
  }

  async unregister(auth: AuthUser) {
    if (auth.sessionId) await db.delete(iosDevices).where(eq(iosDevices.sessionId, auth.sessionId))
  }

  /** Devices of ended sessions get nothing; their tokens are not kept either. */
  async removeEndedDevices() {
    if (!this.enabled) return
    const ended = db.select({ id: authSessions.id }).from(authSessions)
      .where(or(sql`${authSessions.revokedAt} IS NOT NULL`, lte(authSessions.expiresAt, new Date())))
    await db.delete(iosDevices).where(inArray(iosDevices.sessionId, ended))
  }

  /**
   * Sends one alert about these books to every phone of the reader, and `withWeb` to the browsers of a reader without
   * an address, leaving out books already alerted in the window. Both belong to one log, so neither repeats the other.
   * The log is saved first: after a crash or a lost answer the reader misses one alert instead of getting it twice.
   */
  async notify(userId: number, hits: AppPushHit[], windowDays: number, withWeb = false): Promise<'sent' | 'nothing' | 'failed'> {
    const devices = !this.enabled ? [] : await db
      .select({ sessionId: iosDevices.sessionId, token: iosDevices.token, environment: iosDevices.environment })
      .from(iosDevices)
      .innerJoin(authSessions, eq(authSessions.id, iosDevices.sessionId))
      .where(and(eq(authSessions.userId, userId), isNull(authSessions.revokedAt), gt(authSessions.expiresAt, new Date())))
    const web = withWeb && (await this.webReaders(eq(users.id, userId))).length > 0
    if ((!devices.length && !web) || !hits.length) return 'nothing'

    const recent = await db.select({ isbn: notificationLogs.isbn, libraryId: notificationLogs.libraryId }).from(notificationLogs)
      .where(and(
        eq(notificationLogs.userId, userId),
        eq(notificationLogs.type, APP_PUSH_TYPE),
        eq(notificationLogs.status, 'sent'),
        inArray(notificationLogs.isbn, hits.map((hit) => hit.isbn)),
        sql`${notificationLogs.sentAt} > now() - (${windowDays} || ' days')::interval`,
      ))
    const fresh = hits.filter((hit) => !recent.some((log) => log.isbn === hit.isbn && log.libraryId === hit.libraryId))
    if (!fresh.length) return 'nothing'

    const logs = await db.insert(notificationLogs).values(fresh.map((hit) => ({
      userId, type: APP_PUSH_TYPE, isbn: hit.isbn, libraryId: hit.libraryId, status: 'sent', deliveryStatus: null,
    }))).returning({ id: notificationLogs.id })

    const payload = appPushPayload(fresh)
    // The same books produce the same id, so a repeated send replaces the first one on the phone.
    const collapseId = createHash('sha256').update(fresh.map((hit) => `${hit.isbn}:${hit.libraryId}`).sort().join()).digest('hex').slice(0, 32)
    let reached = false
    for (const device of devices) {
      const result = await this.apns.send(device.token, device.environment as ApnsEnvironment, payload, collapseId)
      if (result.status === 'sent' || result.status === 'unknown') reached = true
      // The phone may have registered again after the moment Apple names; that registration stays.
      if (result.status === 'invalid')
        await db.delete(iosDevices).where(and(
          eq(iosDevices.token, device.token),
          ...(result.since ? [lte(iosDevices.registeredAt, result.since)] : []),
        ))
    }
    if (web) {
      const result = await this.webPush.sendToUser(userId, webPushPayload(fresh))
      if (result.sent || result.unknown) reached = true
    }
    if (reached) return 'sent'
    await db.update(notificationLogs).set({ status: 'failed' }).where(inArray(notificationLogs.id, logs.map((log) => log.id)))
    return 'failed'
  }

  /**
   * Who turned web push on, has no address and did not switch alerts off. A reader with an address gets web push next
   * to the mail and never here. With alerts off such a reader gets no web push either, so the switch means the same.
   */
  private async webReaders(only: ReturnType<typeof eq>) {
    if (!this.webPush.isConfigured()) return []
    return db
      .selectDistinct({ userId: users.id, region: users.region, frequency: notificationPreferences.digestFrequency })
      .from(pushSubscriptions)
      .innerJoin(users, eq(users.id, pushSubscriptions.userId))
      .innerJoin(notificationPreferences, eq(notificationPreferences.userId, users.id))
      .where(and(noAddress(), eq(notificationPreferences.emailOnAvailable, true), only))
  }

  /**
   * Books of readers with a phone or web push whom the mail run does not cover, the longest unchecked first.
   * A book counts from its last check, or from when it was wished for, so what did not fit today comes first
   * tomorrow and new wishes cannot push it back. A book whose last alert failed goes before all of them. Within the same day, more waiting readers go first.
   */
  async waitingBooks(weekly: boolean): Promise<WaitingBook[]> {
    const frequencies = inArray(notificationPreferences.digestFrequency, weekly ? ['daily', 'weekly'] : ['daily'])
    const phones = !this.enabled ? [] : await db
      .selectDistinct({ userId: users.id, region: users.region, frequency: notificationPreferences.digestFrequency })
      .from(iosDevices)
      .innerJoin(authSessions, eq(authSessions.id, iosDevices.sessionId))
      .innerJoin(users, eq(users.id, authSessions.userId))
      .innerJoin(notificationPreferences, eq(notificationPreferences.userId, users.id))
      .where(and(
        isNull(authSessions.revokedAt),
        gt(authSessions.expiresAt, new Date()),
        frequencies,
        sql`NOT (coalesce(${users.email}, '') <> '' AND ${notificationPreferences.emailOnAvailable} AND ${notificationPreferences.emailStatus} = 'active')`,
      ))
    // Someone with both is one reader.
    const readers = new Map([...phones, ...(await this.webReaders(frequencies))].map((reader) => [reader.userId, reader]))

    const books = new Map<string, WaitingBook & { since: number }>()
    for (const reader of readers.values()) {
      const library = await this.notifications.getDefaultLibraryForUser(reader.userId, reader.region)
      if (!library) continue
      const windowDays = reader.frequency === 'weekly' ? 14 : 7
      const wished = (await db.execute(sql`
        SELECT w.isbn, b.title, extract(epoch FROM coalesce(c.checked_at, w.added_at::timestamptz))::float8 AS since,
          coalesce(c.looked_up_at >= ${today()}, false) AS looked, coalesce(c.retry_first, false) AS retry
        FROM nearbook.wishlists w
        LEFT JOIN nearbook.book_cache b ON b.isbn = w.isbn
        LEFT JOIN nearbook.wishlist_push_checks c ON c.isbn = w.isbn AND c.library_id = ${library.libraryId}
        WHERE w.user_id = ${reader.userId} AND NOT EXISTS (
          SELECT 1 FROM nearbook.notification_logs l
          WHERE l.user_id = w.user_id AND l.isbn = w.isbn AND l.library_id = ${library.libraryId} AND l.status = 'sent'
            AND l.sent_at > now() - (${windowDays} || ' days')::interval)
      `)) as unknown as { isbn: string; title: string | null; since: number; looked: boolean; retry: boolean }[]
      for (const row of wished) {
        const key = `${row.isbn}:${library.libraryId}`
        const book = books.get(key) ?? { isbn: row.isbn, ...library, readers: [], since: row.since, lookedUpToday: row.looked, retryFirst: row.retry }
        book.since = Math.min(book.since, row.since)
        book.readers.push({ userId: reader.userId, title: row.title ?? `ISBN ${row.isbn}` })
        books.set(key, book)
      }
    }
    return [...books.values()].sort((a, b) => Number(b.retryFirst) - Number(a.retryFirst) ||
      day(a.since) - day(b.since) || b.readers.length - a.readers.length || a.since - b.since)
  }

  /** What is left of today's extra lookups. Counted in the database, so a second run on the same day cannot exceed it. */
  async lookupsLeft(): Promise<number> {
    if (!this.lookupLimit) return 0
    const [{ used }] = await db.select({ used: sql<number>`count(*)::int` }).from(wishlistPushChecks)
      .where(sql`${wishlistPushChecks.lookedUpAt} >= ${today()}`)
    return Math.max(0, this.lookupLimit - used)
  }

  async markChecked({ isbn, libraryId }: { isbn: string; libraryId: number }, lookedUp: boolean, retryFirst: boolean) {
    // The database's clock, which also decides what "today" is.
    const set = { checkedAt: sql`now()`, ...(lookedUp && { lookedUpAt: sql`now()` }), retryFirst }
    await db.insert(wishlistPushChecks).values({ isbn, libraryId, ...set })
      .onConflictDoUpdate({ target: [wishlistPushChecks.isbn, wishlistPushChecks.libraryId], set })
  }

  async clearRetry({ isbn, libraryId }: { isbn: string; libraryId: number }) {
    await db.update(wishlistPushChecks).set({ retryFirst: false })
      .where(and(eq(wishlistPushChecks.isbn, isbn), eq(wishlistPushChecks.libraryId, libraryId)))
  }

  async forgetOldChecks() {
    await db.delete(wishlistPushChecks).where(lte(wishlistPushChecks.checkedAt, new Date(Date.now() - 90 * 24 * 60 * 60 * 1000)))
  }

  /** Ends the batch. Errors of one reader never reach the caller. */
  finish() {
    this.apns.close()
  }

  warn(error: unknown) {
    // Code only: database errors can carry values.
    this.logger.warn(`wishlist push skipped: code=${String((error as { code?: unknown })?.code ?? 'unknown')}`)
  }
}

const day = (seconds: number) => Math.floor(seconds / 86_400)

/** The same words for everyone, with or without mail. */
export function webPushPayload(hits: { title: string }[]) {
  const [first] = hits
  return {
    title: hits.length > 1 ? `위시한 책 ${hits.length}권이 대출 가능해졌어요` : '위시한 책이 대출 가능해졌어요',
    body: hits.length > 1
      ? `${first.title} 외 ${hits.length - 1}권을 확인해 보세요.`
      : `${first.title}을(를) 지금 확인해 보세요.`,
    url: `${process.env.NEXT_PUBLIC_APP_URL ?? process.env.APP_URL ?? 'https://www.near-book.com'}${TAP_PATH}`,
  }
}

export function appPushPayload(hits: AppPushHit[]) {
  const [first] = hits
  const title = first.title.length > 60 ? `${first.title.slice(0, 59)}…` : first.title
  return {
    aps: {
      alert: {
        title: '찜한 책을 빌릴 수 있어요',
        body: `${title}${hits.length > 1 ? ` 외 ${hits.length - 1}권` : ''} · ${first.libraryName}`,
      },
      // Sent after the 4 a.m. check: it waits silently in the list instead of waking anyone.
      'interruption-level': 'passive',
      'thread-id': 'wishlist',
    },
    path: TAP_PATH,
  }
}
