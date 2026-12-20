'use client'

import { useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Search } from 'lucide-react'
import { trackEvent } from '@/lib/analytics'
import { useLocationContext } from '@/lib/use-location-context'

type Props = {
  library: { id: number; name: string; lat: number | null; lng: number | null }
}

/** 검색 결과 URL. 검색 페이지가 이미 쓰는 q 파라미터만 쓴다. */
export function librarySearchHref(query: string) {
  return `/search?${new URLSearchParams({ q: query.trim() })}`
}

/**
 * "이 도서관에서 책 찾기".
 * 검색하면 기준 위치를 이 도서관으로 바꿔 두어, 결과에서 책을 고르면
 * 책 상세의 보유 현황이 이 도서관 주변부터 확인된다(추가 외부 호출 없음).
 */
export function LibraryBookSearch({ library }: Props) {
  const router = useRouter()
  const { selectLibrary } = useLocationContext()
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
        if (hasCoords) {
          selectLibrary({ id: library.id, name: library.name, lat: library.lat as number, lng: library.lng as number })
        }
        trackEvent('library_click', {
          libraryId: String(library.id),
          action: 'book_search',
          source: 'library_detail',
        })
        router.push(librarySearchHref(query))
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
          className="h-12 min-w-0 flex-1 rounded-xl border border-gray-300 px-4 text-base focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500"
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
