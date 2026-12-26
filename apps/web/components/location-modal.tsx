'use client'
import { useState, useEffect, useRef, type CSSProperties } from 'react'
import { X, Locate, Map, Building2, Search, Loader2 } from 'lucide-react'
import useSWR from 'swr'
import { useLocationContext } from '@/lib/use-location-context'
import { publicApiJson } from '@/lib/public-api-client'
import { parseLibrarySearch } from '@/lib/api-contracts'
import * as Dialog from '@radix-ui/react-dialog'
import { gpsErrorMessage } from '@/lib/location-gps'
import { districtOf, locationDescription } from '@/lib/location-state'
import { useVisualViewportHeight } from '@/lib/use-visual-viewport-height'
import { LibraryChoices, RegionPicker, type RegionStep } from './region-picker'

export const changeButtonClass =
  'flex items-center gap-1 rounded-full border border-primary-200 bg-white px-3 py-1.5 font-medium text-primary hover:bg-primary-50 disabled:opacity-50'
export const clearButtonClass =
  'flex items-center rounded-full border border-border bg-white px-3 py-1.5 font-medium text-muted-foreground hover:border-gray-400 hover:text-foreground'

type Tab = 'gps' | 'region' | 'library'

const fetcher = (path: string) => publicApiJson(path, parseLibrarySearch)

interface LibrarySearchResult {
  id: number
  name: string
  address: string
  region: string
  lat: number
  lng: number
}

