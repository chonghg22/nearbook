'use client'

import { useMemo } from 'react'
import { useSearchParams } from 'next/navigation'
import { useLocationContext } from './use-location-context'
import { referenceKind } from './location-state'
import { SEARCH_LIBRARY_PARAM, readSearchLibrary } from './search-library'

/**
 * 책 상세가 쓰는 기준. 도서관 페이지에서 시작한 검색으로 들어왔으면 그 도서관을 이번에만 쓰고,
 * 아니면 저장된 내 도서관·동네(없으면 서울)를 쓴다.
 */
export function useHoldingsReference() {
  const { location: saved, isSet, isLoaded } = useLocationContext()
  const base = useSearchParams()?.get(SEARCH_LIBRARY_PARAM) ?? null
  const temporary = useMemo(() => {
    // Storage is read only after hydration. A new saved choice clears the markers, so re-read on change.
    const library = isLoaded ? readSearchLibrary(base) : null
    const isMine = isSet && saved.mode === 'library' && library?.libraryId === saved.libraryId
    return isMine ? null : library
  }, [base, isLoaded, isSet, saved])
  const location = temporary ?? saved
  return {
    location,
    isSet,
    isLoaded,
    temporary,
    /** 저장된 설정의 구분. 임시 기준은 설정으로 세지 않는다. */
    kind: referenceKind(saved, isSet),
    pinnedLabel: temporary ? '이번 검색 도서관' : location.mode === 'library' ? '내 도서관' : null,
  }
}
