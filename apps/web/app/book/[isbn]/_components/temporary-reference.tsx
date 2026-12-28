'use client'

import Link from 'next/link'
import { MapPin } from 'lucide-react'
import { useLocationContext } from '@/lib/use-location-context'
import type { LibraryLocation } from '@/lib/location-state'
import { changeButtonClass } from '@/components/location-modal'

/** 다른 도서관 페이지에서 시작한 검색으로 들어온 책. 저장된 내 도서관은 그대로라는 점을 함께 알린다. */
export function TemporaryReference({ isbn, library }: { isbn: string; library: LibraryLocation }) {
  const { location, isSet, selectLibrary } = useLocationContext()
  return (
    <div className="space-y-1.5 text-sm text-muted-foreground">
      <p className="flex items-start gap-2">
        <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
        <span className="min-w-0 [overflow-wrap:anywhere]">
          이번 검색 도서관:{' '}
          <span className="font-semibold text-foreground">{library.libraryName}</span>
        </span>
      </p>
      <div className="flex flex-wrap gap-2">
        {isSet ? (
          <Link
            href={`/book/${isbn}`}
            replace
            scroll={false}
            prefetch={false}
            // Only the marker in the URL changes; the server would render the same book again. Skipping that
            // request also avoids a React bug that sometimes never shows the response, losing the first click.
            onNavigate={(event) => {
              event.preventDefault()
              window.history.replaceState(null, '', `/book/${isbn}`)
            }}
            className={changeButtonClass}
          >
            {location.mode === 'library' ? '내 도서관' : '내 동네'} 기준으로 보기
          </Link>
        ) : (
          <button
            type="button"
            onClick={() =>
              selectLibrary({
                id: library.libraryId,
                name: library.libraryName,
                lat: library.lat,
                lng: library.lng,
              })
            }
            className={changeButtonClass}
          >
            내 도서관으로 설정
          </button>
        )}
      </div>
      <p className="text-xs leading-5">
        이 도서관 페이지에서 검색해 이번에만 기준으로 씁니다.
        {isSet && ` 저장된 설정(${location.label})은 그대로입니다.`}
      </p>
    </div>
  )
}
