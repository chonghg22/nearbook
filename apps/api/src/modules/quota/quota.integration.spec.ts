// Only an explicitly supplied, isolated localhost test DB is allowed. No application .env is read.
jest.mock('@nearbook/db', () => {
  const { sql, eq } = jest.requireActual('drizzle-orm')
  const url = process.env.NEARBOOK_QUOTA_TEST_DATABASE_URL
  if (!url) return { db: {}, sql, eq }
  const target = new URL(url)
  if (
    !['127.0.0.1', 'localhost'].includes(target.hostname) ||
    target.pathname !== '/nearbook_quota_test'
  ) {
    throw new Error(
      'Quota integration tests require the isolated localhost nearbook_quota_test database'
    )
  }
  const fromDb = jest.requireActual('node:module').createRequire(require.resolve('@nearbook/db'))
  const postgres = fromDb('postgres')
  const { drizzle } = jest.requireActual('drizzle-orm/postgres-js')
  const { pgSchema, serial, integer } = jest.requireActual('drizzle-orm/pg-core')
  const apiUsage = pgSchema('nearbook').table('api_usage', {
    id: serial('id').primaryKey(),
    statusCode: integer('status_code'),
    durationMs: integer('duration_ms'),
  })
  const client = postgres(url, { max: 10, prepare: false })
  return { db: drizzle(client), apiUsage, sql, eq, __testClient: client }
})

import { ConfigService } from '@nestjs/config'
import { db, sql } from '@nearbook/db'
import { QuotaService } from './quota.service'
import { QuotaBlockedError } from './quota.errors'
import { AcquisitionScope } from './quota-policy'
import { OperationsController } from '../operations/operations.controller'
import { JobStatusService } from '../operations/job-status.service'
import { SchedulerRegistry } from '@nestjs/schedule'
import axios from 'axios'
import { CacheService } from '../../common/cache/cache.service'
import { JeongbonaruClient } from '../jeongbonaru/jeongbonaru.client'
import { JeongbonaruService } from '../jeongbonaru/jeongbonaru.service'
import { HomeCurationsService } from '../home-curations/home-curations.service'
import { HomeCurationsCron } from '../home-curations/home-curations.cron'

