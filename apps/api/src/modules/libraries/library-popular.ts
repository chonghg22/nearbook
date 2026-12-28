import type { JeongbonaruDocsResponse } from '../jeongbonaru/jeongbonaru.types'

/** How many leading books are compared when deciding whether two rankings are the same list. */
export const COMPARED_BOOKS = 20
/** Fewer books than this is not shown as a ranking. */
export const MIN_BOOKS = 5
/**
 * Share of the compared books two lists must have in common to count as the same list. Below 1 because
 * the same nationwide ranking read on different days already differs by a book or two.
 */
export const SAME_LIST_RATIO = 0.8
/** A list is shown only after this many other libraries' lists exist to compare it with. */
export const MIN_PEERS = 2

export type LibraryPopularBook = {
  isbn: string
  title: string
  author: string | null
  publisher: string | null
  coverUrl: string | null
  /** The provider's place, shared by books borrowed equally often. Null in merged lists. */
  rank: number | null
}
export type ListVerdict = 'ok' | 'short' | 'unverified' | 'national' | 'duplicate'

/** The manual documents text only, but JSON made from it may turn an all-digit ISBN or title into a number. */
function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : ''
}

const isIsbn = (value: string) => /^\d{13}$/.test(value)

/** Usable rows in provider order; anything unreadable is dropped. The library ranking carries no loan counts. */
export function libraryPopularBooks(payload: JeongbonaruDocsResponse): LibraryPopularBook[] {
  const seen = new Set<string>()
  const docs: unknown = payload.response?.docs
  return (Array.isArray(docs) ? docs : []).flatMap((entry: { doc?: Record<string, unknown> | null } | null) => {
    const doc = entry?.doc
    const isbn = text(doc?.isbn13)
    const title = text(doc?.bookname)
    if (!isIsbn(isbn) || !title || seen.has(isbn)) return []
    seen.add(isbn)
    const cover = text(doc?.bookImageURL)
    const rank = Number(text(doc?.ranking))
    return [{
      isbn, title, author: text(doc?.authors) || null, publisher: text(doc?.publisher) || null,
      coverUrl: /^https?:\/\//i.test(cover) ? cover : null,
      rank: Number.isInteger(rank) && rank > 0 ? rank : null,
    }]
  })
}

export type RankingPeriod = { from: string; to: string | null }

function date(value: unknown): string | null {
  const day = text(value)
  // Date.parse accepts 02-30 in some engines, so compare what comes back.
  const time = /^\d{4}-\d{2}-\d{2}$/.test(day) ? Date.parse(`${day}T00:00:00Z`) : NaN
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === day ? day : null
}

/** The loan period the provider says it used, which is not always the one it was asked for. */
export function rankingPeriod(payload: JeongbonaruDocsResponse): RankingPeriod | null {
  const from = date(payload.response?.request?.startDt)
  const to = date(payload.response?.request?.endDt)
  return from && !(to && to < from) ? { from, to } : null
}

/** The same day `months` months before `now` in Korea, or the last day of a shorter month. */
export function kstMonthsAgo(months: number, now: Date): string {
  const today = new Date(now.getTime() + 9 * 60 * 60 * 1000)
  const [year, month] = [today.getUTCFullYear(), today.getUTCMonth() - months]
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  return new Date(Date.UTC(year, month, Math.min(today.getUTCDate(), lastDay))).toISOString().slice(0, 10)
}

/** The leading ISBNs of a list, in the form every comparison uses. */
export const comparedIsbns = (isbns: Iterable<string>): ReadonlySet<string> =>
  new Set([...isbns].map((isbn) => isbn.trim()).filter(isIsbn).slice(0, COMPARED_BOOKS))

export function isSameList(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  const needed = Math.ceil(Math.max(a.size, b.size) * SAME_LIST_RATIO)
  if (!needed || Math.min(a.size, b.size) < needed) return false
  // Compared against every stored library, so give up as soon as too many books differ.
  let differing = a.size - needed
  for (const isbn of a) if (!b.has(isbn) && --differing < 0) return false
  return true
}

/**
 * Whether a list may be shown as this library's own ranking. A provider that ignores `libCode` answers
 * every library with one list, which is what this catches. Without enough to compare against it stays hidden.
 */
export function judgeList(
  list: ReadonlySet<string>, national: ReadonlySet<string>, peers: Iterable<ReadonlySet<string>>,
): ListVerdict {
  if (list.size < MIN_BOOKS) return 'short'
  if (isSameList(list, national)) return 'national'
  let compared = 0
  for (const peer of peers) {
    if (peer.size < MIN_BOOKS) continue
    if (isSameList(list, peer)) return 'duplicate'
    compared++
  }
  return national.size < MIN_BOOKS || compared < MIN_PEERS ? 'unverified' : 'ok'
}

/** Merge several libraries' own rankings: books on more lists first, then the better average place. */
export function mergeRankings(lists: LibraryPopularBook[][], limit: number): LibraryPopularBook[] {
  const merged = new Map<string, { book: LibraryPopularBook; lists: number; places: number }>()
  for (const list of lists) {
    list.forEach((book, place) => {
      const entry = merged.get(book.isbn)
      if (!entry) merged.set(book.isbn, { book: { ...book, rank: null }, lists: 1, places: place })
      else {
        entry.lists++
        entry.places += place
      }
    })
  }
  return [...merged.values()]
    .sort((a, b) => b.lists - a.lists || a.places / a.lists - b.places / b.lists)
    .slice(0, Math.max(0, limit))
    .map(({ book }) => book)
}
