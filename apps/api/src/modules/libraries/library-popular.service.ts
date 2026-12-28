import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { db, libraries } from '@nearbook/db'
import { regionSpellings } from '@nearbook/shared-types'
import { CacheService } from '../../common/cache.service'
import { HomeCurationsService } from '../home-curations/home-curations.service'
import { JeongbonaruClient } from '../jeongbonaru/jeongbonaru.client'
import type { JeongbonaruDocsResponse } from '../jeongbonaru/jeongbonaru.types'
import { ProviderCacheService, type CacheInfo } from '../jeongbonaru/provider-cache.service'
import { NotifyService } from '../notify/notify.service'
import {
  COMPARED_BOOKS, comparedIsbns, isSameList, judgeList, kstMonthsAgo, libraryPopularBooks, mergeRankings, MIN_BOOKS,
  rankingPeriod, type LibraryPopularBook, type ListVerdict, type RankingPeriod,
} from './library-popular'

const ENDPOINT = '/loanItemSrchByLib'
const PAGE_SIZE = 50
/** Loans of the last this many months are ranked. The page takes the period from the answer, not from here. */
const RANKING_MONTHS = 3
/** Stored lists older than this neither vouch for other libraries nor feed a regional ranking. */
const MAX_AGE_DAYS = 45
const SNAPSHOT_TTL_MS = 10 * 60 * 1000
const STATUS_TTL_MS = 60 * 1000
const REGIONAL_TTL_MS = 30 * 60 * 1000
const REGIONAL_MIN_LIBRARIES = 3
const REGIONAL_MIN_SHARE = 0.5
const REGIONAL_MAX_LIBRARIES = 120
const ALERT_COOLDOWN_MS = 24 * 60 * 60 * 1000

/**
 * Stored under the number of months, not the start date: the date moves every day and would drop the stored
 * list with it, while lists of another period must never be mixed in.
 */
const cacheParams = (libCode: number) => ({ libCode, months: RANKING_MONTHS, pageNo: 1, pageSize: PAGE_SIZE })
const providerParams = (libCode: number) =>
  ({ libCode, startDt: kstMonthsAgo(RANKING_MONTHS, new Date()), pageNo: 1, pageSize: PAGE_SIZE })

/** `basis` lets the web tell this apart from older API versions that answered with the national list. */
export type LibraryPopularResult = {
  basis: 'library'
  books: LibraryPopularBook[]
  period?: RankingPeriod | null
  cacheInfo?: CacheInfo
}
export type RegionalPopularResult = {
  basis: 'library'
  scope: 'sigungu' | 'none'
  regionLabel: string | null
  libraryCount: number
  fetchedAt: string | null
  books: LibraryPopularBook[]
}
type Payload = JeongbonaruDocsResponse & { cacheInfo?: CacheInfo }
/** misnamed: the list carries the exact name of another library we know. */
type Verdict = ListVerdict | 'misnamed'
type Snapshot = {
  libraries: Map<number, { name: string; region: string }>
  names: ReadonlySet<string>
  lists: Map<number, ReadonlySet<string>>
  misnamed: Set<number>
  national: ReadonlySet<string>
}

/** One library's own loan ranking, shown only when it is demonstrably not a list every library gets. */
@Injectable()
export class LibraryPopularService {
  private readonly logger = new Logger(LibraryPopularService.name)
  private snapshot?: { at: number; value: Promise<Snapshot> }

  constructor(
    private readonly client: JeongbonaruClient,
    private readonly shared: ProviderCacheService,
    private readonly curations: HomeCurationsService,
    private readonly cache: CacheService,
    private readonly notify: NotifyService,
    private readonly config: ConfigService,
  ) {}

  /** Off unless set to exactly "true": no provider call and no DB read happens while off. */
  get enabled() {
    return this.config.get<string>('JEONGBONARU_LIBRARY_POPULAR_ENABLED')?.trim() === 'true'
  }

