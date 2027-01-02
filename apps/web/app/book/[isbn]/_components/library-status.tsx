'use client'

import { useEffect, useRef, useState } from 'react'
import { useHoldingsReference } from '@/lib/use-holdings-reference'
import { LocationBar } from '@/components/location-bar'
import { Loader2 } from 'lucide-react'
import { HOLDINGS_CHECK_HEADER } from '@nearbook/shared-types'
import { trackEvent } from '@/lib/analytics'
import { publicApiJson } from '@/lib/public-api-client'
import { parseHoldings } from '@/lib/holdings-data.mjs'
import { HoldingCard, HoldingsView } from './holdings-view'
import { TemporaryReference } from './temporary-reference'
import { usePublishHoldings } from './my-holdings-summary'
import type { LinkedHolding, LinkedHoldingsResult } from '@/lib/library-links.mjs'
import { HOLDING_RADII, nextHoldingRadius, type HoldingRadius } from '@/lib/holdings-alternatives'
import { HoldingsAlternatives } from './holdings-alternatives'
import { markUsefulAction } from '@/lib/pwa-install-eligibility'
import { holdingsOutcome, requestFailure } from '@/lib/analytics-events'
import { markOpenedBook, useOpenedByPerson } from '@/lib/opened-books'

/** 읍·면이 넓은 시·군에서는 5km 안에 한두 곳뿐인 경우가 많다. 이때 반경을 넓히는 길을 바로 보여준다. */
const FEW_LIBRARIES = 2

interface Props {
  isbn: string
  bookTitle?: string
}

