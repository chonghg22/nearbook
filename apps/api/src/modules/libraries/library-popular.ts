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
    return [{
      isbn, title, author: text(doc?.authors) || null, publisher: text(doc?.publisher) || null,
      coverUrl: /^https?:\/\//i.test(cover) ? cover : null,
    }]
  })
}

/** Lower-cased letters and digits only, without the words that say who runs the library. */
const coreName = (name: string) => name.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
  .replace(/(특별자치|특별|광역)?[시도]립|[구군]립|공립|특별자치[시도]|(특별|광역)시|교육(지원)?청/g, '')

/**
 * Whether the provider's library name means the library that was asked for. Our names come from the same
 * provider, so they normally match exactly. Spacing, brackets, "시립" and a longer or shorter form are allowed.
 */
export function isSameLibraryName(answered: unknown, expected: string): boolean {
  const forms = (name: string) => [coreName(name), coreName(name.replace(/[([（［].*?[)\]）］]/g, ''))].filter(Boolean)
  // "도서관" alone, or one letter more, is part of too many names to count as a shorter form.
  const within = (part: string, whole: string) => part.replace('도서관', '').length > 1 && whole.includes(part)
  return forms(text(answered)).some((a) => forms(expected).some((b) => a === b || within(a, b) || within(b, a)))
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
