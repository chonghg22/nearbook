'use client'
import { useState, useRef } from 'react'
import { MapPin, ChevronDown } from 'lucide-react'
import { useIosApp } from '@/lib/use-ios-app'
import { useLocationContext } from '@/lib/use-location-context'
import { LocationModal, changeButtonClass, clearButtonClass } from './location-modal'
import { locationDescription } from '@/lib/location-state'

type Props = {
  showDescription?: boolean
  changeButtonLabel?: string
  /** book: 안내와 설명을 책 상세에 맞춘다. */
  context?: 'home' | 'book'
  /** 이미 안내와 해제 버튼이 있는 화면에서 한 줄로만 보여준다. */
  compact?: boolean
}

export function LocationBar({
  showDescription = false,
  changeButtonLabel = '지역·도서관 변경',
  context = 'home',
  compact = false,
}: Props) {
  const { location, isSet, isLoaded, saveFailed, clearLocation } = useLocationContext()
  const place = useIosApp() ? '이 앱' : '이 브라우저'
  const [isModalOpen, setIsModalOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const description = locationDescription(location, isSet)
  const open = () => setIsModalOpen(true)

  function clear() {
    clearLocation()
    // 해제 버튼은 사라지므로 같은 자리에 새로 나오는 고르기 버튼으로 초점을 옮긴다.
    setTimeout(() => triggerRef.current?.focus(), 0)
  }

  const detail =
    location.mode === 'library'
      ? `책을 고르면 이 도서관을 먼저 확인합니다. 로그인 없이 ${place}에 저장됩니다.`
      : description.detail

  return (
    <>
      {!isLoaded ? (
        <p className="flex min-h-9 items-center gap-2 text-sm text-muted-foreground">
          <MapPin className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          저장된 기준 위치를 확인하고 있습니다.
        </p>
      ) : !isSet && !compact ? (
        <section
          aria-label="내 동네 고르기"
          className="space-y-3 rounded-xl border border-primary-200 bg-primary-50/50 p-4 text-left"
        >
          <div>
            <h3 className="flex items-center gap-1.5 font-semibold text-foreground">
              <MapPin className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />내 동네를 아직
              고르지 않았어요
            </h3>
            <p className="mt-1 text-sm text-muted-foreground">
              {context === 'book'
                ? `아래는 ${location.label} 기준 결과입니다. 내 동네를 고르면 그곳의 소장 여부를 먼저 보여드려요. 위치 권한은 없어도 됩니다.`
                : `지금은 ${location.label} 기준으로 보여드려요. 한 번 고르면 로그인 없이 ${place}에 저장됩니다.`}
            </p>
          </div>
          <button
            ref={triggerRef}
            type="button"
            aria-haspopup="dialog"
            onClick={open}
            className="flex w-full items-center justify-center rounded-lg bg-primary px-5 py-2.5 text-sm font-medium text-white hover:bg-primary-700"
          >
            내 동네·도서관 고르기
          </button>
        </section>
      ) : (
        <div className="space-y-1.5 text-left text-sm text-muted-foreground">
          <div className="flex items-start gap-2">
            <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {description.title}:{' '}
              <span className="font-semibold text-foreground">{description.label}</span>
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              ref={triggerRef}
              type="button"
              aria-haspopup="dialog"
              onClick={open}
              className={changeButtonClass}
            >
              {changeButtonLabel} <ChevronDown className="h-3 w-3" aria-hidden="true" />
            </button>
            {isSet && !compact && (
              <button type="button" onClick={clear} className={clearButtonClass}>
                설정 해제
              </button>
            )}
          </div>
          {showDescription && !(context === 'book' && location.mode === 'library') && (
            <p className="text-xs leading-5">{detail}</p>
          )}
          {saveFailed && !compact && (
            <p role="status" className="text-xs leading-5 text-amber-700">
              {place}에 저장하지 못했습니다. 화면을 새로 열면 다시 골라야 합니다.
            </p>
          )}
        </div>
      )}

      <LocationModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        returnFocusRef={triggerRef}
      />
    </>
  )
}