  /**
   * Answers from storage only. A missing or old list is fetched behind the page, because the provider can take
   * half a minute; the ranking then appears on a later visit, and an old one stays up meanwhile.
   */
  async getPopular(libraryId: number, limit = 20): Promise<LibraryPopularResult> {
    if (!this.enabled || limit <= 0) return { basis: 'library', books: [] }
    let payload: Payload | undefined
    let snapshot: Snapshot
    try {
      snapshot = await this.getSnapshot()
      // Made-up ids must not spend the provider budget.
      if (!snapshot.libraries.has(libraryId)) return { basis: 'library', books: [] }
      payload = await this.client.peekLibraryDetail<JeongbonaruDocsResponse>(ENDPOINT, cacheParams(libraryId))
    } catch {
      throw new ServiceUnavailableException('도서관 인기 도서를 잠시 불러올 수 없습니다.')
    }
    if (!payload || payload.cacheInfo?.stale) void this.refresh(libraryId)
    if (!payload) return { basis: 'library', books: [] }
    const books = this.remember(snapshot, libraryId, payload)
    const verdict = this.judge(libraryId, snapshot)
    if (verdict === 'national' || verdict === 'duplicate' || verdict === 'misnamed') this.alert(verdict, libraryId)
    else if (!books.length && payload.response?.docs?.length) this.alert('format', libraryId)
    return verdict === 'ok'
      ? { basis: 'library', books: books.slice(0, limit), period: rankingPeriod(payload), cacheInfo: payload.cacheInfo }
      : { basis: 'library', books: [] }
  }

  /** Never rejects. The client keeps one call per library, the shared cache one across processes. */
  private async refresh(libraryId: number) {
    try {
      const payload = await this.client.getLibraryDetail<JeongbonaruDocsResponse>(
        ENDPOINT, providerParams(libraryId), cacheParams(libraryId))
      this.remember(await this.getSnapshot(), libraryId, payload)
    } catch (error) {
      // Everything else (quota, pause, timeout, no data) is already logged and scheduled for a later retry.
      if (error instanceof Error && error.message === 'INVALID_PROVIDER_RESPONSE') this.alert('format', libraryId)
    }
  }

  /** Later libraries compare with this one right away instead of waiting for the next snapshot. */
  private remember(snapshot: Snapshot, libraryId: number, payload: Payload) {
    const books = libraryPopularBooks(payload)
    snapshot.lists.set(libraryId, comparedIsbns(books.map((book) => book.isbn)))
    if (this.isOtherLibrary(payload.response?.libNm, snapshot.libraries.get(libraryId)?.name, snapshot.names))
      snapshot.misnamed.add(libraryId)
    else snapshot.misnamed.delete(libraryId)
    return books
  }

  /** Being renamed is normal, so only the exact name of a different library we know counts. */
  private isOtherLibrary(answered: unknown, own: string | undefined, names: ReadonlySet<string>) {
    const name = typeof answered === 'string' ? answered.trim() : ''
    return name !== own && names.has(name)
  }

  /**
   * Ranking merged from the other libraries of the same 시군구. Reads stored lists only, and stays empty
   * until enough of them have a verified ranking of their own.
   */
  async getRegional(libraryId: number, limit = 20): Promise<RegionalPopularResult> {
    const none: RegionalPopularResult = {
      basis: 'library', scope: 'none', regionLabel: null, libraryCount: 0, fetchedAt: null, books: [],
    }
    if (!this.enabled || limit <= 0) return none
    const memoKey = `library:regional-popular:v2:${libraryId}`
    let result = this.cache.get<RegionalPopularResult>(memoKey)
    if (!result) {
      result = (await this.buildRegional(libraryId)) ?? none
      this.cache.set(memoKey, result, REGIONAL_TTL_MS)
    }
    return { ...result, books: result.books.slice(0, limit) }
  }

  /** Aggregate counts only: how many stored lists look like real per-library rankings. */
  async getStatus() {
    if (!this.enabled) return { enabled: false as const }
    const memoKey = 'library:popular-status'
    const memo = this.cache.get<Record<string, unknown>>(memoKey)
    if (memo) return memo
    const snapshot = await this.getSnapshot()
    const counts: Record<Verdict, number> = { ok: 0, short: 0, unverified: 0, national: 0, duplicate: 0, misnamed: 0 }
    for (const id of snapshot.lists.keys()) counts[this.judge(id, snapshot)]++
    const status = { enabled: true as const, checkedAt: new Date().toISOString(),
      libraries: snapshot.libraries.size, stored: snapshot.lists.size, ...counts }
    this.cache.set(memoKey, status, STATUS_TTL_MS)
    return status
  }