export function LocationModal({
  isOpen,
  onClose,
  returnFocusRef,
}: {
  isOpen: boolean
  onClose: () => void
  returnFocusRef?: React.RefObject<HTMLButtonElement | null>
}) {
  const { location, isSet, requestGps, selectDistrict, selectLibrary, clearLocation } =
    useLocationContext()
  const [activeTab, setActiveTab] = useState<Tab>('region')
  const [gpsLoading, setGpsLoading] = useState(false)
  const [gpsError, setGpsError] = useState<string | null>(null)
  const [regionStep, setRegionStep] = useState<RegionStep>({ sido: null, sigungu: null })
  const [selectError, setSelectError] = useState<string | null>(null)
  const [libraryQuery, setLibraryQuery] = useState('')
  const gpsRequestRef = useRef<AbortController | null>(null)
  const viewport = useVisualViewportHeight(isOpen)

  // 현재 모드에 맞는 탭 초기화
  useEffect(() => {
    if (isOpen) {
      setActiveTab(
        location.mode === 'library' ? 'library' : location.mode === 'gps' ? 'gps' : 'region'
      )
      setGpsError(null)
      setGpsLoading(false)
      setLibraryQuery('')
      setSelectError(null)
      const district = districtOf(location)
      setRegionStep({ sido: district?.sido ?? null, sigungu: null })
    }
    return () => {
      gpsRequestRef.current?.abort()
    }
  }, [isOpen, location])

  // 도서관 검색 (2글자 이상일 때만 호출)
  const {
    data: libraryResults,
    error: libError,
    isLoading: libLoading,
    isValidating: libValidating,
    mutate: retryLibrarySearch,
  } = useSWR<{ data: LibrarySearchResult[] }>(
    isOpen && activeTab === 'library' && libraryQuery.trim().length >= 2
      ? `/libraries?q=${encodeURIComponent(libraryQuery.trim())}&limit=10`
      : null,
    fetcher,
    { shouldRetryOnError: false }
  )

  if (!isOpen) return null

  function chooseTab(tab: Tab) {
    if (tab !== 'gps') {
      gpsRequestRef.current?.abort()
      setGpsLoading(false)
    }
    setActiveTab(tab)
  }
  async function handleGpsClick() {
    gpsRequestRef.current?.abort()
    const controller = new AbortController()
    gpsRequestRef.current = controller
    setGpsLoading(true)
    setGpsError(null)
    try {
      await requestGps(controller.signal)
      if (!controller.signal.aborted) onClose()
    } catch (error) {
      if (!controller.signal.aborted) setGpsError(gpsErrorMessage(error))
    } finally {
      if (gpsRequestRef.current === controller) setGpsLoading(false)
    }
  }

  function handleLibrarySelect(lib: { id: number; name: string; lat: number; lng: number }) {
    if (selectLibrary(lib)) onClose()
    else setSelectError('이 도서관은 위치 정보가 없어 기준으로 고를 수 없습니다.')
  }

  const TABS: { key: Tab; label: string; icon: React.ReactNode }[] = [
    { key: 'gps', label: '현재 위치', icon: <Locate className="w-4 h-4" /> },
    { key: 'region', label: '지역 선택', icon: <Map className="w-4 h-4" /> },
    { key: 'library', label: '도서관 선택', icon: <Building2 className="w-4 h-4" /> },
  ]

  return (
    <Dialog.Root
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
        <Dialog.Content
          style={{ maxHeight: viewport?.height, '--visual-viewport-bottom': `${viewport?.bottom ?? 0}px`, ...(viewport && { '--visual-viewport-center': `${viewport.center}px` }) } as CSSProperties}
          onCloseAutoFocus={(event) => {
            if (returnFocusRef?.current) {
              event.preventDefault()
              returnFocusRef.current.focus()
            }
          }}
          className="fixed inset-x-0 bottom-[var(--visual-viewport-bottom,0px)] z-50 flex max-h-[85dvh] w-full flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:inset-x-auto sm:left-1/2 sm:top-[var(--visual-viewport-center,50%)] sm:bottom-auto sm:max-w-md sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-2xl"
        >
          {/* 헤더 */}
          <div className="flex items-center justify-between px-4 py-3 border-b">
            <Dialog.Title className="font-semibold text-gray-900">
              어느 지역 도서관을 볼까요?
            </Dialog.Title>
            <Dialog.Close
              aria-label="기준 위치 선택 닫기"
              className="p-1 rounded hover:bg-gray-100"
            >
              <X className="w-5 h-5 text-gray-500" />
            </Dialog.Close>
          </div>
          {isSet ? (
            <div className="flex items-center justify-between gap-3 px-4 py-3">
              <Dialog.Description className="min-w-0 text-xs leading-5 text-gray-500 [overflow-wrap:anywhere]">
                {locationDescription(location).title}:{' '}
                <strong className="font-semibold text-gray-900">{location.label}</strong>
                <br />
                다른 곳을 고르면 바로 바뀝니다.
              </Dialog.Description>
              <button
                type="button"
                onClick={() => {
                  clearLocation()
                  onClose()
                }}
                className={`${clearButtonClass} shrink-0 text-sm`}
              >
                설정 해제
              </button>
            </div>
          ) : (
            <Dialog.Description className="px-4 py-3 text-xs leading-5 text-gray-500">
              아직 고르지 않아 {location.label} 기준으로 보여드리고 있습니다. GPS는 선택 사항입니다.
              지역이나 도서관을 직접 선택해도 됩니다.
            </Dialog.Description>
          )}
          {selectError && (
            <p role="alert" className="px-4 pb-3 text-sm text-red-600">
              {selectError}
            </p>
          )}

          {/* 탭 */}
          <div className="flex border-b" role="group" aria-label="기준 위치 선택 방법">
            {TABS.map((tab) => (
              <button
                key={tab.key}
                type="button"
                aria-pressed={activeTab === tab.key}
                onClick={() => chooseTab(tab.key)}
                className={`flex-1 flex items-center justify-center gap-1.5 py-2.5 text-sm font-medium transition-colors
                ${
                  activeTab === tab.key
                    ? 'text-primary border-b-2 border-primary'
                    : 'text-gray-500 hover:text-gray-700'
                }`}
              >
                {tab.icon}
                {tab.label}
              </button>
            ))}
          </div>

          {/* 탭 콘텐츠 */}
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
            {/* Tab 1: GPS */}
            {activeTab === 'gps' && (
              <div className="flex flex-col items-center gap-4 py-6">
                <div className="w-16 h-16 bg-primary-50 rounded-full flex items-center justify-center">
                  <Locate className="w-8 h-8 text-primary-500" />
                </div>
                <div className="text-center">
                  <p className="font-medium text-gray-900">현재 위치 사용</p>
                  <p className="text-sm text-gray-500 mt-1">
                    GPS로 가장 가까운 도서관을 자동으로 찾아드립니다
                  </p>
                </div>
                {gpsError && (
                  <p
                    role="alert"
                    className="text-sm text-red-600 text-center bg-red-50 rounded-lg px-4 py-2"
                  >
                    {gpsError}
                  </p>
                )}
                <button
                  onClick={handleGpsClick}
                  disabled={gpsLoading}
                  className="flex items-center gap-2 bg-primary text-white px-6 py-2.5 rounded-lg font-medium hover:bg-primary-700 disabled:opacity-60 transition-colors"
                >
                  {gpsLoading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" /> 위치 확인 중...
                    </>
                  ) : (
                    <>
                      <Locate className="w-4 h-4" /> 내 위치로 검색
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => chooseTab('region')}
                  className="rounded-lg border border-gray-200 px-4 py-2 text-sm font-medium text-primary hover:bg-primary-50"
                >
                  GPS 없이 지역 직접 선택
                </button>
              </div>
            )}

            {/* Tab 2: 지역 선택 */}
            {activeTab === 'region' && (
              <RegionPicker
                step={regionStep}
                onStep={setRegionStep}
                onDistrict={(sido, sigungu, center) => {
                  if (selectDistrict(sido, sigungu, center)) onClose()
                }}
                onLibrary={handleLibrarySelect}
              />
            )}

            {/* Tab 3: 도서관 직접 선택 */}
            {activeTab === 'library' && (
              <div className="flex flex-col gap-3">
                {libError && (
                  <div className="text-sm text-red-600">
                    <p role="alert">
                      도서관 검색을 불러오지 못했습니다. 검색 결과가 없다는 뜻은 아닙니다.
                    </p>
                    <button
                      type="button"
                      disabled={libValidating}
                      onClick={() => void retryLibrarySearch()}
                      className="mt-2 min-h-11 rounded-lg border border-gray-200 px-4 font-medium text-gray-900 disabled:opacity-60"
                    >
                      {libValidating ? '다시 시도 중...' : '다시 시도'}
                    </button>
                  </div>
                )}
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                  <input
                    autoFocus
                    type="text"
                    placeholder="도서관 이름으로 검색 (예: 강남, 마포)"
                    aria-label="기준 도서관 이름 검색"
                    value={libraryQuery}
                    onChange={(e) => setLibraryQuery(e.target.value)}
                    className="w-full pl-9 pr-4 py-2.5 border border-gray-200 rounded-lg text-base focus:outline-none focus:ring-2 focus:ring-primary-500"
                  />
                </div>

                {libLoading && (
                  <div className="flex justify-center py-6">
                    <Loader2 className="w-5 h-5 animate-spin text-gray-400" />
                  </div>
                )}

                {!libError &&
                  libraryResults?.data?.length === 0 &&
                  libraryQuery.trim().length >= 2 &&
                  !libLoading && (
                    <p className="text-sm text-gray-400 text-center py-4">
                      &ldquo;{libraryQuery}&rdquo;에 해당하는 도서관이 없어요
                    </p>
                  )}

                {!libError &&
                  libraryQuery.trim().length >= 2 &&
                  libraryResults?.data &&
                  libraryResults.data.length > 0 && (
                    <LibraryChoices
                      libraries={libraryResults.data}
                      onSelect={handleLibrarySelect}
                    />
                  )}

                {libraryQuery.trim().length >= 2 && !libLoading && (
                  <p className="px-2 text-xs leading-5 text-gray-500">
                    이름으로 찾습니다. 찾는 곳이 없으면 &lsquo;지역 선택&rsquo;에서 시·군·구 목록을
                    확인해 보세요.
                  </p>
                )}

                {libraryQuery.trim().length < 2 && (
                  <p className="text-sm text-gray-400 text-center py-4">
                    두 글자 이상 입력하면 검색됩니다
                  </p>
                )}
              </div>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
