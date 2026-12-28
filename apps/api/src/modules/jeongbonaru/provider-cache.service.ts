import { Injectable, ServiceUnavailableException } from '@nestjs/common'
import { createHash, randomUUID } from 'crypto'
import { db, sql } from '@nearbook/db'

export type CacheInfo = { fetchedAt: string; stale: boolean }
export type CachedResponse<T> = T & { cacheInfo?: CacheInfo }
export type ProviderCacheLease = { key: string; token: string }
type Row = { payload: unknown; fetched_at: Date | null; fresh: boolean; pending?: boolean }
/**
 * Seconds, or a number of KST calendar days counted from the day it was fetched (1 = until midnight).
 * `noDataRetryDays`: how long a key that never held data waits after the provider answers "no data" for it.
 */
type CacheLifetime = number | { kstDays: number; noDataRetryDays?: number }
/** The provider answered with an application error. Its text is not kept, so the cause stays unknown. */
export const PROVIDER_APP_ERROR = 'JEONGBONARU_APP_ERROR'

const kstDayStart = () => sql`date_trunc('day', statement_timestamp() AT TIME ZONE 'Asia/Seoul')`
const kstMidnightAfter = (days: number) => sql`((${kstDayStart()} + ${days} * interval '1 day') AT TIME ZONE 'Asia/Seoul')`
const nextKstMidnight = () => kstMidnightAfter(1)

// Runs in the same statement as the quota reservation, using the same KST day.
export function admitLibraryDetail(lease: ProviderCacheLease) {
  return sql`UPDATE nearbook.provider_response_cache AS cache
    SET retry_after = ${nextKstMidnight()}, lease_until = statement_timestamp() + interval '40 seconds'
    FROM eligible
    WHERE cache.cache_key = ${lease.key} AND cache.lease_token = ${lease.token}
      AND cache.lease_until > statement_timestamp() AND cache.retry_after <= statement_timestamp()
    RETURNING cache.cache_key`
}

/** Shared response cache and bounded lease, separate from the client's process single-flight. */
@Injectable()
export class ProviderCacheService {
  key(endpoint: string, params: Record<string, unknown>) {
    return createHash('sha256').update(JSON.stringify([endpoint,
      Object.keys(params).sort().map((key) => [key, params[key]])])).digest('hex')
  }

  private async read(key: string, fresh = sql`expires_at > statement_timestamp()`): Promise<Row | undefined> {
    const rows = await db.execute(sql`SELECT payload, fetched_at, ${fresh} AS fresh,
        lease_until > statement_timestamp() AS pending
      FROM nearbook.provider_response_cache WHERE cache_key = ${key}`)
    return rows[0] as Row | undefined
  }

  async peek<T>(endpoint: string, params: Record<string, unknown>): Promise<CachedResponse<T> | undefined> {
    const row = await this.read(this.key(endpoint, params))
    return row?.payload != null && row.fresh ? this.value<T>(row) : undefined
  }

  /**
   * Cache-only bulk read: stored successful payloads (fresh or stale, newer than maxAgeDays) for the
   * given param sets. Never claims a lease or calls the provider.
   */
  async peekMany<T>(
    endpoint: string,
    paramSets: Array<Record<string, unknown>>,
    maxAgeDays: number
  ): Promise<Array<{ index: number; value: CachedResponse<T> }>> {
    const rows = await this.peekRows<Row>(endpoint, paramSets, maxAgeDays, sql`payload`)
    return rows.map(({ index, row }) => ({ index, value: this.value<T>(row) }))
  }

  /** Like peekMany, but only the library name and the first `top` ISBNs, so many lists stay cheap to compare. */
  async peekTopIsbns(
    endpoint: string,
    paramSets: Array<Record<string, unknown>>,
    maxAgeDays: number,
    top: number
  ): Promise<Array<{ index: number; libNm: string | null; isbns: string[] }>> {
    const rows = await this.peekRows<{ payload: { libNm: string | null; isbns: Array<string | null> } }>(
      endpoint, paramSets, maxAgeDays, sql`jsonb_build_object('libNm', payload #>> '{response,libNm}', 'isbns', (
      SELECT COALESCE(jsonb_agg(doc #>> '{doc,isbn13}' ORDER BY position), '[]'::jsonb)
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(payload #> '{response,docs}') = 'array'
        THEN payload #> '{response,docs}' ELSE '[]'::jsonb END) WITH ORDINALITY AS list(doc, position)
      WHERE position <= ${top})) AS payload`)
    return rows.map(({ index, row }) => ({
      index, libNm: row.payload.libNm, isbns: row.payload.isbns.filter((isbn): isbn is string => !!isbn),
    }))
  }