const suite = process.env.NEARBOOK_QUOTA_TEST_DATABASE_URL ? describe : describe.skip
suite('durable quota: actual isolated PostgreSQL transactions', () => {
  const config = (limit = 500) => new ConfigService({ JEONGBONARU_DAILY_LIMIT: String(limit) })
  let quota: QuotaService
  beforeAll(async () => {
    await db.execute(sql`CREATE SCHEMA IF NOT EXISTS nearbook`)
    await db.execute(sql`CREATE TABLE IF NOT EXISTS nearbook.api_usage (
      id serial PRIMARY KEY, provider varchar(32) NOT NULL, endpoint varchar(128) NOT NULL,
      status_code integer, cached_hit boolean NOT NULL DEFAULT false, duration_ms integer, acquisition_scope varchar(16),
      created_at timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'))`)
    await db.execute(sql`ALTER TABLE nearbook.api_usage ADD COLUMN IF NOT EXISTS acquisition_scope varchar(16)`)
    await db.execute(
      sql`CREATE INDEX IF NOT EXISTS quota_test_provider_created_idx ON nearbook.api_usage(provider, created_at)`
    )
    await db.execute(
      sql`CREATE TABLE IF NOT EXISTS nearbook.home_curations (section text, period_key text, fetched_at timestamp)`
    )
    await db.execute(
      sql`CREATE TABLE IF NOT EXISTS nearbook.category_curations (period_key text, fetched_at timestamp)`
    )
    await db.execute(
      sql`CREATE TABLE IF NOT EXISTS nearbook.library_curations
        (section text, period_key text, fetched_at timestamp, library_id integer)`
    )
    await db.execute(sql`ALTER TABLE nearbook.library_curations ADD COLUMN IF NOT EXISTS library_id integer`)
    await db.execute(sql`CREATE TABLE IF NOT EXISTS nearbook.libraries (id integer PRIMARY KEY)`)
  })
  beforeEach(async () => {
    await db.execute(sql`TRUNCATE nearbook.api_usage RESTART IDENTITY`)
    quota = new QuotaService(config())
  })
  afterAll(async () => {
    await jest.requireMock('@nearbook/db').__testClient.end({ timeout: 2 })
  })

  it('makes exactly one reservation and updates that row, never adding a second error/success log', async () => {
    const id = await quota.acquire('jeongbonaru', 'HIGH', '/bookExist')
    expect(await quota.getStatus()).toMatchObject({ called: 1, unresolved: 1, succeeded: 0 })
    await quota.complete(id, 422, 8)
    expect(await quota.getStatus()).toMatchObject({
      called: 1,
      unresolved: 0,
      failed: 1,
      succeeded: 0,
    })
    await quota.complete(id, 200, 9)
    expect(await quota.getStatus()).toMatchObject({ called: 1, succeeded: 1, failed: 0 })
  })
  it('persists failed, timed out and unresolved reservations across new service instances', async () => {
    for (const code of [200, 500, 429, 0]) {
      const id = await quota.acquire('jeongbonaru', 'HIGH', '/bookExist')
      if (code) await quota.complete(id, code, 1)
    }
    const restarted = new QuotaService(config())
    expect(restarted.getLocalStatus()).toMatchObject({ called: null, mode: 'unknown' })
    expect(await restarted.getStatus()).toMatchObject({
      called: 4,
      succeeded: 1,
      failed: 2,
      unresolved: 1,
      remaining: 496,
    })
  })
  it('serializes 20 racing reservations across two service instances without overspending a five-call budget', async () => {
    const peers = [new QuotaService(config(5)), new QuotaService(config(5))]
    const results = await Promise.allSettled(
      Array.from({ length: 20 }, (_, i) =>
        peers[i % 2].acquire('jeongbonaru', 'HIGH', '/bookExist')
      )
    )
    expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(5)
    for (const result of results)
      if (result.status === 'rejected') expect(result.reason).toBeInstanceOf(QuotaBlockedError)
    expect(await peers[0].getStatus()).toMatchObject({ called: 5, remaining: 0, mode: 'blocked' })
  })
  it('reserves new arrivals after regular saturation and serializes mixed scopes under the same cap', async () => {
    const settings = {
      JEONGBONARU_REFRESH_DAILY_LIMIT: 6, JEONGBONARU_BACKFILL_DAILY_LIMIT: 2,
      JEONGBONARU_NEW_ARRIVALS_DAILY_LIMIT: 2, JEONGBONARU_EXPLICIT_DAILY_LIMIT: 1,
      JEONGBONARU_SSR_DAILY_LIMIT: 1, JEONGBONARU_DAILY_LIMIT: 8,
    }
    const peers = Array.from({ length: 2 }, () => new QuotaService(new ConfigService(settings)))
    await peers[0].acquire('jeongbonaru', 'LOW', '/bookExist', 'refresh')
    await peers[1].acquire('jeongbonaru', 'LOW', '/bookExist', 'refresh')
    await expect(peers[0].acquire('jeongbonaru', 'LOW', '/bookExist', 'refresh'))
      .rejects.toMatchObject({ reason: 'QUOTA_BLOCKED_SCOPE' })
    const scopes: AcquisitionScope[] = ['curation_new', 'backfill', 'refresh', 'ssr', 'explicit']
    const results = await Promise.allSettled(Array.from({ length: 30 }, (_, i) =>
      peers[i % 2].acquire('jeongbonaru', 'HIGH', '/fixture', scopes[i % scopes.length])))
    expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(6)
    for (const result of results)
      if (result.status === 'rejected') expect(result.reason).toBeInstanceOf(QuotaBlockedError)
    expect(await peers[1].getStatus()).toMatchObject({
      called: 8, unresolved: 8, budgets: {
        refresh: { called: 6, limit: 6 },
        regularRefresh: { called: 2, limit: 2 },
        newArrivals: { called: 2, limit: 2 },
        backfill: { called: 2, limit: 2 },
        explicit: { called: 1, limit: 1 },
        ssr: { called: 1, limit: 1 },
      },
    })
    const redistributed = new QuotaService(new ConfigService({
      ...settings, JEONGBONARU_BACKFILL_DAILY_LIMIT: 1, JEONGBONARU_NEW_ARRIVALS_DAILY_LIMIT: 3,
      JEONGBONARU_DAILY_LIMIT: 20,
    }))
    await expect(redistributed.acquire('jeongbonaru', 'LOW', '/newArrivalBook', 'curation_new'))
      .rejects.toMatchObject({ reason: 'QUOTA_BLOCKED_SCOPE' })
  })
  it('counts only current KST-day new-arrival attempts and enforces LOW and HIGH across scopes', async () => {
    const reserved = new QuotaService(new ConfigService({ JEONGBONARU_NEW_ARRIVALS_DAILY_LIMIT: 2 }))
    const dayStart = sql`(date_trunc('day', statement_timestamp() AT TIME ZONE 'Asia/Seoul') - interval '9 hours')`
    await db.execute(sql`INSERT INTO nearbook.api_usage(provider, endpoint, status_code, created_at, acquisition_scope)
      VALUES
        ('jeongbonaru', '/newArrivalBook', 200, ${dayStart} - interval '1 microsecond', 'curation_new'),
        ('jeongbonaru', '/newArrivalBook', 422, ${dayStart}, 'curation_new'),
        ('jeongbonaru', '/newArrivalBook', 200, ${dayStart} + interval '1 day', 'curation_new')`)
    await db.execute(sql`INSERT INTO nearbook.api_usage(provider, endpoint, status_code, created_at)
      SELECT 'jeongbonaru', '/fixture', 200, ${dayStart} FROM generate_series(1, 474)`)
    await expect(reserved.acquire('jeongbonaru', 'LOW', '/newArrivalBook', 'curation_new'))
      .rejects.toMatchObject({ reason: 'QUOTA_BLOCKED_LOW' })
    await reserved.acquire('jeongbonaru', 'HIGH', '/newArrivalBook', 'curation_new')
    await expect(reserved.acquire('jeongbonaru', 'HIGH', '/newArrivalBook', 'curation_new'))
      .rejects.toMatchObject({ reason: 'QUOTA_BLOCKED_SCOPE' })
    await db.execute(sql`INSERT INTO nearbook.api_usage(provider, endpoint, status_code, created_at)
      SELECT 'jeongbonaru', '/fixture', 200, ${dayStart} FROM generate_series(1, 24)`)
    await expect(reserved.acquire('jeongbonaru', 'HIGH', '/srchBooks', 'backfill'))
      .rejects.toMatchObject({ reason: 'QUOTA_BLOCKED_ALL' })
    expect(await reserved.getStatus()).toMatchObject({
      called: 500, failed: 1, unresolved: 1,
      budgets: { refresh: { called: 2 }, newArrivals: { called: 2, limit: 2 } },
    })
  })
  it('ranks registered libraries and stops a scheduled batch at 125 empty responses without replacing history', async () => {
    await db.execute(sql`TRUNCATE nearbook.libraries, nearbook.library_curations`)
    await db.execute(sql`INSERT INTO nearbook.libraries(id) SELECT n FROM generate_series(1, 150) n`)
    await db.execute(sql`INSERT INTO nearbook.library_curations(section, period_key, fetched_at, library_id) VALUES
      ('new_arrivals', '2026-10', timestamp '2026-10-01', 4),
      ('new_arrivals', '2026-11', timestamp '2026-11-01', 4),
      ('new_arrivals', '2026-12', timestamp '2026-12-01', 8),
      ('new_arrivals', '2026-12', timestamp '2026-12-02', 999),
      ('other', '2026-12', timestamp '2026-12-02', 3)`)
    const config = new ConfigService({ JEONGBONARU_NEW_ARRIVALS_DAILY_LIMIT: 150, JEONGBONARU_API_KEY: 'fixture' })
    const reserved = new QuotaService(config)
    const complete = jest.spyOn(reserved, 'complete')
    const get = jest.fn().mockResolvedValue({ data: { response: { docs: [] } } })
    const axiosCreate = jest.spyOn(axios, 'create').mockReturnValue({ get } as never)
    try {
      const client = new JeongbonaruClient(config, reserved, {} as never)
      client.onModuleInit()
      const service = new HomeCurationsService(new JeongbonaruService(client, new CacheService()))
      const jobs = new JobStatusService()
      await new HomeCurationsCron(service, jobs, config).refreshFeaturedLibraryNewArrivals()
      await Promise.all(complete.mock.results.map(({ value }) => value))
      const calls = get.mock.calls.map(([endpoint, options]) => ({ endpoint, ...options.params }))
      const ids = calls.map(({ libCode }) => libCode)
      expect(ids.slice(0, 2)).toEqual([8, 4])
      expect(ids).not.toContain(999)
      expect(new Set(ids).size).toBe(125)
      const result = jobs.getStatus()['curation:new-arrivals']
      expect(calls).toHaveLength(125)
      expect(calls.every(({ endpoint, searchDt }) =>
        endpoint === '/newArrivalBook' && searchDt === result.periodKey)).toBe(true)
      expect(result).toMatchObject({
        state: 'empty', count: 0, librariesSaved: 0, candidatesExamined: 125, candidateLimitReached: true,
      })
      expect(await db.execute(sql`SELECT count(*)::int AS count FROM nearbook.library_curations`))
        .toEqual([{ count: 5 }])
      expect(await reserved.getStatus()).toMatchObject({
        called: 125, succeeded: 125, budgets: {
          refresh: { called: 125, limit: 300 },
          regularRefresh: { called: 0, limit: 100 },
          newArrivals: { called: 125, limit: 150 },
        },
      })
    } finally {
      axiosCreate.mockRestore()
    }
  }, 15000)
  it('stops LOW at 475 but leaves exactly 25 calls for HIGH, then blocks all at 500', async () => {
    await db.execute(sql`INSERT INTO nearbook.api_usage(provider, endpoint, status_code)
      SELECT 'jeongbonaru', '/bookExist', 200 FROM generate_series(1, 474)`)
    await quota.acquire('jeongbonaru', 'LOW', '/loanItemSrch')
    await expect(quota.acquire('jeongbonaru', 'LOW', '/loanItemSrch')).rejects.toMatchObject({
      reason: 'QUOTA_BLOCKED_LOW',
    })
    await Promise.all(
      Array.from({ length: 25 }, () => quota.acquire('jeongbonaru', 'HIGH', '/bookExist'))
    )
    await expect(quota.acquire('jeongbonaru', 'HIGH', '/bookExist')).rejects.toMatchObject({
      reason: 'QUOTA_BLOCKED_ALL',
    })
    expect(await quota.getStatus()).toMatchObject({ called: 500, remaining: 0 })
  })
  it('uses exact KST midnight bounds and excludes cached hits and other providers', async () => {
    await db.execute(sql`INSERT INTO nearbook.api_usage(provider, endpoint, status_code, cached_hit, created_at) VALUES
      ('jeongbonaru', '/bookExist', 200, false, date_trunc('day', statement_timestamp() AT TIME ZONE 'Asia/Seoul') - interval '9 hours' - interval '1 millisecond'),
      ('jeongbonaru', '/bookExist', 200, false, date_trunc('day', statement_timestamp() AT TIME ZONE 'Asia/Seoul') - interval '9 hours'),
      ('jeongbonaru', '/bookExist', 200, false, date_trunc('day', statement_timestamp() AT TIME ZONE 'Asia/Seoul') + interval '15 hours'),
      ('jeongbonaru', '/bookExist', 200, true, now() AT TIME ZONE 'UTC'),
      ('other', '/bookExist', 200, false, now() AT TIME ZONE 'UTC')`)
    const status = await quota.getStatus()
    expect(status).toMatchObject({ called: 1, succeeded: 1, timezone: 'Asia/Seoul' })
    expect(new Date(status.resetAt).getTime()).toBeGreaterThan(Date.now())
    expect(status.resetAt.endsWith('T15:00:00.000Z')).toBe(true)
  })
  it('reports the code maximum separately from the configured and effective limits', async () => {
    const status = await new QuotaService(config(30_001)).getStatus()
    expect(status).toMatchObject({
      defaultLimit: 500,
      limit: 30_000,
      accountLimit: 30_000,
      configuredLimit: 30_001,
      limitClamped: true,
    })
  })
  it('serializes concurrent reservations at LOW 1805 and account 1900', async () => {
    const peers = Array.from({ length: 2 }, () => new QuotaService(new ConfigService({
      JEONGBONARU_DAILY_LIMIT: 1900, JEONGBONARU_REFRESH_DAILY_LIMIT: 450,
      JEONGBONARU_NEW_ARRIVALS_DAILY_LIMIT: 100, JEONGBONARU_HOLDINGS_DAILY_LIMIT: 100,
      JEONGBONARU_LIBRARY_DETAIL_DAILY_LIMIT: 1200,
    })))
    const seed = (count: number) => db.execute(sql`INSERT INTO nearbook.api_usage(provider, endpoint, status_code)
      SELECT 'jeongbonaru', '/fixture', 200 FROM generate_series(1, ${count}::int)`)
    await seed(1800)
    const low = await Promise.allSettled(Array.from({ length: 10 }, (_, i) =>
      peers[i % 2].acquire('jeongbonaru', 'LOW', '/usageAnalysisList', 'refresh')))
    expect(low.filter(result => result.status === 'fulfilled')).toHaveLength(5)
    for (const result of low)
      if (result.status === 'rejected') expect(result.reason).toMatchObject({ reason: 'QUOTA_BLOCKED_LOW' })
    expect(await peers[0].getStatus()).toMatchObject({ called: 1805, lowPriorityLimit: 1805, mode: 'critical' })

    await seed(94)
    const high = await Promise.allSettled(Array.from({ length: 4 }, (_, i) =>
      peers[i % 2].acquire('jeongbonaru', 'HIGH', '/srchBooks', 'explicit')))
    expect(high.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    for (const result of high)
      if (result.status === 'rejected') expect(result.reason).toMatchObject({ reason: 'QUOTA_BLOCKED_ALL' })
    expect(await peers[1].getStatus()).toMatchObject({ called: 1900, limit: 1900, remaining: 0, mode: 'blocked' })
  })
  it('returns no budget for an already over-budget legacy day without deleting old usage', async () => {
    await db.execute(sql`INSERT INTO nearbook.api_usage(provider, endpoint, status_code)
      SELECT 'jeongbonaru', '/bookExist', 200 FROM generate_series(1, 501)`)
    expect(await quota.getStatus()).toMatchObject({ called: 501, remaining: 0, mode: 'blocked' })
    await expect(quota.acquire('jeongbonaru', 'HIGH', '/bookExist')).rejects.toThrow(
      'API_LIMIT_EXCEEDED'
    )
    expect((await quota.getStatus()).called).toBe(501)
  })
  it('does not refund budget if the provider result was lost before completion', async () => {
    await quota.acquire('jeongbonaru', 'HIGH', '/bookExist')
    await quota.acquire('jeongbonaru', 'HIGH', '/bookExist')
    expect(await quota.getStatus()).toMatchObject({ called: 2, unresolved: 2, remaining: 498 })
  })
  it('executes the real operational snapshot query and distinguishes latest-period rows from runtime completion', async () => {
    await db.execute(
      sql`TRUNCATE nearbook.home_curations, nearbook.category_curations, nearbook.library_curations`
    )
    await db.execute(sql`INSERT INTO nearbook.home_curations VALUES
      ('loan_item_books', '2026-10-14', '2026-10-14 03:10:00'),
      ('loan_item_books', '2026-10-15', '2026-10-15 03:10:00'),
      ('loan_item_books', '2026-10-15', '2026-10-15 03:11:00')`)
    await db.execute(
      sql`INSERT INTO nearbook.category_curations VALUES ('2026-10', '2026-10-15 03:35:00')`
    )
    await db.execute(
      sql`INSERT INTO nearbook.library_curations(section, period_key, fetched_at)
        VALUES ('new_arrivals', '2026-10', '2026-10-15 03:40:00')`
    )
    const result = await new OperationsController(
      quota,
      new JobStatusService(),
      new SchedulerRegistry()
    ).status()
    expect(result.quota).toMatchObject({ called: 0, limit: 500 })
    expect(result.snapshots).toHaveLength(3)
    expect(result.snapshots).toContainEqual(
      expect.objectContaining({
        section: 'home:loan_item_books',
        period_key: '2026-10-15',
        count: 2,
      })
    )
    expect(result.jobs.every((job) => !job.registered && job.lastRun === null)).toBe(true)
    expect(result.evidence.snapshots).toBe('stored-rows-not-proof-of-a-complete-job')
  })
  describe('dedicated holdings (bookExist) budget', () => {
    // Production-like split: refresh 300 = backfill 50 + new arrivals 100 + regular 150.
    const production = {
      JEONGBONARU_REFRESH_DAILY_LIMIT: 300, JEONGBONARU_BACKFILL_DAILY_LIMIT: 50,
      JEONGBONARU_NEW_ARRIVALS_DAILY_LIMIT: 100, JEONGBONARU_EXPLICIT_DAILY_LIMIT: 50,
    }
    const noonKst = new Date('2026-12-20T03:30:00Z') // 12:30 KST -> 13/24 released
    const service = (holdings: number, now = noonKst) => {
      const q = new QuotaService(new ConfigService({ ...production, JEONGBONARU_HOLDINGS_DAILY_LIMIT: holdings }))
      q.clock = () => now
      return q
    }
    const dayStart = sql`(date_trunc('day', statement_timestamp() AT TIME ZONE 'Asia/Seoul') - interval '9 hours')`
    const seed = (scope: string, count: number, endpoint = '/fixture') => db.execute(sql`
      INSERT INTO nearbook.api_usage(provider, endpoint, status_code, created_at, acquisition_scope)
      SELECT 'jeongbonaru', ${endpoint}, 200, ${dayStart}, ${scope} FROM generate_series(1, ${count})`)

    it('keeps serving holdings after the regular 150 is spent, without touching regular refresh', async () => {
      const q = service(96)
      await seed('refresh', 150)
      await expect(q.acquire('jeongbonaru', 'LOW', '/loanItemSrch', 'refresh'))
        .rejects.toMatchObject({ reason: 'QUOTA_BLOCKED_SCOPE' })
      await q.acquire('jeongbonaru', 'HIGH', '/bookExist', 'holdings')
      expect(await q.getStatus()).toMatchObject({
        called: 151,
        budgets: {
          regularRefresh: { called: 150, limit: 150 }, refresh: { called: 150, limit: 300 },
          holdings: { called: 1, limit: 96, configured: 96, releasedNow: 52 },
        },
      })
    })

    it('does not consume regular refresh, backfill or new arrivals when holdings is exhausted', async () => {
      const q = service(96)
      await seed('holdings', 52, '/bookExist') // everything released by 12:59 KST
      await expect(q.acquire('jeongbonaru', 'HIGH', '/bookExist', 'holdings'))
        .rejects.toMatchObject({ reason: 'QUOTA_BLOCKED_SCOPE' })
      await q.acquire('jeongbonaru', 'LOW', '/loanItemSrch', 'refresh')
      await q.acquire('jeongbonaru', 'LOW', '/srchBooks', 'backfill')
      await q.acquire('jeongbonaru', 'LOW', '/newArrivalBook', 'curation_new')
      expect((await q.getStatus()).budgets).toMatchObject({
        regularRefresh: { called: 1 }, backfill: { called: 1 }, newArrivals: { called: 1 }, holdings: { called: 52 },
      })
    })

    it('paces holdings by KST hour so a night burst cannot drain the daytime share', async () => {
      const night = service(96, new Date('2026-12-20T15:20:00Z')) // 00:20 KST next day -> 4 released
      const results = await Promise.allSettled(Array.from({ length: 20 }, () =>
        night.acquire('jeongbonaru', 'HIGH', '/bookExist', 'holdings')))
      expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(4)
      for (const result of results)
        if (result.status === 'rejected') expect(result.reason).toMatchObject({ reason: 'QUOTA_BLOCKED_SCOPE' })
      // Same day's counter, later hour: unused release carries forward.
      const morning = service(96, new Date('2026-12-20T23:10:00Z')) // 08:10 KST -> 36 released
      for (let i = 0; i < 32; i += 1) await morning.acquire('jeongbonaru', 'HIGH', '/bookExist', 'holdings')
      await expect(morning.acquire('jeongbonaru', 'HIGH', '/bookExist', 'holdings'))
        .rejects.toMatchObject({ reason: 'QUOTA_BLOCKED_SCOPE' })
    })

    it('never lets every scope at full spend exceed LOW 475 / account 500', async () => {
      const q = service(400, new Date('2026-12-20T14:30:00Z')) // clamped to 475-350=125; 23:30 KST -> all released
      const budgets = (await q.getStatus()).budgets as Record<string, { limit: number }>
      expect(budgets.holdings).toMatchObject({ limit: 125, configured: 400, releasedNow: 125 })
      await seed('refresh', 150)
      await seed('backfill', 50)
      await seed('curation_new', 100)
      await seed('explicit', 50)
      await seed('holdings', 124, '/bookExist')
      await q.acquire('jeongbonaru', 'LOW', '/bookExist', 'holdings')
      for (const scope of ['refresh', 'backfill', 'curation_new', 'explicit', 'holdings', 'ssr'] as AcquisitionScope[])
        await expect(q.acquire('jeongbonaru', 'HIGH', '/fixture', scope)).rejects.toBeInstanceOf(QuotaBlockedError)
      expect(await q.getStatus()).toMatchObject({ called: 475, remaining: 25 })
    })

    it('with the env unset (0) holdings scope has no budget and legacy limits are unchanged', async () => {
      const q = new QuotaService(new ConfigService(production))
      await expect(q.acquire('jeongbonaru', 'HIGH', '/bookExist', 'holdings'))
        .rejects.toMatchObject({ reason: 'QUOTA_BLOCKED_SCOPE' })
      await q.acquire('jeongbonaru', 'HIGH', '/bookExist') // legacy client default scope
      await q.acquire('jeongbonaru', 'HIGH', '/bookExist', 'refresh')
      expect((await q.getStatus()).budgets).toMatchObject({
        regularRefresh: { called: 1, limit: 150 }, holdings: { called: 0, limit: 0, configured: 0, releasedNow: 0 },
      })
    })
  })

  describe('dedicated visitor search budget', () => {
    const split = {
      JEONGBONARU_REFRESH_DAILY_LIMIT: 450, JEONGBONARU_BACKFILL_DAILY_LIMIT: 50,
      JEONGBONARU_NEW_ARRIVALS_DAILY_LIMIT: 100, JEONGBONARU_EXPLICIT_DAILY_LIMIT: 50,
      JEONGBONARU_HOLDINGS_DAILY_LIMIT: 100, JEONGBONARU_LIBRARY_DETAIL_DAILY_LIMIT: 1200,
    }
    const service = (account: number, search?: number) => {
      const q = new QuotaService(new ConfigService({
        ...split, JEONGBONARU_DAILY_LIMIT: account, JEONGBONARU_SEARCH_DAILY_LIMIT: search,
      }))
      q.clock = () => new Date('2026-12-20T14:30:00Z') // 23:30 KST: the whole holdings share is released
      return q
    }
    const dayStart = sql`(date_trunc('day', statement_timestamp() AT TIME ZONE 'Asia/Seoul') - interval '9 hours')`
    const seed = (scope: string, count: number) => db.execute(sql`
      INSERT INTO nearbook.api_usage(provider, endpoint, status_code, created_at, acquisition_scope)
      SELECT 'jeongbonaru', '/fixture', 200, ${dayStart}, ${scope} FROM generate_series(1, ${count})`)
    const blocked = { reason: 'QUOTA_BLOCKED_SCOPE' }

    it('keeps serving searches after regular 300 is spent, and stops at 50 under a race', async () => {
      const q = service(1960, 50)
      await seed('refresh', 300)
      await seed('search', 45)
      const results = await Promise.allSettled(Array.from({ length: 12 }, () =>
        q.acquire('jeongbonaru', 'LOW', '/srchBooks', 'search')))
      expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(5)
      for (const result of results) if (result.status === 'rejected') expect(result.reason).toMatchObject(blocked)
      expect(await q.getStatus()).toMatchObject({
        called: 350, budgets: { regularRefresh: { called: 300, limit: 300 }, search: { called: 50, limit: 50, configured: 50 } },
      })
    })

    it('leaves every other share fully usable when search is spent, within LOW 1862', async () => {
      const q = service(1960, 50)
      await seed('search', 50)
      await seed('refresh', 299)
      await seed('backfill', 49)
      await seed('curation_new', 99)
      await seed('explicit', 49)
      await seed('holdings', 99)
      await seed('library_detail', 1199)
      const scopes = ['refresh', 'backfill', 'curation_new', 'explicit', 'holdings', 'library_detail'] as AcquisitionScope[]
      for (const scope of scopes) await q.acquire('jeongbonaru', 'LOW', '/fixture', scope)
      for (const scope of [...scopes, 'search' as const])
        await expect(q.acquire('jeongbonaru', 'LOW', '/fixture', scope)).rejects.toMatchObject(blocked)
      expect(await q.getStatus()).toMatchObject({ called: 1850, limit: 1960, lowPriorityLimit: 1862 })
    })

    it('unset: the search scope has no budget and searches keep spending the regular share', async () => {
      const q = service(1900)
      await expect(q.acquire('jeongbonaru', 'LOW', '/srchBooks', 'search')).rejects.toMatchObject(blocked)
      await q.acquire('jeongbonaru', 'LOW', '/srchBooks', 'refresh')
      expect((await q.getStatus()).budgets).toMatchObject({
        regularRefresh: { called: 1, limit: 300 }, search: { called: 0, limit: 0, configured: 0 },
        holdings: { limit: 100 }, libraryDetail: { limit: 1200 },
      })
    })
  })

  describe('regular share kept for the scheduled night jobs', () => {
    const live = {
      JEONGBONARU_DAILY_LIMIT: 1960, JEONGBONARU_REFRESH_DAILY_LIMIT: 450, JEONGBONARU_BACKFILL_DAILY_LIMIT: 50,
      JEONGBONARU_NEW_ARRIVALS_DAILY_LIMIT: 100, JEONGBONARU_EXPLICIT_DAILY_LIMIT: 50,
      JEONGBONARU_HOLDINGS_DAILY_LIMIT: 100, JEONGBONARU_LIBRARY_DETAIL_DAILY_LIMIT: 1200, JEONGBONARU_SEARCH_DAILY_LIMIT: 50,
    }
    /** Runs the calls at one KST time and returns how many were reserved. */
    const night = (settings: Record<string, unknown>) => {
      const q = new QuotaService(new ConfigService(settings))
      return {
        q,
        calls: async (time: string, count: number, endpoint: string, visitor = false) => {
          q.clock = () => new Date(`2026-12-20T${time}:00+09:00`)
          let reserved = 0
          for (let i = 0; i < count; i++) {
            try {
              await q.acquire('jeongbonaru', 'LOW', endpoint, 'refresh', undefined, visitor)
              reserved++
            } catch (error) {
              expect(error).toMatchObject({ reason: 'QUOTA_BLOCKED_SCOPE' })
              break
            }
          }
          return reserved
        },
      }
    }

    it('visitors who ask all night still leave every job its calls, the 04:00 wishlist included', async () => {
      const { q, calls } = night(live)
      expect(await calls('01:45', 400, '/usageAnalysisList', true)).toBe(210)
      expect(await calls('03:10', 1, '/loanItemSrch')).toBe(1)
      expect(await calls('03:20', 1, '/hotTrend')).toBe(1)
      expect(await calls('03:30', 1, '/monthlyKeywords')).toBe(1) // on the 1st of the month
      expect(await calls('03:35', 21, '/loanItemSrch')).toBe(21)
      expect(await calls('03:50', 1, '/libSrchByBook', true)).toBe(0)
      expect((await q.getStatus()).budgets.regularRefresh).toEqual({ called: 234, limit: 300, visitorLimitNow: 210 })
      expect(await calls('04:00', 50, '/bookExist')).toBe(50)
      expect(await calls('04:59', 1, '/usageAnalysisList', true)).toBe(0)
      // Whatever the jobs left is the visitors' from 05:00, up to the same 300 a day.
      expect(await calls('05:00', 100, '/usageAnalysisList', true)).toBe(16)
      expect(await q.getStatus()).toMatchObject({
        called: 300, lowPriorityLimit: 1862, budgets: { regularRefresh: { called: 300, limit: 300, visitorLimitNow: 300 } },
      })
    })

    it('keeps the line under a race between visitors and a job', async () => {
      const { q } = night(live)
      q.clock = () => new Date('2026-12-20T04:00:00+09:00')
      await db.execute(sql`INSERT INTO nearbook.api_usage(provider, endpoint, status_code, acquisition_scope)
        SELECT 'jeongbonaru', '/usageAnalysisList', 200, 'refresh' FROM generate_series(1, 205)`)
      const visitors = Array.from({ length: 12 }, () =>
        q.acquire('jeongbonaru', 'HIGH', '/libSrchByBook', 'refresh', undefined, true))
      const job = Array.from({ length: 12 }, () => q.acquire('jeongbonaru', 'LOW', '/bookExist', 'refresh'))
      const [asked, ran] = await Promise.all([Promise.allSettled(visitors), Promise.allSettled(job)])
      expect(ran.every(({ status }) => status === 'fulfilled')).toBe(true)
      expect(asked.filter(({ status }) => status === 'fulfilled').length).toBeLessThanOrEqual(5)
    })

    it('a tiny share still serves visitors at night', async () => {
      const { calls } = night({ JEONGBONARU_REFRESH_DAILY_LIMIT: 3, JEONGBONARU_BACKFILL_DAILY_LIMIT: 0 })
      expect(await calls('02:00', 5, '/usageAnalysisList', true)).toBe(3)
    })
  })
})
