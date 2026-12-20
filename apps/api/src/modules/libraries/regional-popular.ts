import type { CachedResponse } from '../jeongbonaru/provider-cache.service'
import type { JeongbonaruDocsResponse } from '../jeongbonaru/jeongbonaru.types'

/** 각 도서관 캐시 목록에서 상위 몇 위까지를 지역 집계에 쓰는지. */
export const REGIONAL_TOP_PER_LIBRARY = 50

export type RegionalPopularBook = {
  isbn: string
  title: string
  author: string | null
  publisher: string | null
  coverUrl: string | null
  /** 이 책이 상위 목록에 있는 같은 지역 도서관 수 */
  libraryCount: number
  loanCount: number
}

/**
 * 같은 지역 도서관들의 이미 캐시된 인기 대출 목록(loanItemSrch)을 ISBN 기준으로 합친다.
 * 많은 도서관에 공통으로 오른 책이 먼저 오고, 같으면 대출 건수 합이 큰 책이 먼저 온다.
 */
export function aggregateRegionalPopular(
  payloads: Array<CachedResponse<JeongbonaruDocsResponse>>,
  limit: number,
): RegionalPopularBook[] {
  const byIsbn = new Map<string, RegionalPopularBook & { bestRank: number }>()
  for (const payload of payloads) {
    const seen = new Set<string>()
    const docs = payload.response?.docs ?? []
    docs.slice(0, REGIONAL_TOP_PER_LIBRARY).forEach(({ doc }, rank) => {
      const isbn = doc?.isbn13?.trim()
      const title = doc?.bookname?.trim()
      if (!isbn || !title || seen.has(isbn)) return
      seen.add(isbn)
      const loanCount = Number(doc.loan_count ?? 0) || 0
      const current = byIsbn.get(isbn)
      if (current) {
        current.libraryCount += 1
        current.loanCount += loanCount
        current.bestRank = Math.min(current.bestRank, rank)
        if (!current.coverUrl && doc.bookImageURL) current.coverUrl = doc.bookImageURL
        return
      }
      byIsbn.set(isbn, {
        isbn,
        title,
        author: doc.authors ?? null,
        publisher: doc.publisher ?? null,
        coverUrl: doc.bookImageURL || null,
        libraryCount: 1,
        loanCount,
        bestRank: rank,
      })
    })
  }
  return [...byIsbn.values()]
    .sort((a, b) => b.libraryCount - a.libraryCount || b.loanCount - a.loanCount || a.bestRank - b.bestRank)
    .slice(0, Math.max(0, limit))
    .map((book) => ({
      isbn: book.isbn,
      title: book.title,
      author: book.author,
      publisher: book.publisher,
      coverUrl: book.coverUrl,
      libraryCount: book.libraryCount,
      loanCount: book.loanCount,
    }))
}

/** 가장 최근 캐시 시각(ISO). 없으면 null. */
export function latestFetchedAt(payloads: Array<CachedResponse<unknown>>): string | null {
  const times = payloads.map((p) => p.cacheInfo?.fetchedAt).filter((t): t is string => Boolean(t)).sort()
  return times.length ? times[times.length - 1] : null
}