  private async peekRows<R>(
    endpoint: string,
    paramSets: Array<Record<string, unknown>>,
    maxAgeDays: number,
    payload: ReturnType<typeof sql>
  ): Promise<Array<{ index: number; row: R }>> {
    if (!paramSets.length) return []
    const indexes = new Map(paramSets.map((params, index) => [this.key(endpoint, params), index]))
    const rows = (await db.execute(sql`SELECT cache_key, ${payload}, fetched_at, true AS fresh
      FROM nearbook.provider_response_cache
      WHERE cache_key = ANY(string_to_array(${[...indexes.keys()].join(',')}, ','))
        AND payload IS NOT NULL AND fetched_at IS NOT NULL
        AND fetched_at > statement_timestamp() - ${maxAgeDays} * interval '1 day'`)) as unknown as Array<
      R & { cache_key: string }
    >
    return rows.map((row) => ({ index: indexes.get(row.cache_key)!, row })).sort((a, b) => a.index - b.index)
  }

  private value<T>(row: Row): CachedResponse<T> {
    return { ...(row.payload as T), cacheInfo: {
      fetchedAt: new Date(row.fetched_at!).toISOString(), stale: !row.fresh,
    } }
  }

  async get<T>(
    endpoint: string,
    params: Record<string, unknown>,
    fetch: (lease: ProviderCacheLease) => Promise<T>,
    lifetime: CacheLifetime
  ): Promise<CachedResponse<T>> {
    const daily = typeof lifetime === 'object'
    const fresh = daily
      ? sql`provider_response_cache.fetched_at >=
          ((${kstDayStart()} - ${lifetime.kstDays - 1} * interval '1 day') AT TIME ZONE 'Asia/Seoul')`
      : sql`provider_response_cache.expires_at > statement_timestamp()`
    const expiry = daily
      ? kstMidnightAfter(lifetime.kstDays)
      : sql`now() + ${lifetime} * interval '1 second'`
    const key = this.key(endpoint, params)
    let row = await this.read(key, fresh)
    if (row?.payload != null && row.fresh) return this.value<T>(row)
    const token = randomUUID()
    const claimed = await db.execute(sql`INSERT INTO nearbook.provider_response_cache
      (cache_key, lease_token, lease_until) VALUES (${key}, ${token}, now() + interval '40 seconds')
      ON CONFLICT (cache_key) DO UPDATE SET lease_token = EXCLUDED.lease_token, lease_until = EXCLUDED.lease_until
        ${daily ? sql`, retry_after = '-infinity'` : sql``}
      WHERE (provider_response_cache.lease_until IS NULL OR provider_response_cache.lease_until <= now())
        AND provider_response_cache.retry_after <= now()
        AND (provider_response_cache.payload IS NULL OR NOT (${fresh}))
      RETURNING cache_key`)
    if (!claimed.length) {
      // A stale success is immediately usable while another process updates it.
      if (row?.payload != null) return this.value<T>(row)
      for (let i = 0; i <= 10; i++) {
        row = await this.read(key, fresh)
        if (row?.payload != null) return this.value<T>(row)
        if (i === 10 || (daily && !row?.pending)) break
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
      throw new ServiceUnavailableException('도서 정보를 준비하고 있습니다. 잠시 후 다시 시도해 주세요.')
    }
    try {
      const payload = await fetch({ key, token })
      const encoded = JSON.stringify(payload)
      if (Buffer.byteLength(encoded) > 2_000_000) throw new Error('PROVIDER_RESPONSE_TOO_LARGE')
      const written = await db.execute(sql`UPDATE nearbook.provider_response_cache
        SET payload = ${encoded}::jsonb, fetched_at = now(),
          expires_at = ${expiry},
          retry_after = '-infinity', lease_token = NULL, lease_until = NULL
        WHERE cache_key = ${key} AND lease_token = ${token} RETURNING payload, fetched_at, true AS fresh`)
      if (!written.length) throw new Error('CACHE_LEASE_LOST')
      return this.value<T>(written[0] as Row)
    } catch (error) {
      // Do not replace successful content or turn transport/quota errors into an empty result.
      const cooldown = sql`statement_timestamp() + interval '30 seconds'`
      // Asking again tomorrow is pointless for a library without data. The same error could also mean a bad key
      // or a provider limit, which hits every library, so wait longer only while others are being answered.
      const noData = daily && !!lifetime.noDataRetryDays && row?.payload == null &&
        error instanceof Error && error.message === PROVIDER_APP_ERROR
      const attempted = noData ? sql`CASE WHEN EXISTS (SELECT 1 FROM nearbook.api_usage
          WHERE provider = 'jeongbonaru' AND acquisition_scope IN ('refresh', 'library_detail')
            AND endpoint = ${endpoint} AND status_code = 200
            AND created_at > (statement_timestamp() AT TIME ZONE 'UTC') - interval '10 minutes')
        THEN ${kstMidnightAfter(lifetime.noDataRetryDays!)} ELSE retry_after END` : sql`retry_after`
      const retryAfter = daily
        ? sql`CASE WHEN retry_after = '-infinity' THEN LEAST(${cooldown}, ${nextKstMidnight()}) ELSE ${attempted} END`
        : cooldown
      await db.execute(sql`UPDATE nearbook.provider_response_cache
        SET retry_after = ${retryAfter}, lease_token = NULL, lease_until = NULL
        WHERE cache_key = ${key} AND lease_token = ${token}`).catch(() => {})
      if (row?.payload != null) return this.value<T>(row)
      throw error
    }
  }
}
