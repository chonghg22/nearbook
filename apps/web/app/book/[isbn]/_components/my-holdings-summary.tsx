'use client'

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { StatusBadge, type Status } from '@/components/ui/status-badge'
import { useHoldingsReference } from '@/lib/use-holdings-reference'
import type { LinkedHoldingsResult } from '@/lib/library-links.mjs'

type Published = { state: 'loading' | 'error' | 'ready'; result: LinkedHoldingsResult | null; unchecked: boolean }
const LOADING: Published = { state: 'loading', result: null, unchecked: false }

// 제목 아래 요약은 아래쪽 보유 현황이 받은 답을 그대로 쓴다. 따로 조회하지 않는다.
const HoldingsContext = createContext<Published>(LOADING)
const PublishContext = createContext<((value: Published) => void) | null>(null)

export function BookHoldingsProvider({ children }: { children: ReactNode }) {
  const [value, setValue] = useState<Published>(LOADING)
  return (
    <PublishContext.Provider value={setValue}>
      <HoldingsContext.Provider value={value}>{children}</HoldingsContext.Provider>
    </PublishContext.Provider>
  )
}

export function usePublishHoldings(state: Published['state'], result: LinkedHoldingsResult | null, unchecked = false) {
  const publish = useContext(PublishContext)
  useEffect(() => {
    publish?.({ state, result, unchecked })
  }, [publish, state, result, unchecked])
}

function regionSummary({ holdings: h }: LinkedHoldingsResult, unchecked: boolean): {
  text: string
  status: Status | null
  note?: string
} {
  if (h.nearbyCount === 0) return { text: '반경 안에 등록된 도서관이 없습니다', status: null }
  if (h.checkedCount === 0 && unchecked)
    return { text: '아직 확인하지 않음', status: 'unchecked', note: '책이 없다는 뜻은 아닙니다' }
  if (h.checkedCount === 0)
    return {
      text: '지금은 확인하지 못했습니다',
      status: 'unknown',
      note: '책이 없다는 뜻은 아닙니다',
    }
  const partial = h.unknownCount > 0 || h.uncheckedCount > 0
  if (h.heldCount === 0)
    return {
      text: `확인한 ${h.checkedCount}곳에는 없습니다`,
      status: 'not_held',
      ...(partial && { note: unchecked ? '아직 확인하지 않은 도서관이 더 있습니다' : '확인하지 못한 도서관이 더 있습니다' }),
    }
  return {
    text: `확인한 ${h.checkedCount}곳 중 ${h.availableCount}곳 대출 가능`,
    status: h.availableCount > 0 ? 'available' : 'borrowed',
  }
}

/** 제목 바로 아래 한 줄 요약. 아무것도 고르지 않은 사람에게는 보여주지 않는다. */
export function MyHoldingsSummary() {
  const { location, isSet, isLoaded, pinnedLabel } = useHoldingsReference()
  const { state, result, unchecked } = useContext(HoldingsContext)
  if (!isLoaded || (!isSet && !pinnedLabel)) return null

  let title =
    pinnedLabel ?? (location.mode === 'gps' ? location.label : `내 동네 · ${location.label}`)
  let text = location.label
  let status: Status | null = null
  let note: string | undefined
  if (location.mode === 'library') {
    const mine = result?.libraries.find((lib) => lib.id === location.libraryId)
    if (state !== 'loading') status = mine?.status ?? 'unknown'
    if (status === 'unknown' && unchecked) status = 'unchecked'
    if ((status === 'unknown' || status === 'unchecked') && mine?.hasBook !== true) note = '책이 없다는 뜻은 아닙니다'
  } else if (state === 'loading') {
    text = '주변 도서관을 확인하고 있습니다'
  } else if (state === 'error' || !result) {
    ;({ text, status, note } = {
      text: '지금은 확인하지 못했습니다',
      status: 'unknown',
      note: '책이 없다는 뜻은 아닙니다',
    })
  } else {
    const summary = regionSummary(result, unchecked)
    ;({ text, status, note } = { note: undefined, ...summary })
  }

  return (
    <a
      href="#library-holdings"
      className="mt-5 flex items-center justify-between gap-3 rounded-lg border border-border bg-white px-4 py-3 text-left hover:border-primary-300"
    >
      <span className="min-w-0">
        <span className="block text-xs text-muted-foreground">{title}</span>
        <span className="block text-sm font-semibold text-foreground">{text}</span>
        {note && <span className="mt-0.5 block text-xs text-muted-foreground">{note}</span>}
      </span>
      {status ? (
        <StatusBadge status={status} className="shrink-0 whitespace-nowrap" />
      ) : (
        state === 'loading' && (
          <span className="shrink-0 whitespace-nowrap text-xs text-muted-foreground">확인 중…</span>
        )
      )}
    </a>
  )
}
