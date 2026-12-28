export type PopularBook = {
  isbn: string; title: string; author: string | null; coverUrl: string | null
  /** 정보나루가 준 순위. 같은 순위인 책은 번호가 같다. 여러 도서관을 합친 목록에는 없다. */
  rank: number | null
}
export type RankingPeriod = { from: string; to: string | null }
export type LibraryPopular = { books: PopularBook[]; period: RankingPeriod | null; cacheInfo?: { fetchedAt?: string; stale?: boolean } | undefined }
export type RegionalPopular = { regionLabel: string; libraryCount: number; fetchedAt: string | null; books: PopularBook[] }

const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null)

/**
 * `basis: 'library'`가 없는 응답은 버린다. 예전 API는 같은 주소에서 전국 순위를 도서관·지역 순위라고 답했으므로,
 * 웹과 API가 따로 배포되거나 되돌려져도 그 목록이 화면에 나오지 않게 한다.
 */
function libraryBasis(value: unknown): Record<string, unknown> | null {
  const data = value as Record<string, unknown> | null
  return data && typeof data === 'object' && data.basis === 'library' && Array.isArray(data.books) ? data : null
}

function parseBooks(rows: unknown[]): PopularBook[] {
  return rows.flatMap((row) => {
    const book = row as Record<string, unknown> | null
    const isbn = text(book?.isbn)
    const title = text(book?.title)
    return isbn && title ? [{ isbn, title, author: text(book?.author), coverUrl: text(book?.coverUrl), rank: Number.isInteger(book?.rank) ? Number(book?.rank) : null }] : []
  })
}

const day = (value: unknown) => /^(\d{4})-(\d{2})-(\d{2})$/.exec(text(value) ?? '')?.slice(1).map(Number)

function parsePeriod(value: unknown): RankingPeriod | null {
  const period = value as Record<string, unknown> | null | undefined
  return day(period?.from) ? { from: text(period?.from)!, to: day(period?.to) ? text(period?.to) : null } : null
}

/** "2026년 9월 28일부터 12월 27일까지". 정보나루가 알려 준 기간이 없으면 null. */
export function describePeriod(period: RankingPeriod | null): string | null {
  const from = day(period?.from)
  if (!from) return null
  const to = day(period?.to)
  const start = `${from[0]}년 ${from[1]}월 ${from[2]}일부터`
  return to ? `${start} ${to[0] === from[0] ? '' : `${to[0]}년 `}${to[1]}월 ${to[2]}일까지` : start
}

/**
 * 화면에 적을 순위 번호. 권차를 묶으면 정보나루 번호가 띄엄띄엄해지므로 보이는 목록에서 다시 매기고,
 * 순위가 같은 책은 같은 번호를 쓴다(1, 2, 2, 4). 모두 같은 순위면 번호가 뜻이 없어 null이다.
 */
export function placeNumbers(books: Array<{ rank: number | null }>): number[] | null {
  const places: number[] = []
  books.forEach((book, i) => {
    const tied = i > 0 && book.rank !== null && book.rank === books[i - 1]!.rank
    places.push(tied ? places[i - 1]! : i + 1)
  })
  return places.length > 1 && places.every((place) => place === 1) ? null : places
}

export function parseLibraryPopular(value: unknown): LibraryPopular {
  const data = libraryBasis(value)
  if (!data) return { books: [], period: null }
  const info = data.cacheInfo as LibraryPopular['cacheInfo'] | null
  return { books: parseBooks(data.books as unknown[]), period: parsePeriod(data.period), cacheInfo: info ?? undefined }
}

/** 보여줄 지역 순위가 없으면 null. */
export function parseRegionalPopular(value: unknown): RegionalPopular | null {
  const data = libraryBasis(value)
  const regionLabel = text(data?.regionLabel)
  if (!data || data.scope !== 'sigungu' || !regionLabel) return null
  const books = parseBooks(data.books as unknown[])
  return books.length
    ? { regionLabel, libraryCount: Number(data.libraryCount) || 0, fetchedAt: text(data.fetchedAt), books }
    : null
}
