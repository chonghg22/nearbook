// No application env files. This suite can only target the same isolated localhost DB as quota tests.
jest.mock('@nearbook/db', () => {
  const { sql, eq } = jest.requireActual('drizzle-orm')
  const url = process.env.NEARBOOK_QUOTA_TEST_DATABASE_URL
  if (!url) return { db: {}, sql, eq }
  const target = new URL(url)
  if (!['127.0.0.1', 'localhost'].includes(target.hostname) || target.pathname !== '/nearbook_quota_test')
    throw new Error('Use isolated localhost nearbook_quota_test only')
  const fromDb = jest.requireActual('node:module').createRequire(require.resolve('@nearbook/db'))
  const client = fromDb('postgres')(url, { max: 20, prepare: false })
  const { pgSchema, serial, integer } = jest.requireActual('drizzle-orm/pg-core')
  const apiUsage = pgSchema('nearbook').table('api_usage', {
    id: serial('id').primaryKey(),
    statusCode: integer('status_code'),
    durationMs: integer('duration_ms'),
  })
  return { db: jest.requireActual('drizzle-orm/postgres-js').drizzle(client), sql, eq, apiUsage, __client: client }
})
import { readFileSync } from 'fs'
import { resolve } from 'path'
import { execFile } from 'child_process'
import { promisify } from 'util'
import { Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import axios, { AxiosError } from 'axios'
import { db, sql } from '@nearbook/db'
import { QuotaService as RealQuotaService } from '../quota/quota.service'
import { ProviderCacheService } from './provider-cache.service'
import { BookAcquisitionLimiter } from './book-acquisition-limiter.service'
import { JeongbonaruClient } from './jeongbonaru.client'

// Daytime: before 05:00 KST part of the regular share is closed to library detail (see quota.integration.spec.ts).
class QuotaService extends RealQuotaService {
  clock = () => new Date('2026-12-20T12:00:00+09:00')
}

const suite = process.env.NEARBOOK_QUOTA_TEST_DATABASE_URL ? describe : describe.skip
suite('shared acquisition: isolated PostgreSQL leases and reservations', () => {
  const cache = () => new ProviderCacheService()
  const quota = (refresh = 5, explicit = 3, total = 500) => new QuotaService(new ConfigService({
    JEONGBONARU_DAILY_LIMIT: String(total), JEONGBONARU_REFRESH_DAILY_LIMIT: String(refresh),
    JEONGBONARU_EXPLICIT_DAILY_LIMIT: String(explicit),
  }))
  const detail = (libCode: number, fetch: () => Promise<{ response: { results: string[] } }>, reserved = quota(20)) =>
    cache().get('/usageTrend', { libCode, type: 'D' }, async (lease) => {
      await reserved.acquire('jeongbonaru', 'LOW', '/usageTrend', 'refresh', lease)
      return fetch()
    }, { kstDays: 1 })
  const librarySettings = (detail: number | undefined) => new ConfigService({
    JEONGBONARU_API_KEY: 'fixture',
    JEONGBONARU_REFRESH_DAILY_LIMIT: 300, JEONGBONARU_NEW_ARRIVALS_DAILY_LIMIT: 100,
    JEONGBONARU_HOLDINGS_DAILY_LIMIT: 100, JEONGBONARU_LIBRARY_DETAIL_DAILY_LIMIT: detail,
  })
  const midnight = sql`(date_trunc('day', statement_timestamp() AT TIME ZONE 'Asia/Seoul') AT TIME ZONE 'Asia/Seoul')`
  beforeAll(async () => {
    await db.execute(sql`CREATE SCHEMA IF NOT EXISTS nearbook`)
    await db.execute(sql`CREATE TABLE IF NOT EXISTS nearbook.api_usage (
      id serial PRIMARY KEY, provider varchar(32), endpoint varchar(128), status_code integer,
      cached_hit boolean DEFAULT false, duration_ms integer, created_at timestamp DEFAULT (now() AT TIME ZONE 'UTC'))`)
    const migration = readFileSync(resolve(__dirname, '../../../../..', 'packages/db/src/migrations/0012_provider_acquisition.sql'), 'utf8')
    await jest.requireMock('@nearbook/db').__client.unsafe(migration)
  })
  beforeEach(async () => {
    await db.execute(sql`TRUNCATE nearbook.provider_response_cache, nearbook.book_acquisition_attempts, nearbook.api_usage RESTART IDENTITY`)
  })
  afterAll(async () => { await jest.requireMock('@nearbook/db').__client.end({ timeout: 1 }) })

  it('coalesces cold fetches across independent service instances and survives restart without another reservation', async () => {
    let calls = 0
    const provider = async () => {
      await quota().acquire('jeongbonaru', 'LOW', '/usageTrend', 'refresh')
      calls++
      await new Promise((done) => setTimeout(done, 80))
      return { response: { results: [] } }
    }
    const result = await Promise.all(Array.from({ length: 12 }, () => cache().get('/usageTrend', { libCode: 1 }, provider, 60)))
    expect(calls).toBe(1)
    expect(result.every((r) => !r.cacheInfo?.stale)).toBe(true)
    await cache().get('/usageTrend', { libCode: 1 }, provider, 60)
    expect(calls).toBe(1)
    expect((await quota().getStatus()).called).toBe(1)
  })

  it('coalesces daily misses and refreshes when the cached fetch predates KST midnight', async () => {
    const fetch = jest.fn(async () => {
      await new Promise((done) => setTimeout(done, 80))
      return { response: { results: ['fixture'] } }
    })
    const first = await Promise.all(Array.from({ length: 10 }, () => detail(1, fetch)))
    expect(first.every((entry) => !entry.cacheInfo?.stale)).toBe(true)
    expect(fetch).toHaveBeenCalledTimes(1)

    // A rolling-TTL row fetched at today's midnight remains fresh even after its old TTL expires.
    await db.execute(sql`UPDATE nearbook.provider_response_cache
      SET fetched_at = ${midnight}, expires_at = statement_timestamp() - interval '1 second'`)
    await expect(detail(1, fetch)).resolves.toMatchObject({ cacheInfo: { stale: false } })
    expect(fetch).toHaveBeenCalledTimes(1)

    // A fetch just before the boundary is stale even if a legacy TTL has not expired.
    await db.execute(sql`UPDATE nearbook.provider_response_cache
      SET fetched_at = ${midnight} - interval '1 microsecond', expires_at = statement_timestamp() + interval '1 hour'`)
    await expect(detail(1, fetch)).resolves.toMatchObject({ cacheInfo: { stale: false } })
    expect(fetch).toHaveBeenCalledTimes(2)
    expect((await quota().getStatus()).called).toBe(2)
    expect(await db.execute(sql`SELECT expires_at = ${midnight} + interval '1 day' AS at_midnight
      FROM nearbook.provider_response_cache`)).toEqual([{ at_midnight: true }])
  })

  it('keeps a 30-day detail fresh for 30 KST days and shares the rolling-minute guard with trends', async () => {
    const reserved = quota(20)
    const fetch = jest.fn(async () => ({ response: { libNm: 'fixture', docs: [] } }))
    const ranking = (libCode: number) => cache().get('/loanItemSrchByLib', { libCode }, async (lease) => {
      await reserved.acquire('jeongbonaru', 'LOW', '/loanItemSrchByLib', 'refresh', lease)
      return fetch()
    }, { kstDays: 30 })
    await ranking(1)
    expect(await db.execute(sql`SELECT expires_at = ${midnight} + interval '30 days' AS month_end
      FROM nearbook.provider_response_cache`)).toEqual([{ month_end: true }])
    await db.execute(sql`UPDATE nearbook.provider_response_cache SET fetched_at = ${midnight} - interval '29 days'`)
    await expect(ranking(1)).resolves.toMatchObject({ cacheInfo: { stale: false } })
    expect(fetch).toHaveBeenCalledTimes(1)
    await db.execute(sql`UPDATE nearbook.provider_response_cache
      SET fetched_at = ${midnight} - interval '29 days 1 microsecond'`)
    await ranking(1)
    expect(fetch).toHaveBeenCalledTimes(2)

    // Two rankings are in the last minute, so one trend is left before the shared three-per-minute guard.
    const trend = jest.fn(async () => ({ response: { results: [] } }))
    await detail(1, trend, reserved)
    await expect(detail(2, trend, reserved)).rejects.toMatchObject({ reason: 'QUOTA_BLOCKED_SCOPE' })
    await expect(ranking(2)).rejects.toMatchObject({ reason: 'QUOTA_BLOCKED_SCOPE' })
    expect((await reserved.getStatus()).budgets.libraryDetail).toMatchObject({ called: 3 })
  })

  it('waits longer each time for a ranking that keeps failing, without counting refusals that cost nothing', async () => {
    const reserved = quota(500)
    const lifetime = { kstDays: 7, noDataRetryDays: 7, failureBackoffDays: 7, leaseSeconds: 55 }
    const lease = jest.fn()
    const ranking = (run: () => Promise<{ response: object }>, admit = true) =>
      cache().get('/loanItemSrchByLib', { libCode: 1, months: 3 }, async (claim) => {
        if (!admit) throw new Error('PROVIDER_PAUSED')
        await reserved.acquire('jeongbonaru', 'LOW', '/loanItemSrchByLib', 'refresh', claim)
        lease((await db.execute(sql`SELECT round(extract(epoch FROM lease_until - statement_timestamp()))::int AS seconds
          FROM nearbook.provider_response_cache`))[0]!.seconds)
        return run()
      }, lifetime)
    const timeout = () => Promise.reject(new Error('timeout'))
    const state = async () => (await db.execute(sql`SELECT
      round(extract(epoch FROM retry_after - ${midnight}) / 86400)::int AS days, expires_at IS NULL AS untouched
      FROM nearbook.provider_response_cache`))[0]!
    /** Moves the row into the past, as if `days` had gone by. */
    const later = async (days: number) => {
      await db.execute(sql`UPDATE nearbook.provider_response_cache SET retry_after = retry_after - ${days} * interval '1 day',
        expires_at = expires_at - ${days} * interval '1 day'`)
      await db.execute(sql`TRUNCATE nearbook.api_usage`)
    }

    await expect(ranking(timeout, false)).rejects.toThrow('PROVIDER_PAUSED')
    expect((await state()).untouched).toBe(true) // the pause is not this library's failure
    await db.execute(sql`UPDATE nearbook.provider_response_cache SET retry_after = '-infinity'`)

    const waits: unknown[] = []
    for (let i = 0; i < 6; i++) {
      await expect(ranking(timeout)).rejects.toThrow('timeout')
      const { days } = await state()
      waits.push(days)
      await expect(ranking(timeout)).rejects.toMatchObject({ status: 503 }) // nothing is spent before that day
      await later(Number(days))
    }
    expect(waits).toEqual([1, 1, 2, 4, 7, 7])
    expect(lease.mock.calls.flat()).toEqual([55, 55, 55, 55, 55, 55])

    // It can still fill, and once it holds data a failed refresh is retried the next day.
    await expect(ranking(async () => ({ response: { docs: [] } }))).resolves.toMatchObject({ cacheInfo: { stale: false } })
    await db.execute(sql`UPDATE nearbook.provider_response_cache SET fetched_at = ${midnight} - interval '30 days'`)
    await expect(ranking(timeout)).resolves.toMatchObject({ cacheInfo: { stale: true } })
    expect((await state()).days).toBe(1)
  })

  it('reads a stored response with its freshness, without claiming it', async () => {
    const params = { libCode: 1, months: 3 }
    await expect(cache().peekStored('/loanItemSrchByLib', params, 7)).resolves.toBeUndefined()
    await cache().get('/loanItemSrchByLib', params, async () => ({ response: { docs: [] } }), { kstDays: 7 })
    await db.execute(sql`UPDATE nearbook.provider_response_cache SET fetched_at = ${midnight} - interval '6 days'`)
    await expect(cache().peekStored('/loanItemSrchByLib', params, 7)).resolves.toMatchObject({ cacheInfo: { stale: false } })
    await db.execute(sql`UPDATE nearbook.provider_response_cache SET fetched_at = ${midnight} - interval '6 days 1 second'`)
    await expect(cache().peekStored('/loanItemSrchByLib', params, 7)).resolves.toMatchObject({ response: { docs: [] }, cacheInfo: { stale: true } })
    await expect(cache().peekStored('/loanItemSrchByLib', { libCode: 1, months: 12 }, 7)).resolves.toBeUndefined()
    expect(await db.execute(sql`SELECT lease_token FROM nearbook.provider_response_cache`)).toEqual([{ lease_token: null }])
  })

  it('serves a stored loan pattern for seven KST days with its real fetch time and keeps the retry rule', async () => {
    const config = librarySettings(20)
    const reserved = new QuotaService(config)
    const get = jest.fn().mockResolvedValue({ data: { response: { results: [] } } })
    const create = jest.spyOn(axios, 'create').mockReturnValue({ get } as never)
    const warned = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {})
    try {
      const client = new JeongbonaruClient(config, reserved, cache())
      client.onModuleInit()
      const trend = () => client.getLibraryDetail<{ response: object }>('/usageTrend', { libCode: 1, type: 'D' })
      const age = async (offset: ReturnType<typeof sql>) => {
        const [row] = await db.execute(sql`UPDATE nearbook.provider_response_cache
          SET fetched_at = ${midnight} - ${offset} RETURNING fetched_at`)
        return new Date(row!.fetched_at as string).toISOString()
      }
      await trend()
      const sixDays = await age(sql`interval '6 days'`)
      await expect(trend()).resolves.toMatchObject({ cacheInfo: { fetchedAt: sixDays, stale: false } })
      expect(get).toHaveBeenCalledTimes(1)

      // Expired: one attempt, then the old data with its old date until the next KST day.
      const expired = await age(sql`interval '6 days 1 second'`)
      get.mockRejectedValueOnce(new AxiosError('fixture timeout', 'ECONNABORTED'))
      for (let i = 0; i < 2; i++)
        await expect(trend()).resolves.toMatchObject({ cacheInfo: { fetchedAt: expired, stale: true } })
      expect(get).toHaveBeenCalledTimes(2)
      expect(await db.execute(sql`SELECT retry_after = ${midnight} + interval '1 day' AS at_midnight
        FROM nearbook.provider_response_cache`)).toEqual([{ at_midnight: true }])

      await db.execute(sql`UPDATE nearbook.provider_response_cache SET retry_after = ${midnight}`)
      const renewed = await trend()
      expect(renewed.cacheInfo?.stale).toBe(false)
      expect(Date.parse(renewed.cacheInfo!.fetchedAt)).toBeGreaterThan(Date.parse(expired))
      expect(get).toHaveBeenCalledTimes(3)
    } finally {
      create.mockRestore()
      warned.mockRestore()
    }
  })

  it('refreshes stored patterns up to the whole dedicated detail budget', async () => {
    const reserved = new QuotaService(librarySettings(3))
    const fetch = jest.fn().mockResolvedValue({ response: { results: ['fixture'] } })
    for (const libCode of [1, 2, 3]) await detail(libCode, fetch, reserved)
    await db.execute(sql`TRUNCATE nearbook.api_usage`)
    await db.execute(sql`UPDATE nearbook.provider_response_cache SET fetched_at = ${midnight} - interval '1 second'`)
    for (const libCode of [1, 2, 3])
      await expect(detail(libCode, fetch, reserved)).resolves.toMatchObject({ cacheInfo: { stale: false } })
    expect(fetch).toHaveBeenCalledTimes(6)
  })

  it('asks a library without data again after seven KST days, but only while others are answered', async () => {
    const config = librarySettings(20)
    const reserved = new QuotaService(config)
    const get = jest.fn()
    const create = jest.spyOn(axios, 'create').mockReturnValue({ get } as never)
    const warned = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {})
    const noData = { data: { response: { error: 'fixture: no data' } } }
    const answered = (minutesAgo: number, status = 200) => db.execute(sql`INSERT INTO nearbook.api_usage
      (provider, endpoint, status_code, acquisition_scope, created_at) VALUES ('jeongbonaru', '/usageTrend', ${status},
        'library_detail', statement_timestamp() AT TIME ZONE 'UTC' - ${minutesAgo} * interval '1 minute')`)
    try {
      const client = new JeongbonaruClient(config, reserved, cache())
      client.onModuleInit()
      const trend = (libCode: number) => client.getLibraryDetail('/usageTrend', { libCode, type: 'D' })
      /** Days until the key may be asked again, counted from today's KST midnight. */
      const wait = async (libCode: number) => (await db.execute(sql`SELECT
        round(extract(epoch FROM retry_after - ${midnight}) / 86400)::int AS days FROM nearbook.provider_response_cache
        WHERE cache_key = ${cache().key('/usageTrend', { libCode, type: 'D' })}`))[0]!.days
      const fresh = () => db.execute(sql`TRUNCATE nearbook.api_usage`)

      // An error for everyone (bad key, provider limit) looks the same, so without a recent answer: tomorrow.
      await answered(11); await answered(1, 422)
      get.mockResolvedValueOnce(noData)
      await expect(trend(1)).rejects.toThrow('JEONGBONARU_APP_ERROR')
      expect(await wait(1)).toBe(1)

      await fresh(); await answered(2)
      get.mockResolvedValueOnce(noData)
      await expect(trend(2)).rejects.toThrow('JEONGBONARU_APP_ERROR')
      expect(await wait(2)).toBe(7)
      await expect(trend(2)).rejects.toMatchObject({ status: 503 })
      expect(get).toHaveBeenCalledTimes(2)

      // Timeouts and 5xx keep the next-day retry.
      get.mockRejectedValueOnce(new AxiosError('fixture timeout', 'ECONNABORTED'))
      await expect(trend(3)).rejects.toThrow('fixture timeout')
      expect(await wait(3)).toBe(1)
      await fresh(); await answered(2)
      get.mockRejectedValueOnce(Object.assign(new AxiosError('fixture 500'), { response: { status: 500 } }))
      await expect(trend(4)).rejects.toThrow('fixture 500')
      expect(await wait(4)).toBe(1)

      // A library that had data keeps showing it and is asked again tomorrow.
      get.mockResolvedValueOnce({ data: { response: { results: [] } } })
      await trend(5)
      await db.execute(sql`UPDATE nearbook.provider_response_cache SET fetched_at = ${midnight} - interval '8 days'
        WHERE payload IS NOT NULL`)
      await fresh(); await answered(2)
      get.mockResolvedValueOnce(noData)
      await expect(trend(5)).resolves.toMatchObject({ cacheInfo: { stale: true } })
      expect(await wait(5)).toBe(1)

      // Once the week is over the key is asked again and can fill.
      await db.execute(sql`UPDATE nearbook.provider_response_cache SET retry_after = ${midnight}`)
      get.mockResolvedValueOnce({ data: { response: { results: [] } } })
      await expect(trend(2)).resolves.toMatchObject({ cacheInfo: { stale: false } })
    } finally {
      create.mockRestore()
      warned.mockRestore()
    }
  })

  it('asks a library with a malformed ranking again after seven KST days and never stores the answer', async () => {
    const config = librarySettings(20)
    const reserved = new QuotaService(config)
    const complete = jest.spyOn(reserved, 'complete')
    const get = jest.fn()
    const create = jest.spyOn(axios, 'create').mockReturnValue({ get } as never)
    const warned = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {})
    const good = (libCode: number) => ({ data: { response: { request: { libCode }, libNm: 'fixture', docs: [] } } })
    const malformed = (libCode: number) => ({ data: { response: { request: { libCode }, docs: [] } } })
    try {
      const client = new JeongbonaruClient(config, reserved, cache())
      client.onModuleInit()
      const ranking = (libCode: number) => client.getLibraryDetail('/loanItemSrchByLib', { libCode })
      const row = async (libCode: number) => (await db.execute(sql`SELECT payload IS NOT NULL AS stored,
        round(extract(epoch FROM retry_after - ${midnight}) / 86400)::int AS days FROM nearbook.provider_response_cache
        WHERE cache_key = ${cache().key('/loanItemSrchByLib', { libCode })}`))[0]

      get.mockResolvedValueOnce(malformed(1))
      await expect(ranking(1)).rejects.toThrow('INVALID_PROVIDER_RESPONSE')
      expect(await row(1)).toEqual({ stored: false, days: 7 })
      await expect(ranking(1)).rejects.toMatchObject({ status: 503 })
      expect(get).toHaveBeenCalledTimes(1)

      // Server failures keep the next-day retry.
      get.mockRejectedValueOnce(Object.assign(new AxiosError('fixture 500'), { response: { status: 500 } }))
      await expect(ranking(2)).rejects.toThrow('fixture 500')
      expect(await row(2)).toEqual({ stored: false, days: 1 })
      get.mockRejectedValueOnce(new AxiosError('fixture timeout', 'ECONNABORTED'))
      await expect(ranking(3)).rejects.toThrow('fixture timeout')
      expect(await row(3)).toEqual({ stored: false, days: 1 })
      await Promise.all(complete.mock.results.map(({ value }) => value))
      expect(await db.execute(sql`SELECT status_code FROM nearbook.api_usage ORDER BY id`))
        .toEqual([490, 500, 500].map((status_code) => ({ status_code })))
      expect(await reserved.getStatus()).toMatchObject({ called: 3, failed: 3, unresolved: 0 })

      // A library that failed under the old rules is asked once when its day comes, then waits the week or fills.
      await db.execute(sql`TRUNCATE nearbook.api_usage`)
      await db.execute(sql`UPDATE nearbook.provider_response_cache SET retry_after = ${midnight},
        expires_at = ${midnight} - interval '2 days'`)
      get.mockResolvedValueOnce(malformed(2)).mockResolvedValueOnce(good(3))
      await expect(ranking(2)).rejects.toThrow('INVALID_PROVIDER_RESPONSE')
      expect(await row(2)).toEqual({ stored: false, days: 7 })
      await expect(ranking(3)).resolves.toMatchObject({ cacheInfo: { stale: false } })

      // A stored ranking stays up, with its old date, when the new answer is malformed.
      await db.execute(sql`UPDATE nearbook.provider_response_cache SET fetched_at = ${midnight} - interval '8 days'
        WHERE payload IS NOT NULL`)
      get.mockResolvedValueOnce(malformed(3))
      await expect(ranking(3)).resolves.toMatchObject({ response: { libNm: 'fixture' }, cacheInfo: { stale: true } })
      expect(await row(3)).toEqual({ stored: true, days: 7 })
    } finally {
      create.mockRestore()
      warned.mockRestore()
    }
  })

  it.each([0, 4])('counts library rankings as detail for the daily and per-minute limits (configured %i)', async (configured) => {
    const reserved = new QuotaService(librarySettings(configured))
    const daily = configured || 75
    const scope = configured ? 'library_detail' : 'refresh'
    const fetch = jest.fn(async () => ({ response: { libNm: 'fixture', docs: [] } }))
    const ranking = (libCode: number) => cache().get('/loanItemSrchByLib', { libCode }, async (lease) => {
      await reserved.acquire('jeongbonaru', 'LOW', '/loanItemSrchByLib', 'refresh', lease)
      return fetch()
    }, { kstDays: 30 })
    const trend = jest.fn(async () => ({ response: { results: [] } }))

    for (const libCode of [1, 2, 3]) await ranking(libCode)
    await expect(ranking(4)).rejects.toMatchObject({ reason: 'QUOTA_BLOCKED_SCOPE' }) // three per minute
    await expect(detail(4, trend, reserved)).rejects.toMatchObject({ reason: 'QUOTA_BLOCKED_SCOPE' })
    expect((await reserved.getStatus()).budgets.libraryDetail).toMatchObject({ called: 3, limit: daily, scope })

    // Outside the minute, rankings alone still use up the day's detail budget for trends too.
    await db.execute(sql`TRUNCATE nearbook.api_usage`)
    await db.execute(sql`INSERT INTO nearbook.api_usage(provider, endpoint, status_code, acquisition_scope, created_at)
      SELECT 'jeongbonaru', '/loanItemSrchByLib', 200, ${scope}, ${midnight} AT TIME ZONE 'UTC'
      FROM generate_series(1, ${daily - 1}::int)`)
    await ranking(5)
    await db.execute(sql`UPDATE nearbook.api_usage SET created_at = ${midnight} AT TIME ZONE 'UTC'`)
    await expect(ranking(6)).rejects.toMatchObject({ reason: 'QUOTA_BLOCKED_SCOPE' })
    await expect(detail(6, trend, reserved)).rejects.toMatchObject({ reason: 'QUOTA_BLOCKED_SCOPE' })
    expect((await reserved.getStatus()).budgets.libraryDetail).toMatchObject({ called: daily, limit: daily, scope })
    expect(trend).not.toHaveBeenCalled()
  })

  it('reads stored lists in bulk without claiming a lease, and never the old nationwide rows', async () => {
    const doc = (isbn13: string) => ({ doc: { isbn13, bookname: isbn13 } })
    const store = (endpoint: string, libCode: number, payload: object) => cache().get(endpoint, { libCode }, async () => payload, 60)
    await store('/loanItemSrch', 1, { response: { docs: [doc('national')] } })
    await store('/loanItemSrchByLib', 2, { response: { libNm: 'two', docs: ['a', 'b', 'c'].map(doc) } })
    await store('/loanItemSrchByLib', 3, { response: { docs: [{ doc: { isbn13: 1 } }, { doc: { isbn13: '' } }] } })
    await store('/loanItemSrchByLib', 4, { response: {} })
    await store('/loanItemSrchByLib', 5, { response: { docs: [doc('old')] } })
    await db.execute(sql`UPDATE nearbook.provider_response_cache SET fetched_at = now() - interval '46 days'
      WHERE cache_key = ${cache().key('/loanItemSrchByLib', { libCode: 5 })}`)
    const params = [1, 2, 3, 4, 5, 6].map((libCode) => ({ libCode }))
    expect(await cache().peekTopIsbns('/loanItemSrchByLib', params, 45, 2)).toEqual([
      { index: 1, libNm: 'two', isbns: ['a', 'b'] }, { index: 2, libNm: null, isbns: ['1'] }, { index: 3, libNm: null, isbns: [] },
    ])
    const full = await cache().peekMany<{ response: { docs: unknown[] } }>('/loanItemSrchByLib', params, 45)
    expect(full.map(({ index, value }) => [index, value.response.docs?.length, value.cacheInfo?.stale]))
      .toEqual([[1, 3, false], [2, 2, false], [3, undefined, false]])
    expect(await db.execute(sql`SELECT count(*)::int AS rows, count(lease_token)::int AS leases
      FROM nearbook.provider_response_cache`)).toEqual([{ rows: 5, leases: 0 }])
    await expect(cache().peekTopIsbns('/loanItemSrchByLib', [], 45, 2)).resolves.toEqual([])
  })

  it('keeps a failed detail attempt spent through KST midnight across cache owners', async () => {
    const fetch = jest.fn().mockRejectedValueOnce(new Error('provider offline'))
      .mockResolvedValue({ response: { results: [] } })
    await expect(detail(1, fetch)).rejects.toThrow('provider offline')
    expect(await db.execute(sql`SELECT retry_after = ${midnight} + interval '1 day' AS at_midnight,
      lease_until IS NULL AS released, payload FROM nearbook.provider_response_cache`))
      .toEqual([{ at_midnight: true, released: true, payload: null }])
    await expect(detail(1, fetch)).rejects.toMatchObject({ status: 503 })
    expect(fetch).toHaveBeenCalledTimes(1)

    await db.execute(sql`UPDATE nearbook.provider_response_cache SET retry_after = ${midnight}`)
    await expect(detail(1, fetch)).resolves.toMatchObject({ response: { results: [] } })
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('limits distinct cold details across instances before spending quota and falls back to stale data', async () => {
    const fetch = jest.fn().mockResolvedValue({ response: { results: ['fixture'] } })
    await detail(1, fetch)
    const outcomes = await Promise.allSettled(Array.from({ length: 8 }, (_, i) => detail(i + 2, fetch)))
    expect(outcomes.filter((result) => result.status === 'fulfilled')).toHaveLength(2)
    expect(fetch).toHaveBeenCalledTimes(3)
    await expect(detail(1, fetch)).resolves.toMatchObject({ cacheInfo: { stale: false } })
    const key = cache().key('/usageTrend', { libCode: 1, type: 'D' })
    await db.execute(sql`UPDATE nearbook.provider_response_cache
      SET fetched_at = ${midnight} - interval '1 second', expires_at = ${midnight} WHERE cache_key = ${key}`)
    await expect(detail(1, fetch)).resolves.toMatchObject({ cacheInfo: { stale: true }, response: { results: ['fixture'] } })
    await expect(detail(99, fetch)).rejects.toMatchObject({ reason: 'QUOTA_BLOCKED_SCOPE' })
    expect(fetch).toHaveBeenCalledTimes(3)
    expect((await quota().getStatus()).called).toBe(3)
  })

  it.each([undefined, 0])('charges regular refresh and applies its half-cap when detail is %s', async (value) => {
    const reserved = new QuotaService(new ConfigService({
      JEONGBONARU_REFRESH_DAILY_LIMIT: 4, JEONGBONARU_LIBRARY_DETAIL_DAILY_LIMIT: value,
    }))
    const fetch = jest.fn().mockResolvedValue({ response: { results: [] } })
    await reserved.acquire('jeongbonaru', 'LOW', '/loanItemSrch', 'refresh') // a non-detail caller counts in legacy mode
    await detail(1, fetch, reserved)
    await expect(detail(2, fetch, reserved)).rejects.toMatchObject({ reason: 'QUOTA_BLOCKED_SCOPE' })
    await reserved.acquire('jeongbonaru', 'LOW', '/usageAnalysisList', 'refresh')
    expect(fetch).toHaveBeenCalledTimes(1)
    expect((await reserved.getStatus()).budgets).toMatchObject({
      regularRefresh: { called: 3, limit: 4 },
      libraryDetail: { called: 2, limit: 2, configured: 0, scope: 'refresh' },
    })
  })

  it('keeps the full regular 150 and separate scopes available after exhausting detail', async () => {
    const reserved = new QuotaService(librarySettings(1))
    const fetch = jest.fn().mockResolvedValue({ response: { results: [] } })
    await db.execute(sql`INSERT INTO nearbook.api_usage(provider, endpoint, status_code, acquisition_scope)
      SELECT 'jeongbonaru', '/usageAnalysisList', 200, 'refresh' FROM generate_series(1, 149)`)
    await detail(1, fetch, reserved)
    await detail(1, fetch, reserved) // fresh cache hit costs zero
    await expect(detail(2, fetch, reserved)).rejects.toMatchObject({ reason: 'QUOTA_BLOCKED_SCOPE' })
    await reserved.acquire('jeongbonaru', 'LOW', '/loanItemSrch', 'refresh')
    await reserved.acquire('jeongbonaru', 'LOW', '/newArrivalBook', 'curation_new')
    await reserved.acquire('jeongbonaru', 'LOW', '/srchBooks', 'backfill')
    await reserved.acquire('jeongbonaru', 'HIGH', '/bookExist', 'holdings')
    expect(fetch).toHaveBeenCalledTimes(1)
    expect((await reserved.getStatus()).budgets).toMatchObject({
      refresh: { called: 152, limit: 300 }, regularRefresh: { called: 150, limit: 150 },
      newArrivals: { called: 1, limit: 100 }, backfill: { called: 1, limit: 50 }, holdings: { called: 1, limit: 100 },
      libraryDetail: { called: 1, limit: 1, configured: 1, scope: 'library_detail' },
    })
  })

  it('keeps the same day ledger through concurrent detail reservations, expansion and rollback', async () => {
    const expanded = (limit: number) => new QuotaService(new ConfigService({
      JEONGBONARU_DAILY_LIMIT: 1900, JEONGBONARU_REFRESH_DAILY_LIMIT: 450,
      JEONGBONARU_NEW_ARRIVALS_DAILY_LIMIT: 100, JEONGBONARU_HOLDINGS_DAILY_LIMIT: 100,
      JEONGBONARU_LIBRARY_DETAIL_DAILY_LIMIT: limit,
    }))
    const seed = (scope: string, count: number) => db.execute(sql`
      INSERT INTO nearbook.api_usage(provider, endpoint, status_code, acquisition_scope)
      SELECT 'jeongbonaru', '/fixture', 200, ${scope} FROM generate_series(1, ${count}::int)`)
    const fetch = jest.fn().mockResolvedValue({ response: { results: [] } })
    const legacy = new QuotaService(librarySettings(undefined))
    await seed('refresh', 149)
    await detail(1, fetch, legacy)
    expect(await legacy.getStatus()).toMatchObject({
      called: 150, limit: 500, lowPriorityLimit: 475,
      budgets: { regularRefresh: { called: 150, limit: 150 }, libraryDetail: { called: 1, limit: 75 } },
    })

    await seed('library_detail', 599)
    const canary = [expanded(600), expanded(600)]
    const outcomes = await Promise.allSettled(Array.from({ length: 6 }, (_, i) => detail(i + 2, fetch, canary[i % 2])))
    expect(outcomes.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    for (const result of outcomes)
      if (result.status === 'rejected') expect(result.reason).toMatchObject({ reason: 'QUOTA_BLOCKED_SCOPE' })
    expect(await canary[0].getStatus()).toMatchObject({
      called: 750, budgets: { regularRefresh: { called: 150 }, libraryDetail: { called: 600, limit: 600 } },
    })

    const normal = expanded(1200)
    await detail(20, fetch, normal)
    await normal.acquire('jeongbonaru', 'LOW', '/usageAnalysisList', 'refresh')
    const status = await normal.getStatus()
    expect(status).toMatchObject({
      called: 752, succeeded: 748, unresolved: 4, limit: 1900,
      budgets: { regularRefresh: { called: 151, limit: 300 }, libraryDetail: { called: 601, limit: 1200 } },
    })

    const restored = new QuotaService(librarySettings(0))
    await expect(restored.acquire('jeongbonaru', 'HIGH', '/usageAnalysisList', 'refresh'))
      .rejects.toMatchObject({ reason: 'QUOTA_BLOCKED_ALL' })
    expect(await restored.getStatus()).toMatchObject({
      called: 752, succeeded: 748, unresolved: 4, dayKey: status.dayKey, limit: 500, remaining: 0,
      budgets: {
        regularRefresh: { called: 151, limit: 150 },
        libraryDetail: { called: 1, limit: 75, scope: 'refresh' },
      },
    })
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it.each([0, 4])('keeps 422, 500 and timeout reservations spent through midnight when detail is %i', async (limit) => {
    const config = librarySettings(limit)
    const reserved = new QuotaService(config)
    const complete = jest.spyOn(reserved, 'complete')
    const get = jest.fn()
      .mockResolvedValueOnce({ data: { response: { error: 'fixture' } } })
      .mockRejectedValueOnce(Object.assign(new AxiosError('fixture 500'), { response: { status: 500 } }))
      .mockRejectedValueOnce(new AxiosError('fixture timeout', 'ECONNABORTED'))
    const create = jest.spyOn(axios, 'create').mockReturnValue({ get } as never)
    try {
      const client = new JeongbonaruClient(config, reserved, cache())
      client.onModuleInit()
      for (const libCode of [1, 2, 3]) {
        await expect(client.getLibraryDetail('/usageTrend', { libCode, type: 'D' })).rejects.toBeInstanceOf(Error)
        await expect(client.getLibraryDetail('/usageTrend', { libCode, type: 'D' })).rejects.toMatchObject({ status: 503 })
      }
      await expect(client.getLibraryDetail('/usageTrend', { libCode: 4, type: 'D' }))
        .rejects.toMatchObject({ reason: 'QUOTA_BLOCKED_SCOPE' }) // the rolling limit still applies
      await Promise.all(complete.mock.results.map(({ value }) => value))
      expect(get).toHaveBeenCalledTimes(3)
      const scope = limit ? 'library_detail' : 'refresh'
      expect(await db.execute(sql`SELECT status_code, acquisition_scope FROM nearbook.api_usage ORDER BY id`))
        .toEqual([422, 500, 500].map(status_code => ({ status_code, acquisition_scope: scope })))
      expect(await db.execute(sql`SELECT count(*)::int AS cooling_down FROM nearbook.provider_response_cache
        WHERE retry_after = ${midnight} + interval '1 day' AND payload IS NULL AND lease_until IS NULL`))
        .toEqual([{ cooling_down: 3 }])
      expect(await client.getStatus()).toMatchObject({
        called: 3, failed: 3, unresolved: 0,
        budgets: {
          regularRefresh: { called: limit ? 0 : 3, limit: 150 },
          libraryDetail: { called: 3, limit: limit || 75, configured: limit, scope },
        },
      })
    } finally {
      create.mockRestore()
    }
  })

  it('shares the cache and lease across actual independent Node processes', async () => {
    const run = () => promisify(execFile)(process.execPath, [
      '-r', require.resolve('ts-node/register/transpile-only'), resolve(__dirname, 'fixtures/cache-worker.cjs'),
    ], { env: { ...process.env, DATABASE_URL: process.env.NEARBOOK_QUOTA_TEST_DATABASE_URL,
      TS_NODE_PROJECT: resolve(__dirname, '../../..', 'tsconfig.json') }, timeout: 15000 })
    const results = await Promise.all([run(), run()])
    expect(results.map((r) => JSON.parse(r.stdout))).toEqual([{ stale: false }, { stale: false }])
    expect((await quota().getStatus()).called).toBe(1)
    await run() // a fresh process reads the persisted response
    expect((await quota().getStatus()).called).toBe(1)
  }, 20000)

  it('retains stale empty successes on quota/transport failure without persisting an error as data', async () => {
    await cache().get('/loanItemSrch', { libCode: 1 }, async () => ({ response: { docs: [] } }), 60)
    await db.execute(sql`UPDATE nearbook.provider_response_cache SET expires_at = now() - interval '1 second'`)
    const failed = jest.fn().mockRejectedValue(new Error('quota/timeout'))
    const stale = await cache().get<{ response: { docs: unknown[] } }>('/loanItemSrch', { libCode: 1 }, failed, 60)
    expect(stale.cacheInfo?.stale).toBe(true)
    expect(stale.response.docs).toEqual([])
    const next = await cache().get('/loanItemSrch', { libCode: 1 }, failed, 60)
    expect(next.cacheInfo?.stale).toBe(true)
    expect(failed).toHaveBeenCalledTimes(1) // persisted 30s cooldown, including after restart
    await expect(cache().get('/loanItemSrch', { libCode: 2 }, failed, 60)).rejects.toThrow('quota/timeout')
    const rows = await db.execute(sql`SELECT payload FROM nearbook.provider_response_cache WHERE payload IS NOT NULL`)
    expect(rows).toHaveLength(1)
  })

  it('recovers an abandoned lease and fences a late former owner', async () => {
    const key = cache().key('/usageTrend', { libCode: 3 })
    await db.execute(sql`INSERT INTO nearbook.provider_response_cache(cache_key,lease_until,lease_token)
      VALUES (${key}, now() - interval '1 second', '00000000-0000-0000-0000-000000000001')`)
    const result = await cache().get('/usageTrend', { libCode: 3 }, async () => ({ response: { results: [] } }), 60)
    expect(result.cacheInfo?.stale).toBe(false)
    const writes = await db.execute(sql`UPDATE nearbook.provider_response_cache SET payload = '{}'::jsonb
      WHERE cache_key = ${key} AND lease_token = '00000000-0000-0000-0000-000000000001' RETURNING cache_key`)
    expect(writes).toHaveLength(0)
  })

  it('serializes refresh and explicit scope caps independently under the global lock across instances', async () => {
    const results = await Promise.allSettled(Array.from({ length: 50 }, (_, i) =>
      quota().acquire('jeongbonaru', 'HIGH', '/fixture', i % 2 ? 'refresh' : 'explicit')))
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(8)
    const rows = await db.execute(sql`SELECT acquisition_scope, count(*)::int AS count FROM nearbook.api_usage GROUP BY 1 ORDER BY 1`)
    expect(rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ acquisition_scope: 'refresh', count: 5 }),
      expect.objectContaining({ acquisition_scope: 'explicit', count: 3 }),
    ]))
    expect((await quota().getStatus()).called).toBe(8)
  })

  it('keeps global HIGH and LOW protection even when a scope has capacity', async () => {
    await db.execute(sql`INSERT INTO nearbook.api_usage(provider,endpoint,status_code,cached_hit,created_at)
      SELECT 'jeongbonaru','/fixture',200,false,now() AT TIME ZONE 'UTC' FROM generate_series(1,475)`)
    await expect(quota(500, 500).acquire('jeongbonaru', 'LOW', '/fixture', 'refresh')).rejects.toThrow('API_LIMIT_EXCEEDED')
    for (let i = 0; i < 25; i++) await quota(500, 500).acquire('jeongbonaru', 'HIGH', '/fixture', 'explicit')
    await expect(quota(500, 500).acquire('jeongbonaru', 'HIGH', '/fixture', 'explicit')).rejects.toThrow('API_LIMIT_EXCEEDED')
  })

  it('enforces the configured default of 50 explicit reservations for distinct books under contention', async () => {
    const defaults = () => new QuotaService(new ConfigService())
    const attempts = await Promise.allSettled(Array.from({ length: 60 }, (_, i) =>
      defaults().acquire('jeongbonaru', 'HIGH', `/fixture-${i}`, 'explicit')))
    expect(attempts.filter((r) => r.status === 'fulfilled')).toHaveLength(50)
    const status = await defaults().getStatus()
    expect(status.budgets.explicit).toEqual({ called: 50, limit: 50 })
    expect(status.budgets.refresh).toEqual({ called: 0, limit: 300 })
    await expect(defaults().acquire('jeongbonaru', 'LOW', '/fixture', 'ssr')).rejects.toThrow('API_LIMIT_EXCEEDED')
    const enabled = () => new QuotaService(new ConfigService({ JEONGBONARU_SSR_DAILY_LIMIT: 2 }))
    const optional = await Promise.allSettled(Array.from({ length: 10 }, () =>
      enabled().acquire('jeongbonaru', 'LOW', '/fixture', 'ssr')))
    expect(optional.filter((r) => r.status === 'fulfilled')).toHaveLength(2)
    expect((await enabled().getStatus()).budgets.ssr).toEqual({ called: 2, limit: 2 })
  })

  it('reserves a backfill share after early refresh saturates, counting earlier reservations under a changed split', async () => {
    const instance = (backfill: number) => new QuotaService(new ConfigService({
      JEONGBONARU_REFRESH_DAILY_LIMIT: 6, JEONGBONARU_BACKFILL_DAILY_LIMIT: backfill,
    }))
    const racing = await Promise.allSettled(Array.from({ length: 12 }, () =>
      instance(2).acquire('jeongbonaru', 'LOW', '/usageTrend', 'refresh')))
    expect(racing.filter(({ status }) => status === 'fulfilled')).toHaveLength(4)
    const backfill = await Promise.allSettled(Array.from({ length: 8 }, () =>
      instance(2).acquire('jeongbonaru', 'LOW', '/srchBooks', 'backfill')))
    expect(backfill.filter(({ status }) => status === 'fulfilled')).toHaveLength(2)
    expect((await instance(2).getStatus()).budgets).toMatchObject({
      refresh: { called: 6, limit: 6 },
      regularRefresh: { called: 4, limit: 4 },
      backfill: { called: 2, limit: 2 },
    })
    await expect(instance(1).acquire('jeongbonaru', 'LOW', '/usageTrend', 'refresh'))
      .rejects.toMatchObject({ reason: 'QUOTA_BLOCKED_SCOPE' })
    await expect(instance(3).acquire('jeongbonaru', 'LOW', '/srchBooks', 'backfill'))
      .rejects.toMatchObject({ reason: 'QUOTA_BLOCKED_SCOPE' })
    await expect(instance(2).acquire('jeongbonaru', 'HIGH', '/srchBooks', 'explicit')).resolves.toBeGreaterThan(0)
  })

  it('uses KST boundaries and retains failures/unresolved scope usage across restart', async () => {
    await db.execute(sql`INSERT INTO nearbook.api_usage(provider,endpoint,status_code,cached_hit,created_at,acquisition_scope)
      VALUES ('jeongbonaru','/fixture',500,false,date_trunc('day', now() AT TIME ZONE 'Asia/Seoul')-interval '9 hours 1 second','explicit'),
      ('jeongbonaru','/fixture',500,false,date_trunc('day', now() AT TIME ZONE 'Asia/Seoul')-interval '9 hours','explicit'),
      ('jeongbonaru','/fixture',0,false,now() AT TIME ZONE 'UTC','explicit')`)
    await quota().acquire('jeongbonaru', 'HIGH', '/fixture', 'explicit')
    await expect(quota().acquire('jeongbonaru', 'HIGH', '/fixture', 'explicit')).rejects.toThrow('API_LIMIT_EXCEEDED')
    expect((await quota().getStatus()).called).toBe(3)
  })

  it('limits the authenticated account across instances instead of trusting IP/UA headers', async () => {
    const attempts = await Promise.allSettled(Array.from({ length: 15 }, () => new BookAcquisitionLimiter().check('fixture-account')))
    expect(attempts.filter((r) => r.status === 'fulfilled')).toHaveLength(3)
    await db.execute(sql`UPDATE nearbook.book_acquisition_attempts SET created_at = now() - interval '2 minutes'`)
    for (let i = 0; i < 7; i++) {
      await new BookAcquisitionLimiter().check('fixture-account')
      await db.execute(sql`UPDATE nearbook.book_acquisition_attempts SET created_at = now() - interval '2 minutes'`)
    }
    await expect(new BookAcquisitionLimiter().check('fixture-account')).rejects.toMatchObject({ status: 429 })
    await new BookAcquisitionLimiter().check('another-account')
  })
})
