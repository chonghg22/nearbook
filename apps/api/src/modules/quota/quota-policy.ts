import { ConfigService } from '@nestjs/config'
import { QuotaAccountingUnavailableError } from './quota.errors'

export const DEFAULT_ACCOUNT_LIMIT = 500
// Information Naru publishes 30,000/day for registered server IPs (notice 194).
export const MAX_ACCOUNT_LIMIT = 30_000
export type Priority = 'HIGH' | 'LOW'
export type QuotaMode = 'normal' | 'warn' | 'critical' | 'blocked'
export type AcquisitionScope = 'refresh' | 'backfill' | 'curation_new' | 'explicit' | 'ssr' | 'holdings' | 'library_detail' | 'search'
/** Scopes that share the refresh envelope (JEONGBONARU_REFRESH_DAILY_LIMIT). */
export const REFRESH_FAMILY: readonly AcquisitionScope[] = ['refresh', 'backfill', 'curation_new']

export type AcquisitionBudgets = {
  refresh: number
  backfill: number
  curation_new: number
  regularRefresh: number
  explicit: number
  ssr: number
  /** Effective dedicated bookExist budget (0 = disabled, legacy refresh path). */
  holdings: number
  /** Raw JEONGBONARU_HOLDINGS_DAILY_LIMIT before clamping to the LOW headroom. */
  holdingsConfigured: number
  library_detail: number
  libraryDetailConfigured: number
  /** Effective dedicated visitor keyword-search budget (0 = disabled, legacy refresh path). */
  search: number
  /** Raw JEONGBONARU_SEARCH_DAILY_LIMIT before clamping to the LOW headroom. */
  searchConfigured: number
}

export function acquisitionBudgets(config: ConfigService): AcquisitionBudgets {
  const limit = (key: string, fallback: number, max = MAX_ACCOUNT_LIMIT) => {
    const value = Number(config.get(key) ?? fallback)
    if (!Number.isSafeInteger(value) || value < 0 || value > max)
      throw new QuotaAccountingUnavailableError()
    return value
  }
  const refresh = limit('JEONGBONARU_REFRESH_DAILY_LIMIT', 300)
  const backfill = limit('JEONGBONARU_BACKFILL_DAILY_LIMIT', Math.min(50, Math.floor(refresh / 6)), refresh)
  const newArrivals = limit('JEONGBONARU_NEW_ARRIVALS_DAILY_LIMIT', 0, refresh - backfill)
  const explicit = limit('JEONGBONARU_EXPLICIT_DAILY_LIMIT', 50)
  const ssr = limit('JEONGBONARU_SSR_DAILY_LIMIT', 0)
  // Dedicated bookExist budget for user-facing holdings. 0 (default) keeps the legacy behaviour:
  // holdings share the regular refresh budget, so unsetting the env var is a safe rollback.
  // It is carved only from the headroom below the LOW ceiling: with every scope at
  // full spend the HIGH-only reserve stays intact. Over-allocation is clamped, never fatal, so a
  // bad value cannot take down refresh/explicit acquisition.
  const holdingsConfigured = limit('JEONGBONARU_HOLDINGS_DAILY_LIMIT', 0)
  const libraryDetailConfigured = limit('JEONGBONARU_LIBRARY_DETAIL_DAILY_LIMIT', 0)
  const searchConfigured = limit('JEONGBONARU_SEARCH_DAILY_LIMIT', 0)
  const policy = quotaPolicy(config)
  const baseTotal = dedicatedBudgetTotal({ refresh, explicit, ssr, holdings: 0, library_detail: 0, search: 0 })
  const lowHeadroom = policy.lowPriorityLimit - baseTotal
  // Enforce the budget sum when opting into a higher limit or a dedicated detail share.
  if (lowHeadroom < 0 && (policy.limit > DEFAULT_ACCOUNT_LIMIT || libraryDetailConfigured > 0))
    throw new QuotaAccountingUnavailableError()
  const holdings = Math.min(holdingsConfigured, Math.max(0, lowHeadroom))
  const library_detail = Math.min(libraryDetailConfigured, Math.max(0, lowHeadroom - holdings))
  // Allocated last: turning search on can never shrink holdings or library detail.
  const search = Math.min(searchConfigured, Math.max(0, lowHeadroom - holdings - library_detail))
  return {
    refresh,
    backfill,
    curation_new: newArrivals,
    regularRefresh: refresh - backfill - newArrivals,
    explicit,
    ssr,
    holdings,
    holdingsConfigured,
    library_detail,
    libraryDetailConfigured,
    search,
    searchConfigured,
  }
}

