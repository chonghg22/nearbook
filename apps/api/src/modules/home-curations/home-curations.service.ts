import { Injectable, Logger } from '@nestjs/common'
import {
  and,
  asc,
  categoryCurations,
  db,
  desc,
  eq,
  homeCurations,
  libraries,
  libraryCurations,
  sql,
} from '@nearbook/db'
import { JeongbonaruService } from '../jeongbonaru/jeongbonaru.service'

type HomeCurationSection = 'monthly_keywords' | 'loan_item_books' | 'hot_trend_books'
type LibraryCurationSection = 'new_arrivals'

type MonthlyKeywordItem = {
  word: string
  weight: number
}

type BookItem = {
  isbn: string
  title: string
  author: string | null
  publisher: string | null
  coverUrl: string | null
  category?: string | null
  loanCount?: number
  difference?: number
  baseWeekRank?: number
  pastWeekRank?: number
  curationPeriod?: string
  fetchedAt?: string
}

type NewArrivalBookItem = BookItem & {
  category?: string | null
}

const NEW_ARRIVALS_CANDIDATE_LIMIT = 125
const NEW_ARRIVALS_LIBRARY_TARGET = 12

export const BOOK_CATEGORY_GROUPS = [
  // KDC 대분류 (기존)
  { code: '8', name: '문학', description: '소설, 시, 에세이 등 문학 분야 인기 도서' },
  { code: '3', name: '사회과학', description: '경제, 경영, 정치, 사회 이슈 도서' },
  { code: '9', name: '역사', description: '역사, 지리, 여행 분야 도서' },
  { code: '1', name: '철학', description: '철학, 심리학, 윤리 분야 도서' },
  { code: '4', name: '자연과학', description: '수학, 과학, 생명과학 분야 도서' },
  { code: '5', name: '기술과학', description: '의학, 공학, 생활과학 분야 도서' },
  { code: '6', name: '예술', description: '미술, 음악, 스포츠, 취미 분야 도서' },
  { code: '7', name: '언어', description: '한국어, 외국어, 학습 언어 도서' },
  { code: '2', name: '종교', description: '종교와 신앙 분야 도서' },
  { code: '0', name: '총류', description: '컴퓨터, 독서, 백과, 정보 분야 도서' },
  // KDC 2자리 세분화
  { code: '81', name: '소설', description: '한국소설, 추리, 로맨스, 스릴러 등 소설 도서' },
  { code: '82', name: '시·에세이', description: '시집, 에세이, 수필 분야 도서' },
  { code: '32', name: '경제·경영', description: '경제, 경영, 재테크, 투자 분야 도서' },
  { code: '18', name: '심리학', description: '심리학, 자기이해, 인간관계 분야 도서' },
  { code: '37', name: '교육', description: '자녀교육, 학습법, 교육 철학 도서' },
  { code: '51', name: '의학·건강', description: '건강 관리, 질병 예방, 운동, 식이요법 도서' },
  { code: '59', name: '요리·생활', description: '요리, 살림, 인테리어, 생활 실용서' },
  { code: '60', name: '미술·디자인', description: '미술, 디자인, 건축, 사진 분야 도서' },
  { code: '67', name: '음악·공연', description: '음악 이론, 악기 교본, 공연 예술 도서' },
  { code: '69', name: '스포츠·취미', description: '운동, 등산, 캠핑, 수공예 등 취미 도서' },
  { code: '00', name: '컴퓨터·IT', description: '프로그래밍, AI, 데이터 분석, IT 트렌드 도서' },
] as const

export type BookCategoryCode = (typeof BOOK_CATEGORY_GROUPS)[number]['code']

@Injectable()
export class HomeCurationsService {
  private readonly logger = new Logger(HomeCurationsService.name)

  constructor(private readonly jeongbonaru: JeongbonaruService) {}

  async getMonthlyKeywords(limit = 10, month?: string): Promise<MonthlyKeywordItem[]> {
    const rows = await this.findRows('monthly_keywords', limit, month)
    return rows
      .filter((row) => row.word)
      .map((row) => ({
        word: row.word!,
        weight: row.weight ?? 0,
      }))
  }

