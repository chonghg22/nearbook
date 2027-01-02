import { HttpException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { HOLDING_TTL_MS, observeHolding } from '../libraries/holding-observation'
import { db, bookCache, eq, sql, searchStats } from '@nearbook/db'
import { CacheService } from '../../common/cache/cache.service'
import { bookMetadataParams, JeongbonaruClient } from './jeongbonaru.client'
import { acquisitionBudgets, AcquisitionScope, Priority } from '../quota/quota-policy'
import {
  BookCacheRow,
  JeongbonaruBookDoc,
  JeongbonaruDocsResponse,
  JeongbonaruHotTrendResponse,
  JeongbonaruLibsResponse,
  JeongbonaruMonthlyKeywordsResponse,
} from './jeongbonaru.types'

/** Thrown instead of dispatching when a request may only read cached provider data (crawlers). */
export const CACHE_ONLY_MISS = 'CACHE_ONLY_MISS'

@Injectable()
export class JeongbonaruService {
  private readonly logger = new Logger(JeongbonaruService.name)

  constructor(
    private readonly client: JeongbonaruClient,
    private readonly cache: CacheService,
    private readonly config: ConfigService = new ConfigService({ JEONGBONARU_SSR_DAILY_LIMIT: 0 })
  ) {}

  /**
   * ISBN으로 책 조회. 캐시 우선 (Layer 4 = book_cache).
   * 만료된 캐시도 API 실패 시 fallback으로 반환 (graceful degradation).
   */
  async getBookByIsbn(isbn: string, priority: Priority = 'HIGH', acquire = false): Promise<BookCacheRow | null> {
    return this.lookupBookMetadata(isbn, acquire ? priority : 'LOW', !acquire ? 'ssr' : priority === 'LOW' ? 'refresh' : 'explicit')
  }

  /** Like the public read, but never asks the provider even when the ssr share is open. */
  async getStoredBookByIsbn(isbn: string): Promise<BookCacheRow | null> {
    return this.lookupBookMetadata(isbn, 'LOW', 'ssr', true)
  }

  async backfillBookMetadata(isbn: string): Promise<BookCacheRow | null> {
    return this.lookupBookMetadata(isbn, 'LOW', 'backfill')
  }

  private async lookupBookMetadata(
    isbn: string,
    priority: Priority,
    scope: AcquisitionScope,
    storedOnly = false
  ): Promise<BookCacheRow | null> {
    // 1. DB 캐시 우선
    const cached = await db.query.bookCache.findFirst({
      where: eq(bookCache.isbn, isbn),
    })
    if (cached && (scope === 'ssr' || scope === 'backfill' || cached.expiresAt > new Date())) {
      return cached as BookCacheRow
    }

    if (scope === 'ssr') {
      const known = await this.client.peekBook(isbn)
      if (known?.response?.docs?.length === 0) return null
      const limit = Number(this.config.get('JEONGBONARU_SSR_DAILY_LIMIT') ?? 0)
      if (!Number.isSafeInteger(limit) || limit < 0 || limit > 500)
        throw new ServiceUnavailableException('도서 정보를 잠시 불러올 수 없습니다.')
      if (limit === 0 || storedOnly)
        throw new HttpException({ code: 'BOOK_NOT_ACQUIRED', message: '도서 정보를 아직 가져오지 않았습니다.' }, 409)
    }

    // 2. API 호출
    try {
      const response = await this.client.get<JeongbonaruDocsResponse>(
        '/srchBooks',
        bookMetadataParams(isbn),
        { priority, scope }
      )

      if (!Array.isArray(response.response?.docs)) {
        throw new Error('Invalid book metadata response')
      }
      if (response.response.docs.length === 0) {
        this.logger.warn(`정보나루에 책 없음: ${isbn}`)
        return cached ? (cached as BookCacheRow) : null
      }
      const item = response.response.docs[0]?.doc
      if (!item || typeof item.bookname !== 'string' || !item.bookname.trim()) {
        throw new Error('Invalid book metadata item')
      }

      const book = this.mapBookDoc(item, isbn)
      if (book.isbn !== isbn) throw new Error('MISMATCHED_ISBN')

      await db
        .insert(bookCache)
        .values({
          ...book,
          cachedAt: new Date(),
          expiresAt: sql`now() + interval '365 days'`,
        })
        .onConflictDoUpdate({
          target: bookCache.isbn,
          set: {
            title: book.title,
            author: book.author,
            publisher: book.publisher,
            publishedYear: book.publishedYear,
            coverUrl: book.coverUrl,
            summary: book.summary,
            category: book.category,
            cachedAt: new Date(),
            expiresAt: sql`now() + interval '365 days'`,
          },
        })

      return book
    } catch (error) {
      if (scope === 'backfill') throw error
      // graceful: 만료된 캐시라도 반환
      this.logger.warn(
        `정보나루 조회 실패: ${isbn} (${cached ? 'stale cache fallback' : 'no cached metadata'})`
      )
      if (cached) return cached as BookCacheRow
      // A failed request without a fallback is unavailable, not a missing book.
      throw new ServiceUnavailableException(
        '도서 정보를 잠시 조회할 수 없습니다. 다시 시도해 주세요.'
      )
    }
  }

  /** 키워드 검색 (캐시 안 함) */
  async searchBooks(
    keyword: string,
    page = 1,
    searchType = 'title',
    priority: Priority = 'HIGH'
  ): Promise<any> {
    const params: Record<string, any> = { pageNo: page, pageSize: 20 }
    if (searchType === 'title') params.title = keyword
    else if (searchType === 'author') params.author = keyword
    else if (searchType === 'publisher') params.publisher = keyword
    else params.keyword = keyword

    const response = await this.client.get<JeongbonaruDocsResponse>('/srchBooks', params, {
      priority,
    })
    const items = (response.response?.docs ?? []).map((d) => d.doc)
    return { items }
  }

  /**
   * 키워드로 검색 후 결과를 DB 캐시(book_cache)에 저장.
   * 검색 백그라운드 보충. 실패는 정상 0건과 구분해 호출자에게 전달한다.
   */
  async searchAndCacheBooks(
    keyword: string,
    page = 1,
    pageSize = 40,
    searchType = 'title',
    options: { userRequest?: boolean } = {}
  ): Promise<{ items: BookCacheRow[]; total: number }> {
    try {
      const params: Record<string, any> = { pageNo: page, pageSize }
      if (searchType === 'title') params.title = keyword
      else if (searchType === 'author') params.author = keyword
      else if (searchType === 'publisher') params.publisher = keyword
      else params.keyword = keyword

      // No fallback to the regular share when the search share is spent: see provider-acquisition-budgets.md.
      const scope = options.userRequest ? this.dedicatedScope('search') : undefined
      const response = await this.client.get<JeongbonaruDocsResponse>('/srchBooks', params, {
        priority: 'LOW', ...(scope ? { scope } : {}), ...(options.userRequest ? { visitor: true } : {}),
      })

      const resp = response.response
      if (!Array.isArray(resp?.docs)) throw new Error('Invalid search metadata response')
      const total = Number(resp?.numFound ?? resp?.resultNum ?? 0)
      const docs = resp?.docs ?? []

      // 검색 통계 업데이트 (정보나루 실제 총 건수 저장)
      if (total > 0) {
        await db
          .insert(searchStats)
          .values({
            query: keyword,
            searchType,
            remoteTotal: total,
            updatedAt: new Date(),
          })
          .onConflictDoUpdate({
            target: [searchStats.query, searchStats.searchType],
            set: {
              remoteTotal: total,
              updatedAt: new Date(),
            },
          })
      }

      if (docs.length === 0) return { items: [], total }

      const books = docs
        .map((d) => this.mapBookDoc(d.doc, d.doc.isbn13 || ''))
        .filter((b) => b.isbn && /^97[89]\d{10}$/.test(b.isbn)) // 유효한 ISBN13만 필터

      if (books.length === 0) return { items: [], total }

      // DB에 저장 (365일 캐시)
      await Promise.allSettled(
        books.map((book) =>
          db
            .insert(bookCache)
            .values({
              ...book,
              cachedAt: new Date(),
              expiresAt: sql`now() + interval '365 days'`,
            })
            .onConflictDoUpdate({
              target: bookCache.isbn,
              set: {
                ...book,
                cachedAt: new Date(),
                expiresAt: sql`now() + interval '365 days'`,
              },
            })
        )
      )

      return { items: books as BookCacheRow[], total }
    } catch (err) {
      this.logger.error(`정보나루 키워드 검색 실패: ${keyword}`, err as Error)
      throw new ServiceUnavailableException('Search enrichment is temporarily unavailable')
    }
  }

  /**
   * 도서관 보유 정보 (5분 캐시).
   * - userRequest(책 상세·찜 화면의 사용자 요청)는 JEONGBONARU_HOLDINGS_DAILY_LIMIT > 0이면 전용
   *   `holdings` 예산을 쓴다. 0(기본)이거나 배치·알림 등 그 밖의 호출은 기존처럼 일반 갱신(refresh).
   * - cacheOnly(크롤러)는 캐시에 없으면 외부 호출 없이 실패한다.
   */
  async getBookOwnership(
    isbn: string,
    libCode: string | number,
    priority: Priority = 'HIGH',
    options: { cacheOnly?: boolean; userRequest?: boolean } = {}
  ): Promise<any> {
    // Versioned key avoids treating old untimestamped/raw snapshots as current.
    const cacheKey = `loan:v2:${isbn}:${libCode}`
    const cached = this.cache.get<any>(cacheKey)
    if (cached) return cached
    if (options.cacheOnly) throw new Error(CACHE_ONLY_MISS)

    const scope = options.userRequest && priority === 'HIGH' ? this.dedicatedScope('holdings') : undefined
    const result = await this.client.get<any>(
      '/bookExist',
      {
        isbn13: isbn,
        libCode,
      },
      { timeoutMs: 5000, ...(priority === 'LOW' ? { priority } : {}), ...(scope ? { scope } : {}),
        ...(options.userRequest ? { visitor: true } : {}) }
    )
    const availability = observeHolding(result)
    if (availability.checkedAt === null) throw new Error('INVALID_OWNERSHIP_RESULT')
    const snapshot = { ...result, availability }
    // Keep the raw envelope for existing consumers, but never cache invalid/unknown results.
    if (availability.status !== 'unknown') this.cache.set(cacheKey, snapshot, HOLDING_TTL_MS)
    return snapshot
  }

  /** The scope when it has a dedicated budget; otherwise the legacy default (refresh). */
  private dedicatedScope(scope: 'holdings' | 'search'): AcquisitionScope | undefined {
    try {
      return acquisitionBudgets(this.config)[scope] > 0 ? scope : undefined
    } catch {
      return undefined // invalid budget config still fails closed inside QuotaService.acquire
    }
  }

  async getLibrariesByBook(isbn: string, region: string | number, limit = 100, options: { cacheOnly?: boolean } = {}) {
    const cacheKey = `lib-by-book:${isbn}:${region}:${limit}`
    const cached = this.cache.get<any[]>(cacheKey)
    if (cached) return cached
    if (options.cacheOnly) throw new Error(CACHE_ONLY_MISS)

    const response = await this.client.get<any>(
      '/libSrchByBook',
      {
        isbn,
        region,
        pageNo: 1,
        pageSize: limit,
      },
      { timeoutMs: 5000, visitor: true }
    )

    if (!Array.isArray(response?.response?.libs)) throw new Error('INVALID_HOLDING_INDEX')

    const rows = (response.response?.libs ?? [])
      .map((entry: any) => {
        const lib = entry.lib ?? entry
        return {
          id: Number(lib.libCode),
          name: lib.libName ?? '',
          address: lib.address ?? '',
          phone: lib.tel ?? null,
          homepage: lib.homepage ?? null,
          lat: Number.parseFloat(lib.latitude ?? '0') || null,
          lng: Number.parseFloat(lib.longitude ?? '0') || null,
          closed: lib.closed ?? null,
          operatingHours: lib.operatingTime ?? null,
        }
      })
      .filter((lib: any) => Number.isFinite(lib.id) && lib.name)

    this.cache.set(cacheKey, rows, 60 * 60 * 1000)
    return rows
  }

  async getBookUsageAnalysis(isbn: string) {
    const response = await this.client.get<any>('/usageAnalysisList', { isbn13: isbn }, { priority: 'LOW', visitor: true })
    const data = this.mapUsageAnalysis(response.response ?? response)
    return { ...data, cacheInfo: response.cacheInfo }
  }

  async getLibraryUsageTrend(libCode: number) {
    const [days, hours] = await Promise.all([
      this.client.getLibraryDetail<any>('/usageTrend', { libCode, type: 'D' }),
      this.client.getLibraryDetail<any>('/usageTrend', { libCode, type: 'H' }),
    ])

    const data = {
      dayOfWeek: this.mapTrendResults(days.response?.results),
      hours: this.mapTrendResults(hours.response?.results),
      cacheInfo: { days: days.cacheInfo, hours: hours.cacheInfo },
    }
    return data
  }

  async getLibraryNewArrivalBooks(
    libCode: string | number,
    limit = 20,
    searchDt?: string,
    priority: Priority = 'HIGH',
    scope: 'refresh' | 'curation_new' = 'refresh'
  ) {
    const cacheKey = `new-arrivals:${libCode}:${searchDt ?? 'current'}:${limit}`
    const cached = this.cache.get<any[]>(cacheKey)
    if (cached) return cached

    const candidateMonths = searchDt
      ? [searchDt]
      : [this.getCurrentMonthInKst(), ...this.getRecentMonthsInKst(6)]

    for (const month of candidateMonths) {
      const response = await this.client.get<any>(
        '/newArrivalBook',
        {
          libCode,
          searchDt: month,
        },
        { priority, scope }
      )

      const rows = (response.response?.docs ?? [])
        .map((entry: any) => {
          const doc = entry.doc ?? entry
          return {
            isbn: doc.isbn13 ?? '',
            title: doc.bookname?.trim() ?? '',
            author: doc.authors ?? null,
            publisher: doc.publisher ?? null,
            publishedYear: doc.publication_year
              ? Number.parseInt(doc.publication_year, 10) || null
              : null,
            coverUrl: doc.bookImageURL ?? null,
            category: doc.class_nm ?? null,
            registeredAt: doc.reg_date ?? null,
          }
        })
        .filter((entry: any) => entry.isbn && entry.title)
        .slice(0, limit)

      if (rows.length > 0) {
        this.cache.set(cacheKey, rows, 24 * 60 * 60 * 1000)
        return rows
      }
    }

    return []
  }

  /** Alias methods for Cron/Compatibility */
  async getBookByIsbnAsCron(isbn: string) {
    return this.getBookByIsbn(isbn, 'LOW', true)
  }

  async searchBooksAsCron(keyword: string, page: number) {
    const docs = await this.searchBooks(keyword, page, 'title', 'LOW')
    return { docs }
  }

  async getBookOwnershipAsCron(isbn: string, libCode: string | number) {
    return this.getBookOwnership(isbn, libCode, 'LOW')
  }

  /** 도서관 목록 (시드용 — Step 04 다음 단계에서 사용) */
  async listLibraries(pageNo = 1, pageSize = 100, priority: Priority = 'HIGH') {
    const response = await this.client.get<JeongbonaruLibsResponse>(
      '/libSrch',
      { pageNo, pageSize },
      { priority }
    )
    return (response.response?.libs ?? []).map((l) => l.lib)
  }

  async getLoanItemBooks(
    limit = 10,
    options: { kdc?: string; addCode?: string; priority?: Priority } = {}
  ) {
    const params: Record<string, string | number> = {}
    if (options.kdc) {
      if (options.kdc.length >= 2) {
        // 2자리 이상 세부주제 → dtl_kdc 파라미터 + 대분류 kdc 필요
        params.kdc = options.kdc.charAt(0)
        params.dtl_kdc = options.kdc
      } else {
        params.kdc = options.kdc
      }
    }
    if (options.addCode) {
      params.addCode = options.addCode
    }
    const response = await this.client.get<JeongbonaruDocsResponse>(
      '/loanItemSrch',
      {
        ...params,
        pageNo: 1,
        pageSize: limit,
      },
      { priority: options.priority ?? 'HIGH' }
    )

    return (response.response?.docs ?? [])
      .map((entry) => ({
        isbn: entry.doc.isbn13 ?? '',
        title: entry.doc.bookname?.trim() ?? '',
        author: entry.doc.authors ?? null,
        publisher: entry.doc.publisher ?? null,
        coverUrl: entry.doc.bookImageURL ?? null,
        loanCount: Number.parseInt(entry.doc.loan_count ?? '0', 10) || 0,
      }))
      .filter((entry) => entry.isbn && entry.title)
      .slice(0, limit)
  }

  async getMonthlyKeywords(limit = 10, month?: string, priority: Priority = 'HIGH') {
    const candidateMonths = month ? [month] : this.getRecentMonthsInKst(3)

    let lastError: unknown
    for (const targetMonth of candidateMonths) {
      try {
        const response = await this.client.get<JeongbonaruMonthlyKeywordsResponse>(
          '/monthlyKeywords',
          { month: targetMonth },
          { priority }
        )

        if (!Array.isArray(response.response?.keywords)) throw new Error('INVALID_KEYWORD_RESULT')

        const keywords = (response.response?.keywords ?? [])
          .map((entry) => ({
            word: entry.keyword.word?.trim() ?? '',
            weight:
              typeof entry.keyword.weight === 'number'
                ? entry.keyword.weight
                : Number.parseFloat(entry.keyword.weight ?? '0'),
          }))
          .filter((entry) => entry.word.length > 0 && Number.isFinite(entry.weight))
          .sort((a, b) => b.weight - a.weight)
          .slice(0, limit)

        if (keywords.length > 0) {
          return keywords
        }
      } catch (error) {
        if (this.isDispatchBlocked(error)) throw error
        lastError = error
      }
    }

    if (lastError) throw lastError
    return []
  }

  async getHotTrendBooks(limit = 10, searchDt?: string, priority: Priority = 'HIGH') {
    const candidateDates = searchDt ? [searchDt] : this.getRecentDatesInKst(4)

    let lastError: unknown
    for (const targetDate of candidateDates) {
      try {
        const response = await this.client.get<JeongbonaruHotTrendResponse>(
          '/hotTrend',
          { searchDt: targetDate },
          { priority }
        )

        if (!Array.isArray(response.response?.results)) throw new Error('INVALID_TREND_RESULT')

        const docs = response.response?.results?.[0]?.result?.docs ?? []
        const items = docs
          .map((entry) => ({
            isbn: entry.doc.isbn13 ?? '',
            title: entry.doc.bookname?.trim() ?? '',
            author: entry.doc.authors ?? null,
            publisher: entry.doc.publisher ?? null,
            coverUrl: entry.doc.bookImageURL ?? null,
            difference: Number.parseInt(String(entry.doc.difference ?? '0'), 10) || 0,
            baseWeekRank: Number.parseInt(String(entry.doc.baseWeekRank ?? '0'), 10) || 0,
            pastWeekRank: Number.parseInt(String(entry.doc.pastWeekRank ?? '0'), 10) || 0,
          }))
          .filter((entry) => entry.isbn && entry.title)
          .sort((a, b) => b.difference - a.difference)
          .slice(0, limit)

        if (items.length > 0) {
          return items
        }
      } catch (error) {
        if (this.isDispatchBlocked(error)) throw error
        lastError = error
      }
    }

    if (lastError) throw lastError
    return []
  }

  private isDispatchBlocked(error: unknown): boolean {
    const failure = error as { message?: string; response?: { status?: number } } | null
    return (
      ['API_LIMIT_EXCEEDED', 'QUOTA_ACCOUNTING_UNAVAILABLE', 'PROVIDER_NOT_CONFIGURED'].includes(
        failure?.message ?? ''
      ) || failure?.response?.status === 429
    )
  }

  private mapBookDoc(item: JeongbonaruBookDoc, fallbackIsbn: string): BookCacheRow {
    return {
      isbn: item.isbn13 ?? fallbackIsbn,
      title: item.bookname ?? '(제목 없음)',
      author: item.authors ?? null,
      publisher: item.publisher ?? null,
      publishedYear: item.publication_year
        ? Number.parseInt(item.publication_year, 10) || null
        : null,
      coverUrl: item.bookImageURL ?? null,
      summary: item.description ?? null,
      category: item.class_nm ?? null,
    }
  }

  private mapUsageAnalysis(raw: any) {
    const book = raw.book ?? raw.response?.book ?? null
    return {
      book: book
        ? {
            isbn: book.isbn13 ?? '',
            title: book.bookname ?? '',
            author: book.authors ?? null,
            publisher: book.publisher ?? null,
            publishedYear: book.publication_year
              ? Number.parseInt(book.publication_year, 10) || null
              : null,
            coverUrl: book.bookImageURL ?? null,
            description: book.description ?? null,
            category: book.class_nm ?? null,
            loanCount: Number.parseInt(String(book.loanCnt ?? book.loan_count ?? '0'), 10) || 0,
          }
        : null,
      loanHistory: this.unwrapItems(raw.loanHistory, 'loan')
        .map((loan: any) => ({
          month: loan.month ?? '',
          loanCount: Number.parseInt(String(loan.loanCnt ?? '0'), 10) || 0,
          ranking: Number.parseInt(String(loan.ranking ?? '0'), 10) || 0,
        }))
        .filter((loan: any) => loan.month),
      loanGroups: this.unwrapItems(raw.loanGrps, 'loanGrp')
        .map((group: any) => ({
          age: group.age ?? '',
          gender: group.gender ?? '',
          loanCount: Number.parseInt(String(group.loanCnt ?? '0'), 10) || 0,
          ranking: Number.parseInt(String(group.ranking ?? '0'), 10) || 0,
        }))
        .filter((group: any) => group.age || group.gender),
      keywords: this.unwrapItems(raw.keywords, 'keyword')
        .map((keyword: any) => ({
          word: keyword.word ?? '',
          weight: Number.parseFloat(String(keyword.weight ?? '0')) || 0,
        }))
        .filter((keyword: any) => keyword.word)
        .slice(0, 20),
      coLoanBooks: this.mapAnalysisBooks(this.unwrapItems(raw.coLoanBooks, 'book')).slice(0, 10),
      maniaRecBooks: this.mapAnalysisBooks(this.unwrapItems(raw.maniaRecBooks, 'book')).slice(
        0,
        10
      ),
      readerRecBooks: this.mapAnalysisBooks(this.unwrapItems(raw.readerRecBooks, 'book')).slice(
        0,
        10
      ),
    }
  }

  private mapAnalysisBooks(value: any) {
    return this.toArray(value)
      .map((book: any) => ({
        isbn: book.isbn13 ?? '',
        title: book.bookname?.trim() ?? '',
        author: book.authors ?? null,
        publisher: book.publisher ?? null,
        publishedYear: book.publication_year
          ? Number.parseInt(book.publication_year, 10) || null
          : null,
        coverUrl: book.bookImageURL ?? null,
      }))
      .filter((book: any) => book.isbn && book.title)
  }

  private mapTrendResults(value: any) {
    return this.toArray(value).map((entry: any) => {
      const row = entry.result ?? entry
      return {
        dayOfWeek: row.dayOfWeek ?? null,
        hour: row.hour ?? null,
        loan: Number.parseFloat(String(row.loan ?? '0')) || 0,
        return: Number.parseFloat(String(row.return ?? '0')) || 0,
      }
    })
  }

  private unwrapItems(value: any, key: string) {
    return this.toArray(value)
      .map((entry: any) => entry?.[key] ?? entry)
      .filter(Boolean)
  }

  private toArray<T>(value: T | T[] | undefined | null): T[] {
    if (!value) return []
    return Array.isArray(value) ? value : [value]
  }

  private getCurrentMonthInKst() {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Seoul',
      year: 'numeric',
      month: '2-digit',
    }).formatToParts(new Date())

    const year = parts.find((part) => part.type === 'year')?.value
    const month = parts.find((part) => part.type === 'month')?.value

    return `${year}-${month}`
  }

  private getRecentMonthsInKst(count: number) {
    const months: string[] = []
    const now = new Date()

    for (let offset = 1; offset <= count; offset += 1) {
      const date = new Date(now)
      date.setMonth(now.getMonth() - offset)
      months.push(
        new Intl.DateTimeFormat('en-CA', {
          timeZone: 'Asia/Seoul',
          year: 'numeric',
          month: '2-digit',
        })
          .formatToParts(date)
          .reduce((acc, part) => {
            if (part.type === 'year') return part.value
            if (part.type === 'month') return `${acc}-${part.value}`
            return acc
          }, '')
      )
    }

    return months
  }

  private getRecentDatesInKst(days: number) {
    const dates: string[] = []
    const base = new Date()

    for (let offset = 1; offset <= days; offset += 1) {
      const date = new Date(base)
      date.setDate(base.getDate() - offset)
      dates.push(
        new Intl.DateTimeFormat('en-CA', {
          timeZone: 'Asia/Seoul',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        }).format(date)
      )
    }

    return dates
  }
}
