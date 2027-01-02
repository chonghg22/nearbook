import { Injectable, Logger } from '@nestjs/common'
import { Cron } from '@nestjs/schedule'
import {
  and,
  db,
  eq,
  inArray,
  notificationLogs,
  notificationPreferences,
  sql,
  users,
  wishlists,
  bookCache,
} from '@nearbook/db'
import { holdingFailure } from '../libraries/holding-observation'
import { QuotaAccountingUnavailableError } from '../quota/quota.errors'
import { NotifyService } from '../notify/notify.service'
import { JeongbonaruService } from '../jeongbonaru/jeongbonaru.service'
import { NotificationsService } from './notifications.service'
import { ResendClient } from './resend.client'
import { renderWishlistDigestEmail, WishlistDigestHit } from './templates/wishlist-digest'
import { PushService } from './push.service'
import { AppPushService, webPushPayload, type AppPushHit } from './app-push.service'

interface Candidate extends WishlistDigestHit {
  userId: number
  email: string
  nickname: string | null
  unsubscribeToken: string
  libraryId: number
  digestFrequency: 'daily' | 'weekly'
}

/** One run (daily + weekly). Nothing here is stored, so an unconfirmed book is simply checked again next time. */
interface RunState {
  /** Answers of this run by `isbn:library`, so the same book is never asked twice, not even after a failure. */
  answers: Map<string, 'available' | 'unavailable' | 'failed'>
  failedBooks: number
  uncheckedBooks: number
  failedMails: number
  failuresInARow: number
  stopped: 'quota' | 'provider' | null
}

@Injectable()
export class WishlistDigestCron {
  private readonly logger = new Logger(WishlistDigestCron.name)
  private readonly maxCandidates = 300
  /** A provider outage must not spend the shared daily budget on every remaining book. */
  private readonly maxFailuresInARow = 5
  private running = false

  constructor(
    private readonly jeongbonaru: JeongbonaruService,
    private readonly notificationsService: NotificationsService,
    private readonly resend: ResendClient,
    private readonly notify: NotifyService,
    private readonly pushService: PushService,
    private readonly appPush: AppPushService,
  ) {}

  @Cron('0 4 * * *', { timeZone: 'Asia/Seoul' })
  async runScheduled() {
    await this.run('scheduled')
  }

  async run(source: 'scheduled' | 'manual' = 'manual') {
    // Two overlapping runs would both miss each other's log and mail the same reader twice.
    if (this.running) {
      this.logger.warn('wishlist digest skipped: already running')
      return { ok: true, skipped: true, reason: 'running' }
    }
    this.running = true
    const state: RunState = {
      answers: new Map(), failedBooks: 0, uncheckedBooks: 0, failedMails: 0, failuresInARow: 0, stopped: null,
    }
    try {
      return await this.runAll(source, state)
    } catch (error) {
      // Code only: database errors can carry addresses.
      this.logger.error(`wishlist digest aborted: code=${String((error as { code?: unknown })?.code ?? 'unknown')}`)
      await this.notify.sendDiscord({
        level: 'warn',
        title: '찜 알림 중단',
        description: '저장소 오류로 찜 알림을 끝까지 보내지 못했습니다. 남은 책은 다음 실행에서 다시 확인합니다.',
        cooldownKey: 'wishlist-digest-aborted',
        cooldownMs: 60 * 60 * 1000,
      })
      throw error
    } finally {
      this.running = false
    }
  }

  private async runAll(source: 'scheduled' | 'manual', state: RunState) {
    const now = new Date()
    const kstDayOfWeek = Number(
      new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Seoul', weekday: 'short' })
        .format(now)
        .replace('Sun', '0')
        .replace('Mon', '1')
        .replace('Tue', '2')
        .replace('Wed', '3')
        .replace('Thu', '4')
        .replace('Fri', '5')
        .replace('Sat', '6'),
    )

    const daily = await this.runForFrequency('daily', { lookbackDays: 1 }, state)
    const weekly = await this.runForFrequency('weekly', { lookbackDays: 7, onlyDow: kstDayOfWeek }, state)
    const push = await this.runForPushReaders(kstDayOfWeek === 1, state)
    await this.warnIfIncomplete(state)

    return {
      ok: true,
      skipped: false,
      daily,
      weekly,
      ...(push && { push }),
      source,
      failedBooks: state.failedBooks,
      uncheckedBooks: state.uncheckedBooks,
      stopped: state.stopped,
    }
  }