  async getLoanItemBooks(limit = 10): Promise<BookItem[]> {
    const rows = await this.findRows('loan_item_books', limit)
    return rows
      .filter((row) => row.isbn && row.title)
      .map((row) => ({
        isbn: row.isbn!,
        title: row.title!,
        author: row.author,
        publisher: row.publisher,
        coverUrl: row.coverUrl,
        loanCount: row.loanCount ?? 0,
        curationPeriod: row.periodKey,
        fetchedAt: row.fetchedAt.toISOString(),
      }))
  }

  async getHotTrendBooks(limit = 10, searchDt?: string): Promise<BookItem[]> {
    const rows = await this.findRows('hot_trend_books', limit, searchDt)
    return rows
      .filter((row) => row.isbn && row.title)
      .map((row) => ({
        isbn: row.isbn!,
        title: row.title!,
        author: row.author,
        publisher: row.publisher,
        coverUrl: row.coverUrl,
        difference: row.difference ?? 0,
        baseWeekRank: row.baseWeekRank ?? 0,
        pastWeekRank: row.pastWeekRank ?? 0,
      }))
  }

  async refreshDailyBookCurations(limit = 20) {
    const [loanItems, hotTrend] = await Promise.allSettled([
      this.refreshLoanItemBooks(limit),
      this.refreshHotTrendBooks(limit),
    ])

    return {
      loanItemBooks:
        loanItems.status === 'fulfilled' ? loanItems.value : { refreshed: false, count: 0 },
      hotTrendBooks:
        hotTrend.status === 'fulfilled' ? hotTrend.value : { refreshed: false, count: 0 },
    }
  }

  async getLibraryNewArrivals(
    libraryId: number,
    limit = 20,
    periodKey?: string
  ): Promise<BookItem[]> {
    const rows = await this.findLibraryRows(libraryId, 'new_arrivals', limit, periodKey)
    return rows
      .filter((row) => row.isbn && row.title)
      .map((row) => ({
        isbn: row.isbn!,
        title: row.title!,
        author: row.author,
        publisher: row.publisher,
        coverUrl: row.coverUrl,
        curationPeriod: row.periodKey,
        fetchedAt: row.fetchedAt.toISOString(),
      }))
  }

  async getCategories() {
    const latestPeriodKey = await this.findLatestCategoryPeriodKey()
    if (!latestPeriodKey) {
      return BOOK_CATEGORY_GROUPS.map((category) => ({
        ...category,
        count: 0,
      }))
    }

    const counts = await db
      .select({
        categoryCode: categoryCurations.categoryCode,
        count: sql<number>`count(*)::int`,
        fetchedAt: sql<Date>`max(${categoryCurations.fetchedAt})`.mapWith(
          categoryCurations.fetchedAt
        ),
      })
      .from(categoryCurations)
      .where(eq(categoryCurations.periodKey, latestPeriodKey))
      .groupBy(categoryCurations.categoryCode)

    const countMap = new Map(counts.map((row) => [row.categoryCode, row]))
    return BOOK_CATEGORY_GROUPS.map((category) => ({
      ...category,
      count: Number(countMap.get(category.code)?.count ?? 0),
      periodKey: latestPeriodKey,
      fetchedAt: countMap.get(category.code)?.fetchedAt?.toISOString(),
    }))
  }

  async getCategoryBooks(
    categoryCode: string,
    limit = 40,
    periodKey?: string
  ): Promise<BookItem[]> {
    const targetPeriodKey = periodKey ?? (await this.findLatestCategoryPeriodKey(categoryCode))
    if (!targetPeriodKey) return []

    const rows = await db
      .select()
      .from(categoryCurations)
      .where(
        and(
          eq(categoryCurations.categoryCode, categoryCode),
          eq(categoryCurations.periodKey, targetPeriodKey)
        )
      )
      .orderBy(asc(categoryCurations.rank))
      .limit(limit)

    return rows.map((row) => ({
      isbn: row.isbn,
      title: row.title,
      author: row.author,
      publisher: row.publisher,
      coverUrl: row.coverUrl,
      category: row.categoryName,
      loanCount: row.loanCount ?? 0,
      curationPeriod: row.periodKey,
      fetchedAt: row.fetchedAt.toISOString(),
    }))
  }

