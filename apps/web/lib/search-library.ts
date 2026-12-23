import { libraryLocation, type LibraryLocation } from './location-state'

/**
 * 도서관 페이지에서 시작한 검색에만 쓰는 임시 기준. 저장된 내 도서관은 건드리지 않는다.
 * 주소에는 뜻이 없는 짧은 표식(base)만 싣고 도서관 정보는 이 브라우저에만 둔다.
 * 그래서 새 탭으로 연 책에도 적용되고, 주소를 받은 다른 사람에게는 적용되지 않는다.
 */
export const SEARCH_LIBRARY_STORAGE_KEY = 'nearbook_search_library'
export const SEARCH_LIBRARY_PARAM = 'base'
const MAX_ENTRIES = 20

type Entry = { key: string; library: LibraryLocation }
/** Storage may be unavailable; in-app navigation still works from memory. */
let memory: Entry[] = []

function load(): Entry[] {
  try {
    const rows: unknown = JSON.parse(localStorage.getItem(SEARCH_LIBRARY_STORAGE_KEY) ?? '[]')
    if (!Array.isArray(rows)) return memory
    const stored = rows.flatMap((row): Entry[] => {
      const saved = row?.library
      const library =
        saved && libraryLocation({ ...saved, id: saved.libraryId, name: saved.libraryName })
      return library && typeof row.key === 'string' ? [{ key: row.key, library }] : []
    })
    return [...memory, ...stored.filter((row) => !memory.some(({ key }) => key === row.key))]
  } catch {
    return memory
  }
}

function save(entries: Entry[]) {
  memory = entries
  try {
    if (entries.length) localStorage.setItem(SEARCH_LIBRARY_STORAGE_KEY, JSON.stringify(entries))
    else localStorage.removeItem(SEARCH_LIBRARY_STORAGE_KEY)
  } catch {
    // Memory is enough for this visit.
  }
}

/** @returns the marker for the search URL */
export function rememberSearchLibrary(library: LibraryLocation): string {
  const entries = load()
  const key =
    entries.find((row) => row.library.libraryId === library.libraryId)?.key ??
    Math.random().toString(36).slice(2, 10)
  save([{ key, library }, ...entries.filter((row) => row.key !== key)].slice(0, MAX_ENTRIES))
  return key
}

export function readSearchLibrary(key: string | null | undefined): LibraryLocation | null {
  return key ? (load().find((row) => row.key === key)?.library ?? null) : null
}

/** An explicit new choice ends every temporary reference. */
export function forgetSearchLibraries() {
  save([])
}