  private async warnIfIncomplete(state: RunState) {
    const { failedBooks, uncheckedBooks, failedMails, stopped } = state
    if (!failedBooks && !uncheckedBooks && !failedMails) return

    this.logger.warn(`wishlist digest incomplete: failedBooks=${failedBooks}, uncheckedBooks=${uncheckedBooks}, failedMails=${failedMails}, stopped=${stopped ?? 'no'}`)
    const reason = stopped === 'quota' ? ' 오늘 쓸 수 있는 정보나루 호출이 없어 조회를 멈췄습니다.'
      : stopped === 'provider' ? ' 정보나루 조회가 계속 실패해 조회를 멈췄습니다.' : ''
    await this.notify.sendDiscord({
      level: 'warn',
      title: '찜 알림 일부 누락',
      description: `조회 실패 ${failedBooks}권, 확인하지 못한 책 ${uncheckedBooks}권, 메일 실패 ${failedMails}명.${reason} 다음 실행에서 다시 확인합니다.`,
      cooldownKey: 'wishlist-digest-incomplete',
      cooldownMs: 60 * 60 * 1000,
    })
  }

  private async runForFrequency(
    frequency: 'daily' | 'weekly',
    opts: { lookbackDays: number; onlyDow?: number },
    state: RunState,
  ) {
    const candidates = await this.collectCandidates(frequency, opts, state)
    const grouped = this.groupByUser(candidates)
    let sentUsers = 0
    let failedUsers = 0

    for (const [userId, hits] of grouped.entries()) {
      const first = hits[0]
      if (!first) continue

      try {
        // Candidates were collected minutes ago; the account may be gone or mail turned off by now.
        const [current] = await db
          .select({ id: users.id })
          .from(users)
          .innerJoin(notificationPreferences, eq(notificationPreferences.userId, users.id))
          .where(and(
            eq(users.id, userId),
            eq(notificationPreferences.emailOnAvailable, true),
            eq(notificationPreferences.emailStatus, 'active'),
            eq(notificationPreferences.digestFrequency, frequency),
          ))
        if (!current) continue

        const unsubscribeUrl = this.makeUnsubscribeUrl(first.unsubscribeToken)
        const downgradeUrl = this.makeDowngradeUrl(first.unsubscribeToken)
        const { subject, html, text } = renderWishlistDigestEmail({
          nickname: first.nickname ?? '독자님',
          hits,
          unsubscribeUrl,
          downgradeUrl,
          tone: frequency,
          periodDays: opts.lookbackDays,
        })

        // Saved before sending: if anything fails later, the next run must not mail the same books again.
        const logs = await db.insert(notificationLogs).values(
          hits.map((hit) => ({
            userId,
            type: 'wishlist_available',
            isbn: hit.isbn,
            libraryId: hit.libraryId,
            status: 'sent',
            deliveryStatus: 'queued',
            deliveryUpdatedAt: new Date(),
          })),
        ).returning({ id: notificationLogs.id })

        const result = await this.resend.send({
          to: first.email,
          subject,
          html,
          text,
          tag: `wishlist_${frequency}`,
          unsubscribeUrl,
        })

        await db
          .update(notificationLogs)
          .set(result.ok
            ? { resendMessageId: result.messageId }
            : { status: 'failed', deliveryStatus: 'bounced', deliveryUpdatedAt: new Date() })
          .where(inArray(notificationLogs.id, logs.map((log) => log.id)))

        try {
          await this.pushService.sendToUser(userId, webPushPayload(hits))
        } catch {
          this.logger.warn('wishlist digest push failed for one user')
        }
        if (this.appPush.enabled)
          await this.appPush.notify(userId, hits, frequency === 'weekly' ? 14 : 7).catch((error: unknown) => this.appPush.warn(error))

        if (result.ok) {
          sentUsers += 1
          await db
            .update(notificationPreferences)
            .set({
              lastDigestSentAt: new Date(),
              updatedAt: new Date(),
            })
            .where(eq(notificationPreferences.userId, userId))
        } else {
          failedUsers += 1
          state.failedMails += 1
        }
      } catch (error) {
        // Only an account deleted since the check above (foreign key violation, nothing sent yet) is skipped.
        // Any other failure to save the log stops the batch: without a log, mails would repeat on the next run.
        if ((error as { code?: unknown })?.code !== '23503') throw error
        failedUsers += 1
        this.logger.warn('wishlist digest skipped one user: account deleted during the run')
      }
    }

    this.logger.log(`wishlist digest ${frequency}: users=${grouped.size}, hits=${candidates.length}, sent=${sentUsers}, failed=${failedUsers}`)

    return { users: grouped.size, hits: candidates.length, sentUsers, failedUsers }
  }