  async refreshMonthlyKeywords(limit = 10, month = this.getPreviousMonthInKst()) {
    try {
      const keywords = await this.jeongbonaru.getMonthlyKeywords(limit, month, 'LOW')
      if (keywords.length === 0) {
        this.logger.warn(`monthly_keywords refresh skipped: empty response (${month})`)
        return { refreshed: false, count: 0, periodKey: month, reason: 'empty' }
      }

      await this.replaceSection(
        'monthly_keywords',
        month,
        keywords.map((item, index) => ({
          section: 'monthly_keywords',
          periodKey: month,
          rank: index + 1,
          word: item.word,
          weight: item.weight,
          sourceDate: month,
        }))
      )

      return { refreshed: true, count: keywords.length, periodKey: month }
    } catch (err) {
      this.logger.warn('monthly_keywords refresh failed')
      return {
        refreshed: false,
        count: 0,
        periodKey: month,
        reason: this.refreshFailureReason(err),
      }
    }
  }

  async refreshCategoryCurations(limit = 40, periodKey = this.getCurrentMonthInKst()) {
    const results = []
    for (const category of BOOK_CATEGORY_GROUPS) {
      results.push(await this.refreshCategoryCuration(category.code, limit, periodKey))
      if (['quota', 'accounting-unavailable'].includes(results[results.length - 1].reason ?? ''))
        break
    }

    return {
      refreshed: results.filter((result) => result.refreshed).length,
      skipped: results.filter((result) => !result.refreshed).length,
      count: results.reduce((sum, result) => sum + result.count, 0),
      reason:
        results.find((result) => ['quota', 'accounting-unavailable'].includes(result.reason ?? ''))
          ?.reason ?? (results.every((result) => result.reason === 'empty') ? 'empty' : undefined),
      periodKey,
    }
  }

  async refreshCategoryCuration(
    categoryCode: BookCategoryCode,
    limit = 40,
    periodKey = this.getCurrentMonthInKst()
  ) {
    const category = BOOK_CATEGORY_GROUPS.find((item) => item.code === categoryCode)
    if (!category) return { refreshed: false, count: 0, categoryCode, periodKey }

    try {
      const books = await this.jeongbonaru.getLoanItemBooks(limit, {
        kdc: categoryCode,
        addCode: '0;1;2;9',
        priority: 'LOW',
      })
      if (books.length === 0) {
        this.logger.warn(
          `category_curations refresh skipped: empty response (${category.name}, ${periodKey})`
        )
        return { refreshed: false, count: 0, categoryCode, periodKey, reason: 'empty' }
      }

      await this.replaceCategorySection(
        categoryCode,
        periodKey,
        books.map((book, index) => ({
          categoryCode,
          categoryName: category.name,
          periodKey,
          rank: index + 1,
          isbn: book.isbn,
          title: book.title,
          author: book.author,
          publisher: book.publisher,
          coverUrl: book.coverUrl,
          loanCount: book.loanCount,
          sourceDate: periodKey,
        }))
      )

      return { refreshed: true, count: books.length, categoryCode, periodKey }
    } catch (err) {
      this.logger.warn(`category_curations refresh failed: ${category.name}`)
      return {
        refreshed: false,
        count: 0,
        categoryCode,
        periodKey,
        reason: this.refreshFailureReason(err),
      }
    }
  }

