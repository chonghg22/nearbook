import { Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { db, apiUsage, eq, sql } from '@nearbook/db'
import { admitLibraryDetail, type ProviderCacheLease } from '../jeongbonaru/provider-cache.service'
import { QuotaAccountingUnavailableError, QuotaBlockedError } from './quota.errors'
import {
  acquisitionBudgets, AcquisitionScope, holdingsReleasedBy, legacyLibraryDetailDailyLimit, Priority, quotaMode, quotaPolicy,
  REFRESH_FAMILY, scopeLimit, visitorRefreshLimit,
} from './quota-policy'
export type { AcquisitionScope, Priority, QuotaMode } from './quota-policy'

@Injectable()
export class QuotaService {
  private readonly logger = new Logger(QuotaService.name)
  private snapshot: Record<string, unknown> | null = null
  /** Wall clock for hourly holdings pacing and the night share (overridable in tests). Day bounds stay on the DB clock. */
  clock: () => Date = () => new Date()
  constructor(private readonly config: ConfigService) {
    const policy = quotaPolicy(config)
    if (policy.limitClamped)
      this.logger.warn(`Configured provider budget exceeds supported account limit; capped at ${policy.limit}`)
    try {
      const budgets = acquisitionBudgets(config)
      if (budgets.holdings < budgets.holdingsConfigured)
        this.logger.warn(`Holdings budget exceeds LOW headroom; capped at ${budgets.holdings}`)
      if (budgets.library_detail < budgets.libraryDetailConfigured)
        this.logger.warn(`Library detail budget exceeds remaining LOW headroom; capped at ${budgets.library_detail}`)
      if (budgets.search < budgets.searchConfigured)
        this.logger.warn(`Search budget exceeds remaining LOW headroom; capped at ${budgets.search}`)
    } catch { /* invalid budgets fail closed at reservation time, as before */ }
  }

  /** Durable reservation before dispatch. No HTTP or notifications under the lock. */
  async acquire(
    provider: 'jeongbonaru',
    priority: Priority,
    endpoint: string,
    scope?: AcquisitionScope,
    libraryDetailLease?: ProviderCacheLease,
    /** Triggered by a page view: before 05:00 KST it may not take the part of `refresh` kept for scheduled jobs. */
    visitor = false
  ): Promise<number> {
    const policy = quotaPolicy(this.config)
    const budget = priority === 'LOW' ? policy.lowPriorityLimit : policy.limit
    const scopes = acquisitionBudgets(this.config)
    const dedicatedDetail = scopes.libraryDetailConfigured > 0
    const detailScope = dedicatedDetail ? 'library_detail' : 'refresh'
    const reservationScope = libraryDetailLease && dedicatedDetail ? detailScope : scope
    const scopedBudget = scopeLimit(reservationScope, scopes, policy.limit, this.clock(),
      visitor || !!libraryDetailLease)
    const refreshScope = !!reservationScope && REFRESH_FAMILY.includes(reservationScope)
    const dayStart = sql`(date_trunc('day', statement_timestamp() AT TIME ZONE 'Asia/Seoul') - interval '9 hours')`
    const nowUtc = sql`(statement_timestamp() AT TIME ZONE 'UTC')`
    const lastMinute = sql`(${nowUtc} - interval '1 minute')`
    // Preserve the shared rolling-minute guard, including other refresh callers and across midnight.
    // With no dedicated budget the same refresh rows also count toward the legacy daily detail cap.
    const libraryDetailBlocked = libraryDetailLease ? sql`(
      SELECT count(*) FILTER (WHERE created_at >= ${lastMinute}) >= 3
        OR (NOT ${dedicatedDetail}
          AND count(*) FILTER (WHERE created_at >= ${dayStart}) >= ${legacyLibraryDetailDailyLimit(scopes)})
      FROM nearbook.api_usage
      WHERE provider = ${provider} AND cached_hit = false AND acquisition_scope IN ('refresh', ${detailScope})
        AND endpoint IN ('/loanItemSrch', '/loanItemSrchByLib', '/usageTrend')
        AND created_at >= LEAST(${dayStart}, ${lastMinute}) AND created_at <= ${nowUtc}
    )` : sql`false`
    try {
      return await db.transaction(
        async (tx) => {
          await tx.execute(sql`
          SELECT set_config('lock_timeout', '1500ms', true),
                 set_config('statement_timeout', '2500ms', true)
        `)
          // Separate statement after the lock: fresh READ COMMITTED snapshot.
          await tx.execute(sql`SELECT pg_advisory_xact_lock(73291012)`)
          const rows = await tx.execute(sql`
          WITH usage AS (
            SELECT count(*)::int AS called,
              count(*) FILTER (WHERE acquisition_scope = ${reservationScope ?? null})::int AS scoped_called,
              count(*) FILTER (WHERE acquisition_scope IN ('refresh', 'backfill', 'curation_new'))::int AS refresh_called,
              ${libraryDetailBlocked} AS library_detail_blocked
            FROM nearbook.api_usage
            WHERE provider = ${provider} AND cached_hit = false
              AND created_at >= ${dayStart} AND created_at < ${dayStart} + interval '1 day'
          ), eligible AS (
            SELECT 1 FROM usage WHERE called < ${budget} AND scoped_called < ${scopedBudget}
              AND (NOT ${refreshScope} OR refresh_called < ${scopes.refresh})
              AND NOT library_detail_blocked
          ), ${libraryDetailLease ? sql`admitted AS (${admitLibraryDetail(libraryDetailLease)}),` : sql``}
          reservation AS (
            INSERT INTO nearbook.api_usage (provider, endpoint, status_code, cached_hit, created_at, acquisition_scope)
            SELECT ${provider}, ${endpoint}, 0, false, ${nowUtc}, ${reservationScope ?? null}
            FROM ${libraryDetailLease ? sql`admitted` : sql`eligible`}
            RETURNING id
          )
          SELECT usage.*, reservation.id FROM usage LEFT JOIN reservation ON true
        `)
          const row = rows[0]
          const called = Number(row?.called)
          if (!row || !Number.isSafeInteger(called) || called < 0)
            throw new QuotaAccountingUnavailableError()
          if (row.id === null || row.id === undefined) {
            const scopeExhausted = Number(row.scoped_called) >= scopedBudget ||
              (refreshScope && Number(row.refresh_called) >= scopes.refresh) || row.library_detail_blocked === true
            if (libraryDetailLease && !scopeExhausted && called < budget)
              throw new QuotaAccountingUnavailableError()
            throw new QuotaBlockedError(
              called >= policy.limit ? 'QUOTA_BLOCKED_ALL' : scopeExhausted ? 'QUOTA_BLOCKED_SCOPE' : 'QUOTA_BLOCKED_LOW'
            )
          }
          const id = Number(row.id)
          if (!Number.isSafeInteger(id) || id <= 0) throw new QuotaAccountingUnavailableError()
          return id
        },
        { isolationLevel: 'read committed' }
      )
    } catch (error) {
      if (error instanceof QuotaBlockedError) throw error
      this.logger.error('quota reservation unavailable; provider dispatch blocked')
      throw new QuotaAccountingUnavailableError()
    }
  }

  /** Update the SAME row. A crash/logging failure never refunds reserved budget. */
  async complete(id: number, statusCode: number, durationMs: number): Promise<void> {
    try {
      await db
        .update(apiUsage)
        .set({ statusCode, durationMs: Math.min(2147483647, Math.max(0, durationMs)) })
        .where(eq(apiUsage.id, id))
    } catch {
      this.logger.error('quota completion persistence failed; reservation retained')
    }
  }

  async getStatus() {
    const policy = quotaPolicy(this.config)
    try {
      const rows = await db.execute(sql`
        SELECT count(*)::int AS called,
          count(*) FILTER (WHERE status_code = 200)::int AS succeeded,
          count(*) FILTER (WHERE status_code IS NULL OR status_code = 0)::int AS unresolved,
          count(*) FILTER (WHERE acquisition_scope = 'refresh')::int AS refresh_called,
          count(*) FILTER (WHERE acquisition_scope = 'backfill')::int AS backfill_called,
          count(*) FILTER (WHERE acquisition_scope = 'curation_new')::int AS new_arrivals_called,
          count(*) FILTER (WHERE acquisition_scope = 'explicit')::int AS explicit_called,
          count(*) FILTER (WHERE acquisition_scope = 'ssr')::int AS ssr_called,
          count(*) FILTER (WHERE acquisition_scope = 'holdings')::int AS holdings_called,
          count(*) FILTER (WHERE acquisition_scope = 'library_detail')::int AS library_detail_called,
          count(*) FILTER (WHERE acquisition_scope = 'search')::int AS search_called,
          count(*) FILTER (WHERE acquisition_scope = 'refresh'
            AND endpoint IN ('/loanItemSrch', '/loanItemSrchByLib', '/usageTrend'))::int AS legacy_library_detail_called,
          to_char(statement_timestamp() AT TIME ZONE 'Asia/Seoul', 'YYYY-MM-DD') AS day_key
        FROM nearbook.api_usage
        WHERE provider = 'jeongbonaru' AND cached_hit = false
          AND created_at >= (date_trunc('day', statement_timestamp() AT TIME ZONE 'Asia/Seoul') - interval '9 hours')
          AND created_at < (date_trunc('day', statement_timestamp() AT TIME ZONE 'Asia/Seoul') + interval '15 hours')
      `)
      const row = rows[0] as {
        called: unknown
        succeeded: unknown
        unresolved: unknown
        day_key: string
        refresh_called?: unknown
        backfill_called?: unknown
        new_arrivals_called?: unknown
        explicit_called?: unknown
        ssr_called?: unknown
        holdings_called?: unknown
        library_detail_called?: unknown
        search_called?: unknown
        legacy_library_detail_called?: unknown
      }
      const called = Number(row?.called),
        succeeded = Number(row?.succeeded),
        unresolved = Number(row?.unresolved)
      if (
        ![called, succeeded, unresolved].every((n) => Number.isSafeInteger(n) && n >= 0) ||
        succeeded + unresolved > called ||
        !/^\d{4}-\d{2}-\d{2}$/.test(row?.day_key ?? '')
      ) {
        throw new QuotaAccountingUnavailableError()
      }
      const limits = acquisitionBudgets(this.config)
      const regularCalled = Number(row.refresh_called ?? 0)
      const backfillCalled = Number(row.backfill_called ?? 0)
      const newArrivalsCalled = Number(row.new_arrivals_called ?? 0)
      const dedicatedDetail = limits.libraryDetailConfigured > 0
      const status = {
        provider: 'jeongbonaru',
        ...policy,
        called,
        succeeded,
        unresolved,
        failed: called - succeeded - unresolved,
        remaining: Math.max(0, policy.limit - called),
        percentage: Number(((called / policy.limit) * 100).toFixed(1)),
        mode: quotaMode(called, policy.limit),
        dayKey: row.day_key,
        resetAt: new Date(row.day_key + 'T15:00:00.000Z').toISOString(),
        observedAt: new Date().toISOString(),
        source: 'database',
        budgets: {
          refresh: { called: regularCalled + backfillCalled + newArrivalsCalled, limit: limits.refresh },
          // visitorLimitNow = ceiling for visitor-triggered calls; below limit until 05:00 KST (kept for scheduled jobs).
          regularRefresh: { called: regularCalled, limit: limits.regularRefresh,
            visitorLimitNow: visitorRefreshLimit(limits, this.clock()) },
          backfill: { called: backfillCalled, limit: limits.backfill },
          newArrivals: { called: newArrivalsCalled, limit: limits.curation_new },
          explicit: { called: Number(row.explicit_called ?? 0), limit: limits.explicit },
          ssr: { called: Number(row.ssr_called ?? 0), limit: limits.ssr },
          // limit 0 = disabled: bookExist then spends regularRefresh (legacy). releasedNow = hourly pacing ceiling.
          holdings: { called: Number(row.holdings_called ?? 0), limit: limits.holdings,
            configured: limits.holdingsConfigured, releasedNow: holdingsReleasedBy(limits.holdings, this.clock()) },
          libraryDetail: {
            called: Number((dedicatedDetail ? row.library_detail_called : row.legacy_library_detail_called) ?? 0),
            limit: dedicatedDetail ? limits.library_detail : legacyLibraryDetailDailyLimit(limits),
            configured: limits.libraryDetailConfigured,
            scope: dedicatedDetail ? 'library_detail' : 'refresh',
          },
          // limit 0 = disabled: keyword enrichment then spends regularRefresh (legacy).
          search: { called: Number(row.search_called ?? 0), limit: limits.search, configured: limits.searchConfigured },
        },
      }
      this.snapshot = status
      return status
    } catch {
      this.logger.error('quota status unavailable')
      throw new QuotaAccountingUnavailableError()
    }
  }

  /** Cheap liveness: never invent zero usage after restart/day rollover. */
  getLocalStatus() {
    const dayKey = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Seoul',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date())
    if (this.snapshot?.dayKey === dayKey)
      return {
        ...this.snapshot,
        stale: Date.now() - Date.parse(String(this.snapshot.observedAt)) > 90000,
        source: 'last-database-observation',
      }
    return {
      provider: 'jeongbonaru',
      ...quotaPolicy(this.config),
      called: null,
      remaining: null,
      mode: 'unknown',
      observedAt: null,
      source: 'not-observed',
    }
  }
}
