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
}
export type ListVerdict = 'ok' | 'short' | 'unverified' | 'national' | 'duplicate'

/** Usable rows in provider order. The library ranking carries no loan counts. */
export function libraryPopularBooks(payload: JeongbonaruDocsResponse): LibraryPopularBook[] {
  const seen = new Set<string>()
  return (payload.response?.docs ?? []).flatMap(({ doc }) => {
    const isbn = doc?.isbn13?.trim()
    const title = doc?.bookname?.trim()
    if (!isbn || !/^\d{13}$/.test(isbn) || !title || seen.has(isbn)) return []
    seen.add(isbn)
    return [{ isbn, title, author: doc.authors || null, publisher: doc.publisher || null, coverUrl: doc.bookImageURL || null }]
  })
}

/** The leading ISBNs of a list, in the form every comparison uses. */
export const comparedIsbns = (isbns: Iterable<string>): ReadonlySet<string> =>
  new Set([...isbns].slice(0, COMPARED_BOOKS))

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
      if (!entry) merged.set(book.isbn, { book, lists: 1, places: place })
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