  private async buildRegional(libraryId: number): Promise<RegionalPopularResult | null> {
    const snapshot = await this.getSnapshot()
    const region = snapshot.libraries.get(libraryId)?.region
    // "경기도 이천시": a 시도-only or malformed region is too broad to call the neighbourhood.
    if (!region || region.split(/\s+/).length < 2) return null
    const sameArea = regionSpellings(region)
    const others = [...snapshot.libraries].filter(([id, other]) => id !== libraryId && sameArea.includes(other.region)).map(([id]) => id)
    const verified = others.filter((id) => this.judge(id, snapshot) === 'ok')
    if (verified.length < REGIONAL_MIN_LIBRARIES || verified.length < others.length * REGIONAL_MIN_SHARE) return null
    const stored = await this.shared.peekMany<JeongbonaruDocsResponse>(
      ENDPOINT, verified.slice(0, REGIONAL_MAX_LIBRARIES).map(cacheParams), MAX_AGE_DAYS)
    const books = mergeRankings(stored.map(({ value }) => libraryPopularBooks(value)), PAGE_SIZE)
    if (books.length < MIN_BOOKS || isSameList(comparedIsbns(books.map((book) => book.isbn)), snapshot.national)) return null
    const fetched = stored.map(({ value }) => value.cacheInfo?.fetchedAt ?? '').sort()
    return {
      basis: 'library', scope: 'sigungu', regionLabel: region, libraryCount: stored.length,
      // The oldest one: the merged list is only as recent as its oldest part.
      fetchedAt: fetched[0] || null, books,
    }
  }

  private judge(libraryId: number, { lists, misnamed, national }: Snapshot): Verdict {
    if (misnamed.has(libraryId)) return 'misnamed'
    // Another library's list under this id says nothing about the libraries it is compared with.
    const peers = [...lists].filter(([id]) => id !== libraryId && !misnamed.has(id)).map(([, list]) => list)
    return judgeList(lists.get(libraryId) ?? new Set(), national, peers)
  }

  private getSnapshot(): Promise<Snapshot> {
    if (this.snapshot && Date.now() - this.snapshot.at < SNAPSHOT_TTL_MS) return this.snapshot.value
    const value = this.loadSnapshot()
    const entry = { at: Date.now(), value }
    this.snapshot = entry
    value.catch(() => { if (this.snapshot === entry) this.snapshot = undefined })
    return value
  }

  private async loadSnapshot(): Promise<Snapshot> {
    const rows = (await db.select({ id: libraries.id, name: libraries.name, region: libraries.region }).from(libraries))
      .map((row) => ({ id: row.id, name: String(row.name ?? '').trim(), region: String(row.region ?? '').trim() }))
    const names = new Set(rows.map((row) => row.name))
    const [stored, national] = await Promise.all([
      this.shared.peekTopIsbns(ENDPOINT, rows.map((row) => cacheParams(row.id)), MAX_AGE_DAYS, COMPARED_BOOKS),
      this.curations.getLoanItemBooks(COMPARED_BOOKS),
    ])
    return {
      libraries: new Map(rows.map((row) => [row.id, row])),
      names,
      lists: new Map(stored.map(({ index, isbns }) => [rows[index]!.id, comparedIsbns(isbns)])),
      misnamed: new Set(stored.filter(({ index, libNm }) => this.isOtherLibrary(libNm, rows[index]!.name, names))
        .map(({ index }) => rows[index]!.id)),
      national: comparedIsbns(national.map((book) => book.isbn)),
    }
  }

  /** Once a day per reason, naming the first library it happened to; popular-status has the totals. */
  private alert(reason: 'format' | 'national' | 'duplicate' | 'misnamed', libraryId: number) {
    const seenKey = `library:popular-alert:${reason}`
    if (this.cache.get(seenKey)) return
    this.cache.set(seenKey, true, ALERT_COOLDOWN_MS)
    const description = {
      format: '정보나루 도서관별 인기대출 응답에 도서관 이름이나 목록이 없거나, 도서관 번호가 요청과 다릅니다.',
      national: '정보나루가 도서관별 순위 대신 전국 순위와 같은 목록을 보냈습니다.',
      duplicate: '서로 다른 도서관의 인기도서 목록이 같습니다.',
      misnamed: '정보나루가 다른 도서관의 이름으로 순위를 보냈습니다.',
    }[reason]
    this.logger.warn(`library popular hidden: reason=${reason} library=${libraryId}`)
    void this.notify.sendDiscord({
      level: 'warn', title: '도서관 인기도서를 숨겼습니다', description: `${description} (도서관 ${libraryId}부터, 전체 수는 /libraries/popular-status)`,
      cooldownKey: `library-popular:${reason}`, cooldownMs: ALERT_COOLDOWN_MS,
    }).catch(() => {})
  }
}