  /**
   * Readers with the iOS app or web push whom mail does not reach, usually because their account has no address.
   * They share every answer this run already has. Further lookups happen only within WISHLIST_PUSH_DAILY_LOOKUPS
   * (one number a day for both), this run's 300 books and the daily provider budget.
   */
  private async runForPushReaders(monday: boolean, state: RunState) {
    if (!this.appPush.anyEnabled) return null
    try {
      await this.appPush.removeEndedDevices()
      const books = await this.appPush.waitingBooks(monday)
      const known = ({ isbn, libraryId }: { isbn: string; libraryId: number }) => state.answers.has(`${isbn}:${libraryId}`)
      const shared = books.filter(known)
      const extra = books.filter((book) => !known(book) && !book.lookedUpToday)
        .slice(0, Math.max(0, Math.min(await this.appPush.lookupsLeft(), this.maxCandidates - state.answers.size)))

      const hits = new Map<number, AppPushHit[]>()
      let looked = 0
      for (const book of [...shared, ...extra]) {
        const wasKnown = known(book)
        const available = wasKnown
          ? state.answers.get(`${book.isbn}:${book.libraryId}`) === 'available'
          : await this.isAvailable(book.isbn, book.libraryId, state)
        // A lookup the quota refused never happened: the book keeps its place for tomorrow.
        // Saved one by one, so an interrupted run still counts against today's number.
        if (known(book)) {
          // Until its alerts are out, an available book is first in line for tomorrow: the run may stop before sending.
          // Only once in a row, so a phone or browser that always refuses cannot hold the line.
          await this.appPush.markChecked(book, !wasKnown, available && !book.retryFirst)
          if (!wasKnown) looked += 1
        }
        if (!available) continue
        for (const { userId, title } of book.readers)
          hits.set(userId, [...(hits.get(userId) ?? []), { isbn: book.isbn, title, libraryId: book.libraryId, libraryName: book.libraryName }])
      }
      await this.appPush.forgetOldChecks()

      let sentUsers = 0
      const told = new Map([...hits.values()].flat().map((hit) => [`${hit.isbn}:${hit.libraryId}`, hit]))
      for (const [userId, found] of hits) {
        // waitingBooks already left out what this reader heard about in the last 7 or 14 days.
        const result = await this.appPush.notify(userId, found, 7, true).catch((error: unknown) => this.appPush.warn(error))
        if (result === 'sent') sentUsers += 1
        if (result !== 'sent' && result !== 'nothing') for (const hit of found) told.delete(`${hit.isbn}:${hit.libraryId}`)
      }
      for (const hit of told.values()) await this.appPush.clearRetry(hit)
      this.logger.log(`wishlist digest push: waiting=${books.length}, shared=${shared.length}, looked=${looked}, sent=${sentUsers}`)
      return { waitingBooks: books.length, sharedBooks: shared.length, extraLookups: looked, sentUsers }
    } catch (error) {
      // Mail has already gone out; this part must not turn the run into a failure.
      this.appPush.warn(error)
      return null
    } finally {
      this.appPush.finish()
    }
  }