  async refreshLoanItemBooks(limit = 20, periodKey = this.getTodayInKst()) {
    try {
      const books = await this.jeongbonaru.getLoanItemBooks(limit, { priority: 'LOW' })
      if (books.length === 0) {
        this.logger.warn(`loan_item_books refresh skipped: empty response (${periodKey})`)
        return { refreshed: false, count: 0, periodKey, reason: 'empty' }
      }

      await this.replaceSection(
        'loan_item_books',
        periodKey,
        books.map((book, index) => ({
          section: 'loan_item_books',
          periodKey,
          rank: index + 1,
          isbn: book.isbn,
          title: book.title,
          author: book.author,
          publisher: book.publisher,
          coverUrl: book.coverUrl,
          loanCount: book.loanCount,
          sourceDate: periodKey,
        }))
      )

      return { refreshed: true, count: books.length, periodKey }
    } catch (err) {
      this.logger.warn('loan_item_books refresh failed')
      return { refreshed: false, count: 0, periodKey, reason: this.refreshFailureReason(err) }
    }
  }

  async refreshHotTrendBooks(limit = 20, periodKey = this.getYesterdayInKst()) {
    try {
      const books = await this.jeongbonaru.getHotTrendBooks(limit, periodKey, 'LOW')
      if (books.length === 0) {
        this.logger.warn(`hot_trend_books refresh skipped: empty response (${periodKey})`)
        return { refreshed: false, count: 0, periodKey, reason: 'empty' }
      }

      await this.replaceSection(
        'hot_trend_books',
        periodKey,
        books.map((book, index) => ({
          section: 'hot_trend_books',
          periodKey,
          rank: index + 1,
          isbn: book.isbn,
          title: book.title,
          author: book.author,
          publisher: book.publisher,
          coverUrl: book.coverUrl,
          difference: book.difference,
          baseWeekRank: book.baseWeekRank,
          pastWeekRank: book.pastWeekRank,
          sourceDate: periodKey,
        }))
      )

      return { refreshed: true, count: books.length, periodKey }
    } catch (err) {
      this.logger.warn('hot_trend_books refresh failed')
      return { refreshed: false, count: 0, periodKey, reason: this.refreshFailureReason(err) }
    }
  }

  async refreshFeaturedLibraryNewArrivals(
    bookLimit = 40,
    libraryLimit = 12,
    periodKey = this.getCurrentMonthInKst()
  ) {
    const results = []
    const pageSize = 100
    const maxPages = 5

    for (
      let pageNo = 1;
      pageNo <= maxPages && results.filter((result) => result.refreshed).length < libraryLimit;
      pageNo++
    ) {
      const librariesFromApi = await this.jeongbonaru.listLibraries(pageNo, pageSize, 'LOW')
      if (librariesFromApi.length === 0) break

      for (const library of librariesFromApi) {
        if (results.filter((result) => result.refreshed).length >= libraryLimit) break

        const libraryId = Number.parseInt(library.libCode ?? '0', 10)
        if (!libraryId) continue

        const exists = await db.query.libraries.findFirst({
          where: eq(libraries.id, libraryId),
          columns: { id: true },
        })
        if (!exists) continue

        results.push(await this.refreshLibraryNewArrivals(libraryId, bookLimit, periodKey))
        if (['quota', 'accounting-unavailable'].includes(results[results.length - 1].reason ?? ''))
          break
      }

      if (librariesFromApi.length < pageSize) break
      if (
        results.some((result) => ['quota', 'accounting-unavailable'].includes(result.reason ?? ''))
      )
        break
    }

    return this.summarizeLibraryNewArrivals(results, periodKey)
  }

