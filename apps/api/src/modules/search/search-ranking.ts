import {
  authorNames,
  normalizeSearchText,
  searchEditionLabels,
  type SearchType,
} from '@nearbook/shared-types'

interface RankedBook {
  isbn: string
  title: string
  author?: string
  publisher?: string
}

export function bookMatchRank(book: RankedBook, query: string, type: SearchType): number {
  const q = normalizeSearchText(query)
  const match = (value: string) => {
    const normalized = normalizeSearchText(value)
    return normalized === q ? 0 : normalized.includes(q) ? 1 : 2
  }
  if (type === 'isbn') return 0
  if (type === 'author') return match(authorNames(book.author ?? ''))
  if (type === 'publisher') return match(book.publisher ?? '')
  const title = match(book.title)
  // Exact title, whole phrase, then partial token matches; never rerank just one page.
  const penalty =
    !searchEditionLabels(query).length && searchEditionLabels(book.title).length ? 1 : 0
  if (title < 2) return title * 2 + penalty
  if (type === 'title') return 4
  const author = match(authorNames(book.author ?? ''))
  if (author < 2) return 4 + author
  const publisher = match(book.publisher ?? '')
  return publisher < 2 ? 6 + publisher : 8
}

/** Normalized whitespace-separated query tokens; punctuation-only tokens are dropped. */
export function searchQueryTokens(query: string): string[] {
  return [
    ...new Set(
      query
        .normalize('NFKC')
        .split(/\s+/)
        .map(normalizeSearchText)
        .filter(Boolean)
    ),
  ]
}

/**
 * "Exact" for the no-exact-match notice: every query token appears (space and
 * punctuation insensitive) in one of the fields this search type covers. A
 * result that matches only some tokens is a "similar" book, not the one asked for.
 */
export function matchesAllQueryTokens(book: RankedBook, query: string, type: SearchType): boolean {
  if (type === 'isbn') return true
  const tokens = searchQueryTokens(query)
  if (!tokens.length) return false
  const fields = (
    type === 'title'
      ? [book.title]
      : type === 'author'
        ? [authorNames(book.author ?? '')]
        : type === 'publisher'
          ? [book.publisher ?? '']
          : [book.title, authorNames(book.author ?? ''), book.publisher ?? '']
  ).map(normalizeSearchText)
  return tokens.every((token) => fields.some((field) => field.includes(token)))
}
