import { Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common'
import { db, libraries, sql, eq, and, or, gte, lte, ilike, asc } from '@nearbook/db'
import { addressInDistrict, changedRegionScope, regionOfRow } from '@nearbook/shared-types'
import { JeongbonaruService } from '../jeongbonaru/jeongbonaru.service'
import { HomeCurationsService } from '../home-curations/home-curations.service'
import { featuredNewArrivalsQuery } from './featured-new-arrivals.query'
import { regionNameQuery } from './region-name-query'
import { holdingFailure, holdingSummary, unknownHolding } from './holding-observation'
import type { HoldingObservation, HoldingsResult, NearbyHolding } from '@nearbook/shared-types'

/**
 * cacheOnly: serve crawlers from cache only, never spending provider budget.
 * preferredLibraryId: give this library one of the ten checks. It never adds an eleventh.
 */
export type HoldingLookupOptions = { cacheOnly?: boolean; preferredLibraryId?: number | undefined }
/** Nearby candidates per lookup; the web contract rejects more. */
const MAX_HOLDING_CANDIDATES = 30
const MAX_OWNERSHIP_CHECKS = 10

/** 이름이 바뀐 지역은 넉넉히 읽은 뒤 changedRegionScope의 규칙으로 고른다. */
const inRegions = (prefixes: string[]) => or(...prefixes.map((prefix) => ilike(libraries.region, `${prefix}%`)))

@Injectable()
export class LibrariesService {
  constructor(
    private readonly jeongbonaru: JeongbonaruService,
    private readonly homeCurations: HomeCurationsService,
  ) {}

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
    const regionCode = regionOfRow(nearest ?? {})?.code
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
    const regional = regionNameQuery(q)
    if (regional) {
      const rows = await this.rowsWhere(or(ilike(libraries.name, `%${q.trim()}%`),
        and(inRegions(regional.prefixes), ilike(libraries.name, `%${regional.rest}%`))))
      return { data: rows.filter((row) => regional.matches(row)).slice(0, limit) }
    }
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
    const changed = changedRegionScope(region)
    if (changed) return { data: (await this.rowsWhere(inRegions(changed.prefixes))).filter(changed.includes).slice(0, limit) }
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
    const changed = changedRegionScope(sido, sigungu)
    if (changed) return { data: (await this.rowsWhere(inRegions(changed.prefixes))).filter(changed.includes).slice(0, 200) }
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
            // 글자로 넉넉히 읽고 아래에서 낱말로 고른다. "서구"는 강서구와 달서구에도 들어 있다.
            ...sigungu.trim().split(/\s+/).map((word) => ilike(libraries.address, `%${word}%`)),
            sql`${libraries.lat} IS NOT NULL`,
            sql`${libraries.lng} IS NOT NULL`,
          ),
        )
        .orderBy(asc(libraries.name))
      return { data: data.filter((row) => addressInDistrict(row.address, sigungu)).slice(0, 200) }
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

  private rowsWhere(where: ReturnType<typeof or>) {
    return db
      .select({
        id: libraries.id,
        name: libraries.name,
        address: libraries.address,
        region: libraries.region,
        lat: libraries.lat,
        lng: libraries.lng,
      })
      .from(libraries)
      .where(where)
      .orderBy(asc(libraries.name))
  }
}
