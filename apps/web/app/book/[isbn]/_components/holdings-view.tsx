'use client'

import { LibraryCard } from '@/components/library/library-card'
import { holdingsMessage } from '@/lib/holdings-data.mjs'
import { trackEvent } from '@/lib/analytics'
import { libraryDirectionsUrl, type LinkedHolding, type LinkedHoldingsResult } from '@/lib/library-links.mjs'
import type { ReactNode } from 'react'

interface Props {
  isbn: string
  requestId?: string
  result: LinkedHoldingsResult | null
  loading: boolean
  error: boolean
  /** 사람이 확인을 요청하기 전이라 정보나루에 묻지 않은 도서관이 있다. */
  unchecked?: boolean
  onRetry: () => void
  alternatives?: ReactNode
  /** 위에 따로 고정해 보여준 도서관. 아래 목록에서는 빼고, 수에는 포함한다. */
  pinned?: { id: number; label: string } | undefined
}

export function HoldingsView({ isbn, requestId, result, loading, error, unchecked = false, onRetry, alternatives, pinned }: Props) {
  if (loading) return <p className="py-8 text-center text-muted-foreground" role="status">주변 도서관 보유 현황을 확인하고 있습니다.</p>
  if (error || !result) return <div className="space-y-4"><div className="rounded-lg border border-border bg-white p-8 text-center" role="alert">
    <p>보유 현황을 잠시 불러올 수 없습니다. 책이 없다는 뜻은 아닙니다.</p>
    <button type="button" onClick={onRetry} className="mt-4 rounded-lg bg-primary px-5 py-2 text-white">다시 시도</button>
  </div>{alternatives}</div>
  const h = result.holdings
  const message = unchecked ? null : holdingsMessage(result)
  const stale = result.libraries.some((lib) => lib.stale)
  const includesPinned = pinned !== undefined && result.libraries.some((lib) => lib.id === pinned.id)
  const rows = result.libraries.filter((lib) => lib.id !== pinned?.id).sort((a, b) => {
    const priority = { available: 0, borrowed: 1, unknown: 2, not_held: 3 }
    return priority[a.status] - priority[b.status]
  })
  return <div className="space-y-4">
    {stale && <p className="text-sm text-amber-700" role="status">이전 조회 결과입니다. 대출 가능 상태가 달라졌을 수 있습니다.</p>}
    <p className="text-sm text-muted-foreground" role="status">
      주변 후보 {h.nearbyCount}곳{unchecked && h.checkedCount === 0 ? '' : ` · 상태 확인 ${h.checkedCount}곳 · 소장 확인 ${h.heldCount}곳 · 대출 가능 ${h.availableCount}곳`}
      {unchecked && <span className="block">아직 확인하지 않음 {h.unknownCount}곳 — 미소장으로 판단하지 않습니다.</span>}
      {!unchecked && h.unknownCount > 0 && <span className="block">확인 불가 {h.unknownCount}곳 — 미소장으로 판단하지 않습니다.</span>}
      {!unchecked && h.limited && <span className="block">조회 한도로 후보 중 {h.attemptedCount}곳을 조회했습니다. {h.uncheckedCount}곳은 확인하지 않았습니다.</span>}
      {includesPinned && <span className="block">{pinned.label}을 포함한 수입니다.</span>}
    </p>
    {unchecked && <div className="rounded-lg border border-border bg-white p-6 text-center">
      <p>{h.checkedCount === 0 ? '주변 도서관에 이 책이 있는지 아직 확인하지 않았습니다.' : '아직 확인하지 않은 도서관이 있습니다.'} 책이 없다는 뜻은 아닙니다.</p>
      <button type="button" onClick={onRetry} className="mt-4 min-h-11 rounded-lg bg-primary px-5 py-2 text-white">소장 여부 확인하기</button>
    </div>}
    {message && <p className="rounded-lg border border-dashed p-6" role="status">{message}</p>}
    {alternatives}
    {rows.length > 0 && <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
      {rows.map((lib) => <HoldingCard key={lib.id} isbn={isbn} requestId={requestId} library={lib} unchecked={unchecked} />)}
    </div>}
    <p className="text-xs text-muted-foreground">출처: 도서관 정보나루 · 확인 시각은 이 서비스가 조회한 시각이며, 도서관 재고의 실시간 갱신 시각이 아닙니다. 실제 대출 가능 여부는 도서관 공식 사이트에서 확인해 주세요.</p>
    {result.libraries.length > 0 && <p className="text-xs text-muted-foreground">공식 사이트와 카카오맵 길찾기는 새 탭에서 열립니다. 대출·예약은 도서관 사이트에서 직접 확인해 주세요. 이 서비스에서 예약이 접수되지는 않습니다.</p>}
    {!unchecked && (h.unknownCount > 0 || stale) && <button type="button" onClick={onRetry} className="rounded-lg bg-primary px-5 py-2 text-white">보유 현황 다시 확인</button>}
  </div>
}

export function HoldingCard({ isbn, requestId, library: lib, unchecked, pinned }: {
  isbn: string
  requestId?: string | undefined
  library: LinkedHolding
  unchecked?: boolean
  pinned?: { label: string; onRetry: () => void } | undefined
}) {
  return <LibraryCard libraryId={String(lib.id)} libraryName={lib.name} pinned={pinned}
    distanceKm={lib.distanceKm} status={unchecked && lib.status === 'unknown' ? 'unchecked' : lib.status} hasBook={lib.hasBook} checkedAt={lib.checkedAt} stale={lib.stale}
    homepageUrl={lib.homepage} directionsUrl={libraryDirectionsUrl(lib.lat, lib.lng, lib.name)}
    onClick={(action) => trackEvent('library_click', { isbn, requestId, libraryId: String(lib.id), libraryName: lib.name,
      source: 'book_holdings', action, status: lib.status, stale: lib.stale, checkedAt: lib.checkedAt })} />
}
