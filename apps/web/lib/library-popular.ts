export type PopularBook = { isbn: string; title: string; author: string | null; coverUrl: string | null }
export type LibraryPopular = { books: PopularBook[]; cacheInfo?: { fetchedAt?: string; stale?: boolean } | undefined }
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
    return isbn && title ? [{ isbn, title, author: text(book?.author), coverUrl: text(book?.coverUrl) }] : []
  })
}

export function parseLibraryPopular(value: unknown): LibraryPopular {
  const data = libraryBasis(value)
  if (!data) return { books: [] }
  const info = data.cacheInfo as LibraryPopular['cacheInfo'] | null
  return { books: parseBooks(data.books as unknown[]), cacheInfo: info ?? undefined }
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