  private async collectCandidates(
    frequency: 'daily' | 'weekly',
    opts: { lookbackDays: number; onlyDow?: number },
    state: RunState,
  ) {
    if (frequency === 'weekly' && opts.onlyDow !== 1) {
      return []
    }

    const eligibleUsers = await db
      .select({
        userId: users.id,
        email: users.email,
        nickname: users.nickname,
        region: users.region,
        unsubscribeToken: notificationPreferences.unsubscribeToken,
        digestFrequency: notificationPreferences.digestFrequency,
      })
      .from(users)
      .innerJoin(notificationPreferences, eq(notificationPreferences.userId, users.id))
      .where(and(
        eq(notificationPreferences.emailOnAvailable, true),
        eq(notificationPreferences.emailStatus, 'active'),
        eq(notificationPreferences.digestFrequency, frequency),
        sql`${users.email} IS NOT NULL`,
        ...(frequency === 'weekly'
          ? [eq(notificationPreferences.weeklyDigestDayOfWeek, 1)]
          : []),
      ))

    const hits: Candidate[] = []
    const reNotifyWindowDays = frequency === 'weekly' ? 14 : 7

    for (const user of eligibleUsers) {
      if (!user.email) continue

      const library = await this.notificationsService.getDefaultLibraryForUser(user.userId, user.region)
      if (!library) continue

      const wishlistItems = await db
        .select({
          isbn: wishlists.isbn,
          title: bookCache.title,
          author: bookCache.author,
          coverUrl: bookCache.coverUrl,
        })
        .from(wishlists)
        .leftJoin(bookCache, eq(wishlists.isbn, bookCache.isbn))
        .where(eq(wishlists.userId, user.userId))

      for (const item of wishlistItems) {
        const [recentLog] = await db
          .select({ id: notificationLogs.id })
          .from(notificationLogs)
          .where(and(
            eq(notificationLogs.userId, user.userId),
            eq(notificationLogs.isbn, item.isbn),
            eq(notificationLogs.libraryId, library.libraryId),
            eq(notificationLogs.status, 'sent'),
            eq(notificationLogs.type, 'wishlist_available'),
            sql`${notificationLogs.sentAt} > now() - (${reNotifyWindowDays} || ' days')::interval`,
          ))
          .limit(1)

        if (recentLog) continue

        if (hits.length >= this.maxCandidates) {
          state.uncheckedBooks += 1
          continue
        }
        if (!(await this.isAvailable(item.isbn, library.libraryId, state))) continue

        hits.push({
          userId: user.userId,
          email: user.email,
          nickname: user.nickname,
          unsubscribeToken: user.unsubscribeToken,
          isbn: item.isbn,
          title: item.title ?? `ISBN ${item.isbn}`,
          author: item.author ?? null,
          coverUrl: item.coverUrl ?? null,
          libraryId: library.libraryId,
          libraryName: library.libraryName,
          digestFrequency: user.digestFrequency as 'daily' | 'weekly',
        })
      }
    }

    return hits
  }

  /**
   * Only a confirmed answer counts; a failure is recorded in the run state, never as "not available".
   * The quota ledger (LOW priority, regular refresh share) decides whether a call may go out.
   */
  private async isAvailable(isbn: string, libraryId: number, state: RunState) {
    const key = `${isbn}:${libraryId}`
    const known = state.answers.get(key)
    if (known === 'failed') state.failedBooks += 1
    if (known) return known === 'available'
    if (state.stopped) {
      state.uncheckedBooks += 1
      return false
    }

    let reason: string | undefined
    try {
      const status = (await this.jeongbonaru.getBookOwnershipAsCron(isbn, libraryId))?.availability?.status
      if (status && status !== 'unknown') {
        state.failuresInARow = 0
        state.answers.set(key, status === 'available' ? 'available' : 'unavailable')
        return status === 'available'
      }
      reason = 'invalid-response'
    } catch (error) {
      reason = error instanceof QuotaAccountingUnavailableError ? 'quota' : holdingFailure(error).reason
    }

    if (reason === 'quota') {
      state.stopped = 'quota'
      state.uncheckedBooks += 1
      return false
    }
    state.answers.set(key, 'failed')
    state.failedBooks += 1
    // An unusable answer is about this book; timeouts and errors are about the provider.
    state.failuresInARow = reason === 'invalid-response' ? 0 : state.failuresInARow + 1
    if (state.failuresInARow >= this.maxFailuresInARow) state.stopped = 'provider'
    // Reason only: provider errors can carry the request URL and key.
    this.logger.warn(`wishlist lookup failed: isbn=${isbn} library=${libraryId} reason=${reason}`)
    return false
  }

  private groupByUser(candidates: Candidate[]) {
    const grouped = new Map<number, Candidate[]>()
    for (const candidate of candidates) {
      const current = grouped.get(candidate.userId)
      if (current) current.push(candidate)
      else grouped.set(candidate.userId, [candidate])
    }
    return grouped
  }

  private makeUnsubscribeUrl(token: string) {
    const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? process.env.APP_URL ?? 'https://우리동네책.kr'
    return `${appUrl.replace(/\/$/, '')}/unsubscribe?token=${encodeURIComponent(token)}`
  }

  private makeDowngradeUrl(token: string) {
    const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? process.env.APP_URL ?? 'https://우리동네책.kr'
    return `${appUrl.replace(/\/$/, '')}/digest/downgrade?token=${encodeURIComponent(token)}`
  }
}
