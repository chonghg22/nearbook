'use client'

import { useRef, useState } from 'react'
import Link from 'next/link'
import { Check, ChevronDown, MapPin } from 'lucide-react'
import { useLocationContext } from '@/lib/use-location-context'
import { useIosApp } from '@/lib/use-ios-app'
import { validCoordinates } from '@/lib/location-state'
import { LocationModal, changeButtonClass, clearButtonClass } from '@/components/location-modal'

type Props = {
  library: { id: number; name: string; lat: number | null; lng: number | null } | undefined
  loginHref: string
}

/** 로그인 전 도서관 상세의 "내 도서관으로 설정". 이 브라우저에만 저장하고 계정 즐겨찾기와 섞지 않는다. */
export function MyLibrarySetting({ library, loginHref }: Props) {
  const { location, isSet, isLoaded, saveFailed, selectLibrary, clearLocation } =
    useLocationContext()
  const place = useIosApp() ? '이 앱' : '이 브라우저'
  const [isModalOpen, setIsModalOpen] = useState(false)
  // 설정·변경 버튼 중 지금 보이는 하나. 누른 버튼이 사라지면 새로 나온 버튼으로 초점을 옮긴다.
  const mainRef = useRef<HTMLButtonElement>(null)
  const focusMain = () => setTimeout(() => mainRef.current?.focus(), 0)

  // 기준 좌표가 없으면 설정할 수 없으므로 로그인용 등록만 남긴다.
  if (!library || !validCoordinates(library.lat, library.lng))
    return (
      <Link
        href={loginHref}
        prefetch={false}
        className="inline-flex rounded-full border px-4 py-2 text-sm"
      >
        로그인하고 알림용 도서관 등록
      </Link>
    )

  const isMine = isSet && location.mode === 'library' && location.libraryId === library.id
  const setting = (
    <div className="md:max-w-sm">
      <button
        ref={mainRef}
        type="button"
        disabled={!isLoaded}
        onClick={() => {
          const { id, name, lat, lng } = library
          if (selectLibrary({ id, name, lat: lat as number, lng: lng as number })) focusMain()
        }}
        className="flex w-full items-center justify-center gap-2 rounded-full border border-primary bg-white px-4 py-2.5 text-sm font-semibold text-primary hover:bg-primary-50 disabled:opacity-50"
      >
        <MapPin className="h-4 w-4" aria-hidden="true" />내 도서관으로 설정
      </button>
      <p className="mt-1.5 text-xs leading-5 text-muted-foreground">
        {isSet && location.mode === 'library'
          ? `지금 내 도서관은 ${location.libraryName}입니다. 누르면 이 도서관으로 바뀝니다.`
          : `로그인 없이 ${place}에 저장됩니다. 책 상세에서 이 도서관을 먼저 확인합니다.`}
      </p>
    </div>
  )

  const done = (
    <div className="md:max-w-md">
      <div className="rounded-xl border border-primary-200 bg-primary-50/50 p-4">
        <div role="status">
          <p className="flex items-center gap-1.5 font-semibold text-foreground">
            <Check className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />내 도서관으로
            설정했습니다
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            이제 책 상세에서 이 도서관의 소장 여부를 먼저 보여드립니다.
          </p>
        </div>
        <div className="mt-3 flex flex-wrap gap-2 text-sm">
          <button
            ref={mainRef}
            type="button"
            aria-haspopup="dialog"
            onClick={() => setIsModalOpen(true)}
            className={changeButtonClass}
          >
            다른 곳으로 변경 <ChevronDown className="h-3 w-3" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => {
              clearLocation()
              focusMain()
            }}
            className={clearButtonClass}
          >
            설정 해제
          </button>
        </div>
      </div>
      <p className="mt-3 text-xs leading-5 text-muted-foreground">
        {saveFailed
          ? `${place}에 저장하지 못했습니다. 화면을 새로 열면 다시 설정해야 합니다.`
          : `${place}에만 저장됩니다.`}{' '}
        찜한 책 알림도 받으려면 로그인이 필요합니다.
      </p>
      <Link
        href={loginHref}
        prefetch={false}
        className="mt-1 inline-flex py-1 text-xs font-medium text-primary underline underline-offset-2"
      >
        로그인하고 알림용 도서관 등록
      </Link>
    </div>
  )

  return (
    <>
      {isMine ? done : setting}
      <LocationModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        returnFocusRef={mainRef}
      />
    </>
  )
}
