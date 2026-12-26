import { Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common'
import { db, libraries, sql, eq, and, gte, lte, ilike, asc } from '@nearbook/db'
import { JeongbonaruService } from '../jeongbonaru/jeongbonaru.service'
import { JeongbonaruClient } from '../jeongbonaru/jeongbonaru.client'
import type { JeongbonaruDocsResponse } from '../jeongbonaru/jeongbonaru.types'
import { CacheService } from '../../common/cache.service'
import { HomeCurationsService } from '../home-curations/home-curations.service'
import { featuredNewArrivalsQuery } from './featured-new-arrivals.query'
import { holdingFailure, holdingSummary, unknownHolding } from './holding-observation'
import type { HoldingObservation, HoldingsResult, NearbyHolding } from '@nearbook/shared-types'
import { ProviderCacheService } from '../jeongbonaru/provider-cache.service'
import { aggregateRegionalPopular, latestFetchedAt, type RegionalPopularBook } from './regional-popular'

const LIBRARY_POPULAR_PAGE_SIZE = 200
/**
 * cacheOnly: serve crawlers from cache only, never spending provider budget.
 * preferredLibraryId: give this library one of the ten checks. It never adds an eleventh.
 */
export type HoldingLookupOptions = { cacheOnly?: boolean; preferredLibraryId?: number | undefined }
/** Nearby candidates per lookup; the web contract rejects more. */
const MAX_HOLDING_CANDIDATES = 30
const MAX_OWNERSHIP_CHECKS = 10
/** 지역 인기도서에 쓰는 다른 도서관 캐시의 최대 나이. 오래된 순위를 지역 인기로 보이지 않게 한다. */
const REGIONAL_CACHE_MAX_AGE_DAYS = 14
const REGIONAL_MIN_BOOKS = 3

export type RegionalPopularResult = {
  /** sigungu/sido: 같은 지역 도서관 캐시 집계, national: 전국 인기대출 큐레이션, none: 보여줄 자료 없음 */
  scope: 'sigungu' | 'sido' | 'national' | 'none'
  regionLabel: string | null
  libraryCount: number
  fetchedAt: string | null
  books: Array<RegionalPopularBook | { isbn: string; title: string; author: string | null; publisher: string | null; coverUrl: string | null; loanCount?: number }>
}

@Injectable()
export class LibrariesService {
  constructor(
    private readonly jeongbonaru: JeongbonaruService,
    private readonly jeongbonaruClient: JeongbonaruClient,
    private readonly cache: CacheService,
    private readonly homeCurations: HomeCurationsService,
    private readonly providerCache?: ProviderCacheService,
  ) {}

  /**
   * 같은 지역 인기도서. 정보나루를 새로 호출하지 않는다.
   * 1) 같은 시군구 다른 도서관의 이미 캐시된 인기 대출 목록 → 2) 같은 시도 → 3) 저장된 전국 인기대출 큐레이션.
   */
  async getRegionalPopularBooks(libraryId: number, limit = 20): Promise<RegionalPopularResult> {
    const size = Math.max(1, Math.min(limit, 30))
    const memoKey = `library:regional-popular:${libraryId}:${size}`
    const hit = this.cache.get<RegionalPopularResult>(memoKey)
    if (hit) return hit

    const lib = await this.getById(libraryId)
    const parts = String(lib.region ?? '').trim().split(/\s+/).filter((part) => /^[가-힣]{2,}$/.test(part))
    const [sido, sigungu] = parts
    const attempts: Array<{ scope: 'sigungu' | 'sido'; label: string; where: ReturnType<typeof sql>; max: number }> = []
    if (sido && sigungu) attempts.push({ scope: 'sigungu', label: `${sido} ${sigungu}`, where: sql`${libraries.region} = ${`${sido} ${sigungu}`}`, max: 120 })
    if (sido) attempts.push({ scope: 'sido', label: sido, where: sql`(${libraries.region} = ${sido} OR ${libraries.region} LIKE ${`${sido} %`})`, max: 400 })

    let result: RegionalPopularResult | null = null
    for (const attempt of attempts) {
      if (!this.providerCache) break
      const rows = await db
        .select({ id: libraries.id })
        .from(libraries)
        .where(and(attempt.where, sql`${libraries.id} <> ${libraryId}`))
        .orderBy(asc(libraries.id))
        .limit(attempt.max)
      if (!rows.length) continue
      const cached = await this.providerCache.peekMany<JeongbonaruDocsResponse>(
        '/loanItemSrch',
        rows.map((row) => ({ libCode: row.id, pageNo: 1, pageSize: LIBRARY_POPULAR_PAGE_SIZE })),
        REGIONAL_CACHE_MAX_AGE_DAYS,
      )
      const payloads = cached.map((entry) => entry.value).filter((value) => (value.response?.docs?.length ?? 0) > 0)
      const books = aggregateRegionalPopular(payloads, size)
      if (books.length >= REGIONAL_MIN_BOOKS) {
        result = { scope: attempt.scope, regionLabel: attempt.label, libraryCount: payloads.length, fetchedAt: latestFetchedAt(payloads), books }
        break
      }
    }

    if (!result) {
      const national = await this.homeCurations.getLoanItemBooks(size).catch(() => [])
      result = national.length
        ? {
            scope: 'national',
            regionLabel: null,
            libraryCount: 0,
            fetchedAt: national[0]?.fetchedAt ?? null,
            books: national.map(({ isbn, title, author, publisher, coverUrl, loanCount }) => ({ isbn, title, author, publisher, coverUrl, loanCount })),
          }
        : { scope: 'none', regionLabel: null, libraryCount: 0, fetchedAt: null, books: [] }
    }
    this.cache.set(memoKey, result, 30 * 60 * 1000)
    return result
  }

  async findNear(lat: number, lng: number, radiusKm = 5, limit = 20) {
    // PostGIS 전용 쿼리는 raw SQL 유지 (nearbook 스키마 명시)
    const result = await db.execute(sql`
      SELECT id, name, address, region, lat, lng, phone, homepage, operating_hours, type,
        ST_Distance(location, ST_MakePoint(${lng}, ${lat})::geography) AS distance_m
      FROM "nearbook"."libraries"
      WHERE ST_DWithin(location, ST_MakePoint(${lng}, ${lat})::geography, ${radiusKm * 1000})
      ORDER BY distance_m
      LIMIT ${limit}
    `)
    return (result as any[]).map((r: Record<string, unknown>) => ({
      ...r,
      distanceKm: Number((Number(r['distance_m']) / 1000).toFixed(2)),
    }))
  }

  async findNearWithBookUsingLibs(nearLibs: any[], isbn: string) {
    return (await this.getHoldingsUsingLibs(nearLibs, isbn)).libraries
  }

  async findNearWithBook(lat: number, lng: number, isbn: string, radiusKm = 5) {
    return (await this.getNearbyHoldings(lat, lng, isbn, radiusKm)).libraries
  }

  async getNearbyHoldings(lat: number, lng: number, isbn: string, radiusKm = 5,
    options: HoldingLookupOptions = {}): Promise<HoldingsResult> {
    const { preferredLibraryId, ...lookup } = options
    const nearLibs = await this.findNear(lat, lng, radiusKm, MAX_HOLDING_CANDIDATES)
    const preferred = preferredLibraryId === undefined ? undefined
      : nearLibs.find((lib) => Number((lib as { id?: unknown }).id) === preferredLibraryId)
        ?? await this.findPreferred(preferredLibraryId, lat, lng)
    return this.getHoldingsUsingLibs(nearLibs, isbn, lookup, preferred)
  }

  /** Outside the radius or the 30 nearest. An unknown id or a failed lookup leaves the nearby result unchanged. */
  private async findPreferred(id: number, lat: number, lng: number): Promise<any | undefined> {
    try {
      const rows = await db.execute(sql`
        SELECT id, name, address, region, lat, lng, phone, homepage, operating_hours, type,
          ST_Distance(location, ST_MakePoint(${lng}, ${lat})::geography) AS distance_m
        FROM "nearbook"."libraries"
        WHERE id = ${id}
        LIMIT 1
      `)
      const row = (rows as unknown as Record<string, unknown>[])[0]
      return row ? { ...row, distanceKm: Number((Number(row['distance_m']) / 1000).toFixed(2)) } : undefined
    } catch {
      return undefined
    }
  }

  private async getHoldingsUsingLibs(nearby: any[], isbn: string, options: { cacheOnly?: boolean } = {},
    preferred?: any): Promise<HoldingsResult> {
    // The preferred library is always first and always counted, within the same candidate cap.
    const nearLibs = preferred
      ? [preferred, ...nearby.filter((lib) => Number(lib.id) !== Number(preferred.id))].slice(0, MAX_HOLDING_CANDIDATES)
      : nearby
    if (!nearLibs.length) return { libraries: [], holdings: holdingSummary([], 0) }
    // The monthly holding index only prioritizes candidates; absence is not proof of nonownership.
    let prioritized = nearLibs
    const nearest = nearby[0] ?? preferred
    const regionCode = this.getRegionCode(String(nearest?.region ?? nearest?.address ?? ''))
    if (regionCode) {
      try {
        const indexed = await this.jeongbonaru.getLibrariesByBook(isbn, regionCode, 200, options)
        const ids = new Set(indexed.map((lib: { id: number }) => Number(lib.id)))
        const first = (lib: any) => lib === preferred || ids.has(Number(lib.id))
        prioritized = [...nearLibs.filter(first), ...nearLibs.filter((lib) => !first(lib))]
      } catch { /* fall back to nearby candidates, never synthesize not_held */ }
    }
    // Maximum ten bookExist calls; unknown candidates are not retried again within the same request.
    const result: NearbyHolding[] = await Promise.all(prioritized.slice(0, MAX_OWNERSHIP_CHECKS).map(async (lib) => {
      let observation: HoldingObservation
      try {
        const response = await this.jeongbonaru.getBookOwnership(isbn, String(lib.id), 'HIGH', { ...options, userRequest: true })
        observation = response?.availability ?? unknownHolding('invalid-response')
      } catch (error) {
        observation = holdingFailure(error)
      }
      return { ...lib, ...observation }
    }))
    return { libraries: result, holdings: holdingSummary(result, nearLibs.length) }
  }

  async findInBounds(bounds: {
    swLat: number
    swLng: number
    neLat: number
    neLng: number
    limit: number
  }) {
    const data = await db
      .select({
        id: libraries.id,
        name: libraries.name,
        lat: libraries.lat,
        lng: libraries.lng,
        address: libraries.address,
      })
      .from(libraries)
      .where(
        and(
          gte(libraries.lat, bounds.swLat),
          lte(libraries.lat, bounds.neLat),
          gte(libraries.lng, bounds.swLng),
          lte(libraries.lng, bounds.neLng),
        ),
      )
      .orderBy(asc(libraries.name))
      .limit(bounds.limit)

    return { data }
  }

  async checkOwnership(isbn: string, libraryId: number): Promise<boolean | null> {
    try {
      const res = await this.jeongbonaru.getBookOwnership(isbn, String(libraryId), 'HIGH', { userRequest: true })
      return res?.availability?.hasBook ?? null
    } catch {
      return null
    }
  }

  async getById(id: number) {
    const lib = await db.query.libraries.findFirst({ where: eq(libraries.id, id) })
    if (!lib) throw new NotFoundException(`Library ${id} not found`)
    return lib
  }

  async search(q: string, limit = 10) {
    const data = await db
      .select({
        id: libraries.id,
        name: libraries.name,
        address: libraries.address,
        region: libraries.region,
        lat: libraries.lat,
        lng: libraries.lng,
      })
      .from(libraries)
      .where(ilike(libraries.name, `%${q}%`))
      .orderBy(asc(libraries.name))
      .limit(limit)

    return { data }
  }

  async list(page = 1, limit = 20, region?: string) {
    if (region) {
      return this.findByRegion(region, limit)
    }
    const offset = (page - 1) * limit
    const result = await db.select().from(libraries).limit(limit).offset(offset)
    return { data: result }
  }

  async getPopular(limit = 8) {
    const data = await db
      .select()
      .from(libraries)
      .orderBy(asc(libraries.id))
      .limit(limit)
    return { data }
  }

  async getFeaturedNewArrivalLibraries(limit = 12) {
    const data = await featuredNewArrivalsQuery(db, limit)
    return { data }
  }

  async listRegions(): Promise<{ regions: string[] }> {
    const result = await db
      .selectDistinct({ region: libraries.region })
      .from(libraries)
      .where(sql`${libraries.region} IS NOT NULL`)
      .orderBy(asc(libraries.region))

    return { regions: result.map((r) => r.region) }
  }

  async findByRegion(region: string, limit = 50): Promise<{ data: any[] }> {
    const data = await db
      .select({
        id: libraries.id,
        name: libraries.name,
        address: libraries.address,
        region: libraries.region,
        lat: libraries.lat,
        lng: libraries.lng,
      })
      .from(libraries)
      .where(ilike(libraries.region, `${region}%`))
      .orderBy(asc(libraries.name))
      .limit(limit)

    return { data }
  }

  async getPopularBooks(libraryId: number, limit = 20) {
    if (limit <= 0) return []
    try {
      const res = await this.jeongbonaruClient.getLibraryDetail<JeongbonaruDocsResponse>('/loanItemSrch', {
        libCode: libraryId,
        pageNo: 1,
        pageSize: LIBRARY_POPULAR_PAGE_SIZE,
      })
      return (res.response?.docs ?? []).slice(0, Math.min(limit, LIBRARY_POPULAR_PAGE_SIZE)).map((d) => ({
        isbn: d.doc?.isbn13,
        title: d.doc?.bookname,
        author: d.doc?.authors,
        publisher: d.doc?.publisher,
        coverUrl: d.doc?.bookImageURL ?? null,
        loanCount: Number(d.doc?.loan_count ?? 0),
        cacheInfo: res.cacheInfo,
      }))
    } catch {
      throw new ServiceUnavailableException('도서관 인기 도서를 잠시 불러올 수 없습니다.')
    }
  }

  async getRecentBooks(libraryId: number, limit = 20) {
    const to = new Date().toISOString().slice(0, 10).replace(/-/g, '')
    const from = new Date(Date.now() - 30 * 86400000)
      .toISOString().slice(0, 10).replace(/-/g, '')
    try {
      const res = await this.jeongbonaruClient.get<any>('/loanItemSrch', {
        libCode: libraryId,
        from,
        to,
        pageNo: 1,
        pageSize: limit,
      }, { priority: 'LOW' })
      return res?.response?.docs?.map((d: any) => ({
        isbn: d.doc?.isbn13,
        title: d.doc?.bookname,
        author: d.doc?.authors,
        publisher: d.doc?.publisher,
        coverUrl: d.doc?.bookImageURL ?? null,
        cacheInfo: res.cacheInfo,
      })) ?? []
    } catch {
      throw new ServiceUnavailableException('도서관 최근 도서를 잠시 불러올 수 없습니다.')
    }
  }

  async getNewArrivalBooks(libraryId: number, limit = 20, searchDt?: string) {
    return this.homeCurations.getLibraryNewArrivals(libraryId, limit, searchDt)
  }

  async getUsageTrend(libraryId: number) {
    try {
      return await this.jeongbonaru.getLibraryUsageTrend(libraryId)
    } catch {
      throw new ServiceUnavailableException('도서관 대출 추이를 잠시 불러올 수 없습니다.')
    }
  }

  async findByRegionWithSigungu(sido: string, sigungu?: string): Promise<{ data: any[] }> {
    if (sigungu) {
      const data = await db
        .select({
          id: libraries.id,
          name: libraries.name,
          address: libraries.address,
          lat: libraries.lat,
          lng: libraries.lng,
        })
        .from(libraries)
        .where(
          and(
            ilike(libraries.region, `${sido}%`),
            ilike(libraries.address, `%${sigungu}%`),
            sql`${libraries.lat} IS NOT NULL`,
            sql`${libraries.lng} IS NOT NULL`,
          ),
        )
        .orderBy(asc(libraries.name))
        .limit(200)
      return { data }
    }
    const data = await db
      .select({
        id: libraries.id,
        name: libraries.name,
        address: libraries.address,
        lat: libraries.lat,
        lng: libraries.lng,
      })
      .from(libraries)
      .where(
        and(
          ilike(libraries.region, `${sido}%`),
          sql`${libraries.lat} IS NOT NULL`,
          sql`${libraries.lng} IS NOT NULL`,
        ),
      )
      .orderBy(asc(libraries.name))
      .limit(200)
    return { data }
  }

  private getRegionCode(region: string) {
    if (region.includes('서울')) return '11'
    if (region.includes('부산')) return '21'
    if (region.includes('대구')) return '22'
    if (region.includes('인천')) return '23'
    if (region.includes('광주')) return '24'
    if (region.includes('대전')) return '25'
    if (region.includes('울산')) return '26'
    if (region.includes('세종')) return '29'
    if (region.includes('경기')) return '31'
    if (region.includes('강원')) return '32'
    if (region.includes('충청북') || region.includes('충북')) return '33'
    if (region.includes('충청남') || region.includes('충남')) return '34'
    if (region.includes('전북')) return '35'
    if (region.includes('전라남') || region.includes('전남')) return '36'
    if (region.includes('경상북') || region.includes('경북')) return '37'
    if (region.includes('경상남') || region.includes('경남')) return '38'
    if (region.includes('제주')) return '39'
    return null
  }
}
