import type { SearchBook } from '@nearbook/shared-types'

/**
 * The notice is shown only when the API positively reported zero exact matches.
 * Older APIs (field absent), ISBN lookups and empty results keep the old view.
 */
export function showNoExactNotice(args: {
  total: number
  exactMatchTotal: number | undefined
  searchType: string
}): boolean {
  return args.total > 0 && args.exactMatchTotal === 0 && args.searchType !== 'isbn'
}

/** People often type "title author"; dropping the last word retries with the title only. */
export function titleOnlyQuery(query: string): string | null {
  const words = query.trim().split(/\s+/).filter(Boolean)
  return words.length >= 2 ? words.slice(0, -1).join(' ') : null
}

export function nationalLibrarySearchUrl(query: string): string {
  return `https://www.nl.go.kr/NL/contents/search.do?${new URLSearchParams({ kwd: query.trim() })}`
}

/**
 * Index of the first "similar" (not every token matched) item when every later
 * item is also similar, i.e. the page is ordered exact-first. Interleaved
 * popular/recent orders and responses without flags get no divider (-1).
 */
export function similarDividerIndex(items: Pick<SearchBook, 'exactMatch'>[]): number {
  const first = items.findIndex((item) => item.exactMatch === false)
  if (first < 0) return -1
  return items.slice(first).every((item) => item.exactMatch === false) ? first : -1
}

/** Analytics fields describing exact-match state; null means the API did not say. */
export function exactMatchAnalytics(total: number, exactMatchTotal: number | undefined) {
  return {
    exactMatchTotal: exactMatchTotal ?? null,
    hasExactMatch: exactMatchTotal === undefined ? null : exactMatchTotal > 0,
    noExactNotice: total > 0 && exactMatchTotal === 0,
  }
}
