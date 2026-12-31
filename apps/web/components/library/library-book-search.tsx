'use client'

import { useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Search } from 'lucide-react'
import { trackEvent } from '@/lib/analytics'
import { markDirectSearch } from '@/lib/direct-search'
import { useLocationContext } from '@/lib/use-location-context'
import { libraryLocation } from '@/lib/location-state'
import { SEARCH_LIBRARY_PARAM, rememberSearchLibrary } from '@/lib/search-library'

type Props = {
  library: { id: number; name: string; lat: number | null; lng: number | null }
}

/** 검색 결과 URL. base는 이번 검색에만 쓰는 임시 기준의 표식이다. */
export function librarySearchHref(query: string, base?: string) {
  return `/search?${new URLSearchParams({ q: query.trim(), ...(base && { [SEARCH_LIBRARY_PARAM]: base }) })}`
}

/**
 * "이 도서관에서 책 찾기".
 * 이 검색 결과에서 고른 책은 이 도서관을 임시 기준으로 확인한다(추가 외부 호출 없음).
 * 저장된 내 도서관은 바꾸지 않는다.
 */
export function LibraryBookSearch({ library }: Props) {
  const router = useRouter()
  const { location, isSet } = useLocationContext()
  const [value, setValue] = useState('')
  const composing = useRef(false)
  const hasCoords = typeof library.lat === 'number' && typeof library.lng === 'number'

  return (
    <form
      role="search"
      aria-label={`${library.name}에서 책 찾기`}
      className="w-full"
      onSubmit={(event) => {
        event.preventDefault()
        if (composing.current) return
        const query = value.trim()
        if (!query) return
        const reference = hasCoords
          ? libraryLocation({ id: library.id, name: library.name, lat: library.lat as number, lng: library.lng as number })
          : null
        const isMine = isSet && location.mode === 'library' && location.libraryId === library.id
        const base = reference && !isMine ? rememberSearchLibrary(reference) : undefined
        trackEvent('library_click', {
          libraryId: String(library.id),
          action: 'book_search',
          source: 'library_detail',
        })
        markDirectSearch(query)
        router.push(librarySearchHref(query, base))
      }}
    >
      <label htmlFor="library-book-search" className="mb-1.5 block text-sm font-semibold text-foreground">
        이 도서관에서 책 찾기
      </label>
      <div className="flex min-w-0 gap-2">
        <input
          id="library-book-search"
          type="search"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder="책 제목이나 저자"
          enterKeyHint="search"
          className="h-12 min-w-0 flex-1 rounded-xl border border-control px-4 text-base focus:border-primary-550 focus:outline-none focus:ring-2 focus:ring-primary-550"
          onCompositionStart={() => { composing.current = true }}
          onCompositionEnd={() => { composing.current = false }}
        />
        <button
          type="submit"
          aria-label="검색"
          className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-primary text-white transition-colors hover:bg-primary-700"
        >
          <Search className="h-5 w-5" strokeWidth={2.5} />
        </button>
      </div>
      <p className="mt-1.5 text-xs leading-5 text-muted-foreground">
        {hasCoords
          ? `책을 고르면 ${library.name} 기준으로 가까운 도서관 소장 여부를 확인합니다.`
          : '책을 고르면 가까운 도서관 소장 여부를 확인할 수 있습니다.'}
      </p>
    </form>
  )
}