  async refreshReservedLibraryNewArrivals(dailyLimit: number) {
    const day = this.getTodayInKst()
    const periodKey = day.slice(0, 7)
    const limit = Math.min(dailyLimit, NEW_ARRIVALS_CANDIDATE_LIMIT)
    const candidates = await db.execute(sql`
      WITH latest AS (
        SELECT library_id, max(fetched_at) AS saved_at
        FROM nearbook.library_curations
        WHERE section = 'new_arrivals'
        GROUP BY library_id
      ), ranked AS (
        SELECT l.id, latest.saved_at,
          row_number() OVER (PARTITION BY latest.saved_at IS NULL ORDER BY l.id) - 1 AS position,
          count(*) OVER (PARTITION BY latest.saved_at IS NULL) AS group_size,
          count(latest.saved_at) OVER () AS history_count
        FROM nearbook.libraries l
        LEFT JOIN latest ON latest.library_id = l.id
      )
      SELECT id FROM ranked
      ORDER BY saved_at DESC NULLS LAST,
        CASE WHEN saved_at IS NULL THEN
          -- Advance by the available slots each KST day and wrap through the untried group.
          (position + group_size - (
            (${day}::date - date '1970-01-01') * greatest(0, ${limit}::integer - history_count)
          ) % group_size) % group_size
        ELSE position END
      LIMIT ${limit}
    `)

    const results = []
    let librariesSaved = 0
    for (const { id } of candidates) {
      const result = await this.refreshLibraryNewArrivals(Number(id), 40, periodKey, 'curation_new')
      results.push(result)
      if (result.refreshed) librariesSaved++
      if (
        librariesSaved >= NEW_ARRIVALS_LIBRARY_TARGET ||
        result.reason === 'quota' ||
        result.reason === 'accounting-unavailable'
      ) break
    }

    return {
      ...this.summarizeLibraryNewArrivals(results, periodKey),
      librariesSaved,
      candidatesExamined: results.length,
      candidateLimitReached: results.length === limit,
    }
  }

  private summarizeLibraryNewArrivals(
    results: Awaited<ReturnType<HomeCurationsService['refreshLibraryNewArrivals']>>[],
    periodKey: string
  ) {
    return {
      refreshed: results.filter((result) => result.refreshed).length,
      skipped: results.filter((result) => !result.refreshed).length,
      count: results.reduce((sum, result) => sum + result.count, 0),
      reason:
        results.find((result) => ['quota', 'accounting-unavailable'].includes(result.reason ?? ''))
          ?.reason ??
        (results.length === 0 || results.every((result) => result.reason === 'empty')
          ? 'empty'
          : undefined),
      periodKey,
    }
  }

  async refreshLibraryNewArrivals(
    libraryId: number,
    limit = 40,
    periodKey = this.getCurrentMonthInKst(),
    scope: 'refresh' | 'curation_new' = 'refresh'
  ) {
    try {
      const books: NewArrivalBookItem[] = await this.jeongbonaru.getLibraryNewArrivalBooks(
        libraryId,
        limit,
        periodKey,
        'LOW',
        scope
      )
      if (books.length === 0) {
        this.logger.warn(
          `new_arrivals refresh skipped: empty response (${libraryId}, ${periodKey})`
        )
        return { refreshed: false, count: 0, libraryId, periodKey, reason: 'empty' }
      }

      await this.replaceLibrarySection(
        libraryId,
        'new_arrivals',
        periodKey,
        books.map((book, index) => ({
          libraryId,
          section: 'new_arrivals',
          periodKey,
          rank: index + 1,
          isbn: book.isbn,
          title: book.title,
          author: book.author,
          publisher: book.publisher,
          coverUrl: book.coverUrl,
          category: book.category,
          sourceDate: periodKey,
        }))
      )

      return { refreshed: true, count: books.length, libraryId, periodKey }
    } catch (err) {
      this.logger.warn(`new_arrivals refresh failed: ${libraryId}`)
      return {
        refreshed: false,
        count: 0,
        libraryId,
        periodKey,
        reason: this.refreshFailureReason(err),
      }
    }
  }

  private refreshFailureReason(error: unknown): string {
    const message = (error as { message?: string } | null)?.message
    return message === 'API_LIMIT_EXCEEDED'
      ? 'quota'
      : message === 'QUOTA_ACCOUNTING_UNAVAILABLE'
        ? 'accounting-unavailable'
        : 'upstream-or-storage'
  }

  private async findRows(section: HomeCurationSection, limit: number, periodKey?: string) {
    const targetPeriodKey = periodKey ?? (await this.findLatestPeriodKey(section))
    if (!targetPeriodKey) return []

    return db
      .select()
      .from(homeCurations)
      .where(and(eq(homeCurations.section, section), eq(homeCurations.periodKey, targetPeriodKey)))
      .orderBy(asc(homeCurations.rank))
      .limit(limit)
  }