/** Sum of the refresh envelope and every dedicated budget. */
export function dedicatedBudgetTotal(
  b: Pick<AcquisitionBudgets, 'refresh' | 'explicit' | 'ssr' | 'holdings' | 'library_detail' | 'search'>
) {
  return b.refresh + b.explicit + b.ssr + b.holdings + b.library_detail + b.search
}

/** Daily cap for /loanItemSrch + /loanItemSrchByLib + /usageTrend while detail uses the regular refresh share. */
export function legacyLibraryDetailDailyLimit(b: Pick<AcquisitionBudgets, 'regularRefresh'>) {
  return Math.floor(b.regularRefresh / 2)
}

/** Scheduled jobs (curations 03:10-03:40, wishlist digest 04:00) have run by this KST hour. */
export const NIGHT_JOBS_END_HOUR = 5

/**
 * What visitor-triggered calls (book analysis, the holding index, ...) may bring the regular refresh share to.
 * Until 05:00 KST they leave 30% of it (90 of 300) to the scheduled jobs; from 05:00 whatever is left is theirs too.
 * A ratio, so a small share still leaves visitors the larger part and never goes below zero.
 */
export function visitorRefreshLimit(b: Pick<AcquisitionBudgets, 'regularRefresh'>, now: Date = new Date()): number {
  return kstHour(now) < NIGHT_JOBS_END_HOUR
    ? b.regularRefresh - Math.floor((b.regularRefresh * 3) / 10)
    : b.regularRefresh
}

function kstHour(now: Date): number {
  return Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Seoul', hour: '2-digit', hourCycle: 'h23' }).format(now))
}

/** Largest part of the holdings share that is open right at KST midnight. */
const HOLDINGS_MIDNIGHT = 100

/**
 * Up to 100 holdings calls open at KST midnight, the rest linearly through the day: by the end of hour h
 * at most first + ceil((limit - first) * (h + 1) / 24) may have been spent. Unused releases carry forward.
 * `first` is what the limit has above 100 (at most 100), so a limit of 100 or less stays purely linear and a
 * slightly larger one changes little. With 300, 175 can be gone at 08:59 KST and 125 are kept for the day.
 */
export function holdingsReleasedBy(limit: number, now: Date = new Date()): number {
  if (limit <= 0) return 0
  const first = Math.min(HOLDINGS_MIDNIGHT, Math.max(0, limit - HOLDINGS_MIDNIGHT))
  return Math.min(limit, first + Math.ceil(((limit - first) * (kstHour(now) + 1)) / 24))
}

/** Per-scope ceiling enforced at reservation time. Unscoped calls are bounded only by the account limit. */
export function scopeLimit(scope: AcquisitionScope | undefined, b: AcquisitionBudgets, accountLimit: number,
  now: Date = new Date(), visitor = false): number {
  if (!scope) return accountLimit
  if (scope === 'refresh') return visitor ? visitorRefreshLimit(b, now) : b.regularRefresh
  if (scope === 'holdings') return holdingsReleasedBy(b.holdings, now)
  return b[scope]
}

export function positiveInteger(value: unknown, fallback: number): number {
  if (value === undefined || value === null || value === '') return fallback
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed) || parsed <= 0)
    throw new Error('Invalid provider numeric configuration')
  return parsed
}

export function quotaPolicy(config: ConfigService) {
  const configuredLimit = positiveInteger(
    config.get('JEONGBONARU_DAILY_LIMIT'),
    DEFAULT_ACCOUNT_LIMIT
  )
  const limit = Math.min(configuredLimit, MAX_ACCOUNT_LIMIT)
  return {
    limit,
    accountLimit: MAX_ACCOUNT_LIMIT,
    defaultLimit: DEFAULT_ACCOUNT_LIMIT,
    configuredLimit,
    limitClamped: configuredLimit > limit,
    lowPriorityLimit: Math.ceil(limit * 0.95),
    warnAt: Math.ceil(limit * 0.8),
    timezone: 'Asia/Seoul' as const,
    accounting: 'reserved-attempts' as const,
  }
}

export function quotaMode(called: number, limit: number): QuotaMode {
  if (called >= limit) return 'blocked'
  if (called >= Math.ceil(limit * 0.95)) return 'critical'
  if (called >= Math.ceil(limit * 0.8)) return 'warn'
  return 'normal'
}