export function LibraryStatus({ isbn, bookTitle }: Props) {
  const { location, isSet, isLoaded, temporary, pinnedLabel, kind } = useHoldingsReference()
  const libraryId = location.mode === 'library' ? location.libraryId : null
  /** Opened by a person. Otherwise only stored answers are read until they press the check button. */
  const asked = useOpenedByPerson(isbn)
  const [result, setResult] = useState<LinkedHoldingsResult | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [hasError, setHasError] = useState(false)
  const [retryCount, setRetryCount] = useState(0)
  const [now, setNow] = useState(Date.now)
  const referenceKey = `${isbn}:${JSON.stringify(location)}`
  const [radiusChoice, setRadiusChoice] = useState<{ key: string; km: HoldingRadius }>({
    key: referenceKey,
    km: 5,
  })
  const radiusKm = radiusChoice.key === referenceKey ? radiusChoice.km : 5
  const requestKey = `${referenceKey}:${radiusKm}:${retryCount}:${asked}`
  const [resolvedKey, setResolvedKey] = useState('')
  const [resultRequestId, setResultRequestId] = useState('')
  const lastViewId = useRef('')
  const pinnedRef = useRef<HTMLDivElement>(null)
  const resultsRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    setRadiusChoice((previous) =>
      previous.key === referenceKey ? previous : { key: referenceKey, km: 5 }
    )
  }, [referenceKey])

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    if (!isLoaded) return
    const controller = new AbortController()
    const started = Date.now()
    const requestId = `holdings_${started}_${Math.random().toString(36).slice(2)}`
    let active = true
    setIsLoading(true)
    setHasError(false)
    setResult(null)
    void publicApiJson(
      `/books/${encodeURIComponent(isbn)}/holdings?lat=${location.lat}&lng=${location.lng}&radius=${radiusKm}${libraryId === null ? '' : `&libraryId=${libraryId}`}`,
      parseHoldings,
      { timeoutMs: 15000, signal: controller.signal, ...(asked && { headers: { [HOLDINGS_CHECK_HEADER]: '1' } }) }
    )
      .then((next) => {
        if (!active) return
        setResult(next)
        setResultRequestId(requestId)
        if (next.holdings.checkedCount > 0) markUsefulAction()
        setNow(Date.now())
        trackEvent('holdings_request_completed', {
          ...holdingsOutcome(next, asked),
          isbn,
          requestId,
          radiusKm,
          scope: 'nearby',
          referenceKind: kind,
          durationMs: Math.max(0, Date.now() - started),
        })
      })
      .catch((cause) => {
        if (!active) return
        setHasError(true)
        trackEvent('holdings_request_failed', {
          ...requestFailure(cause),
          isbn,
          requestId,
          radiusKm,
          scope: 'nearby',
          referenceKind: kind,
          durationMs: Math.max(0, Date.now() - started),
        })
      })
      .finally(() => {
        if (active) {
          setResolvedKey(requestKey)
          setIsLoading(false)
        }
      })
    return () => {
      active = false
      controller.abort()
    }
  }, [isbn, location.lat, location.lng, libraryId, isLoaded, radiusKm, retryCount, requestKey, kind, asked])

  const loading = !isLoaded || isLoading || resolvedKey !== requestKey
  // Nobody has asked about these libraries yet. Not the same as asking and getting no answer.
  const unchecked = !asked && !loading && !hasError && !!result && result.holdings.unknownCount > 0
  useEffect(() => {
    if (loading || hasError || !result || (unchecked && result.holdings.checkedCount === 0) || lastViewId.current === resultRequestId) return
    lastViewId.current = resultRequestId
    trackEvent('library_status_view', {
      isbn,
      requestId: resultRequestId,
      radiusKm,
      scope: 'nearby',
      libraryCount: result.holdings.heldCount,
      ...holdingsOutcome(result),
    })
  }, [loading, hasError, result, resultRequestId, isbn, radiusKm, unchecked])
  const current = result ? parseHoldings(result, now) : null
  usePublishHoldings(loading ? 'loading' : hasError ? 'error' : 'ready', loading ? null : result, unchecked)
  // The pressed button goes away while checking, so focus waits where its answer will appear.
  const retry = (answer: HTMLElement | null) => {
    answer?.focus({ preventScroll: true })
    markOpenedBook(isbn)
    setRetryCount((count) => count + 1)
  }
  // 답에 내 도서관이 없으면(예: 도서관 번호를 모르는 이전 API) 없음으로 보지 않고 확인 불가로 보여준다.
  const mine: LinkedHolding | null =
    loading || hasError || !current || location.mode !== 'library'
      ? null
      : (current.libraries.find((lib) => lib.id === location.libraryId) ?? {
          id: location.libraryId,
          name: location.libraryName,
          lat: location.lat,
          lng: location.lng,
          homepage: null,
          status: 'unknown',
          hasBook: null,
          loanAvailable: null,
          checkedAt: null,
          lastAttemptAt: new Date(now).toISOString(),
          source: 'jeongbonaru:bookExist',
          stale: false,
        })
  const hasAlternatives = !loading && !unchecked && (hasError || current?.holdings.availableCount === 0)
  const nearbyCount = loading || hasError ? null : (current?.holdings.nearbyCount ?? null)
  const widerRadius = nextHoldingRadius(radiusKm)
  const changeRadius = (km: HoldingRadius) => {
    if (loading || radiusKm === km) return
    setRadiusChoice({ key: referenceKey, km })
  }
  return (
    <section id="library-holdings" className="scroll-mt-20">
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-lg font-bold text-foreground">📚 주변 도서관 보유 현황</h2>
        {loading && <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />}
      </div>
      <div className="mb-4">
        {temporary ? (
          <TemporaryReference isbn={isbn} library={temporary} />
        ) : (
          <LocationBar context="book" showDescription />
        )}
      </div>
      {pinnedLabel && (
        <div ref={pinnedRef} tabIndex={-1} role="group" aria-label={`${pinnedLabel} 확인 결과`} className="outline-none">
          {mine && (
            <HoldingCard
              isbn={isbn}
              requestId={resultRequestId}
              library={mine}
              unchecked={unchecked}
              pinned={{ label: pinnedLabel, onRetry: () => retry(pinnedRef.current) }}
            />
          )}
        </div>
      )}
      {isLoaded && pinnedLabel && (
        <h3 className={`mb-3 font-semibold text-foreground ${mine ? 'mt-8' : 'mt-6'}`}>
          주변의 다른 도서관
        </h3>
      )}
      {isLoaded && !isSet && !temporary && (
        <h3 className="mb-3 mt-8 font-semibold text-foreground">{location.label} 기준 결과</h3>
      )}
      <fieldset className="mb-4" disabled={loading}>
        <legend className="mb-2 text-sm font-medium">조회 반경</legend>
        <div className="flex flex-wrap gap-2">
          {HOLDING_RADII.map((km) => (
            <button
              key={km}
              type="button"
              aria-pressed={radiusKm === km}
              onClick={() => changeRadius(km)}
              className={`min-h-11 rounded-full border px-4 py-2 text-sm disabled:opacity-50 ${radiusKm === km ? 'border-primary bg-primary text-white' : 'border-border bg-white text-foreground'}`}
            >
              {km}km
            </button>
          ))}
        </div>
      </fieldset>
      <p className="mb-4 text-xs text-muted-foreground">
        기준점 반경 {radiusKm}km 내 최대 30곳을 후보로 찾고, 소장 후보를 우선해 최대 10곳의 상태를
        확인합니다. 반경은 선택했을 때만 바뀝니다.
      </p>
      {nearbyCount !== null && nearbyCount > 0 && nearbyCount <= FEW_LIBRARIES && widerRadius && (
        <div className="mb-4 rounded-lg bg-canvas-subtle p-3 text-sm text-muted-foreground">
          <p>
            반경 {radiusKm}km 안에 등록된 도서관이 {nearbyCount}곳뿐입니다. 더 넓게 볼 수 있습니다.
          </p>
          {!hasAlternatives && (
            <button
              type="button"
              onClick={() => changeRadius(widerRadius)}
              className="mt-2 min-h-11 rounded-lg border border-primary-200 bg-white px-4 py-2 font-medium text-primary hover:bg-primary-50"
            >
              {widerRadius}km로 넓혀보기
            </button>
          )}
        </div>
      )}
      <div ref={resultsRef} tabIndex={-1} role="group" aria-label="주변 도서관 확인 결과" className="outline-none">
        <HoldingsView
          isbn={isbn}
          requestId={resultRequestId}
          result={current}
          loading={loading}
          error={hasError}
          unchecked={unchecked}
          onRetry={() => retry(resultsRef.current)}
          pinned={mine && pinnedLabel ? { id: mine.id, label: pinnedLabel } : undefined}
          alternatives={
            hasAlternatives ? (
              <HoldingsAlternatives
                bookTitle={bookTitle}
                radiusKm={radiusKm}
                onRadiusChange={changeRadius}
              />
            ) : undefined
          }
        />
      </div>
    </section>
  )
}