  private async findLibraryRows(
    libraryId: number,
    section: LibraryCurationSection,
    limit: number,
    periodKey?: string
  ) {
    const targetPeriodKey = periodKey ?? (await this.findLatestLibraryPeriodKey(libraryId, section))
    if (!targetPeriodKey) return []

    return db
      .select()
      .from(libraryCurations)
      .where(
        and(
          eq(libraryCurations.libraryId, libraryId),
          eq(libraryCurations.section, section),
          eq(libraryCurations.periodKey, targetPeriodKey)
        )
      )
      .orderBy(asc(libraryCurations.rank))
      .limit(limit)
  }

  private async findLatestPeriodKey(section: HomeCurationSection) {
    const [row] = await db
      .select({ periodKey: homeCurations.periodKey })
      .from(homeCurations)
      .where(eq(homeCurations.section, section))
      .orderBy(desc(homeCurations.periodKey))
      .limit(1)

    return row?.periodKey
  }

  private async findLatestLibraryPeriodKey(libraryId: number, section: LibraryCurationSection) {
    const [row] = await db
      .select({ periodKey: libraryCurations.periodKey })
      .from(libraryCurations)
      .where(and(eq(libraryCurations.libraryId, libraryId), eq(libraryCurations.section, section)))
      .orderBy(desc(libraryCurations.periodKey))
      .limit(1)

    return row?.periodKey
  }

  private async findLatestCategoryPeriodKey(categoryCode?: string) {
    const [row] = categoryCode
      ? await db
          .select({ periodKey: categoryCurations.periodKey })
          .from(categoryCurations)
          .where(eq(categoryCurations.categoryCode, categoryCode))
          .orderBy(desc(categoryCurations.periodKey))
          .limit(1)
      : await db
          .select({ periodKey: categoryCurations.periodKey })
          .from(categoryCurations)
          .orderBy(desc(categoryCurations.periodKey))
          .limit(1)

    return row?.periodKey
  }

  private async replaceSection(
    section: HomeCurationSection,
    periodKey: string,
    rows: Array<typeof homeCurations.$inferInsert>
  ) {
    await db.transaction(async (tx) => {
      await tx
        .delete(homeCurations)
        .where(and(eq(homeCurations.section, section), eq(homeCurations.periodKey, periodKey)))

      await tx.insert(homeCurations).values(rows)
    })
  }

  private async replaceLibrarySection(
    libraryId: number,
    section: LibraryCurationSection,
    periodKey: string,
    rows: Array<typeof libraryCurations.$inferInsert>
  ) {
    await db.transaction(async (tx) => {
      await tx
        .delete(libraryCurations)
        .where(
          and(
            eq(libraryCurations.libraryId, libraryId),
            eq(libraryCurations.section, section),
            eq(libraryCurations.periodKey, periodKey)
          )
        )

      await tx.insert(libraryCurations).values(rows)
    })
  }

  private async replaceCategorySection(
    categoryCode: string,
    periodKey: string,
    rows: Array<typeof categoryCurations.$inferInsert>
  ) {
    await db.transaction(async (tx) => {
      await tx
        .delete(categoryCurations)
        .where(
          and(
            eq(categoryCurations.categoryCode, categoryCode),
            eq(categoryCurations.periodKey, periodKey)
          )
        )

      await tx.insert(categoryCurations).values(rows)
    })
  }

  private getTodayInKst() {
    return this.formatDateInKst(new Date())
  }

  private getYesterdayInKst() {
    const date = new Date()
    date.setDate(date.getDate() - 1)
    return this.formatDateInKst(date)
  }

  private getPreviousMonthInKst() {
    const date = new Date()
    date.setMonth(date.getMonth() - 1)
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Seoul',
      year: 'numeric',
      month: '2-digit',
    }).format(date)
  }

  private getCurrentMonthInKst() {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Seoul',
      year: 'numeric',
      month: '2-digit',
    }).format(new Date())
  }

  private formatDateInKst(date: Date) {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Seoul',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date)
  }
}
