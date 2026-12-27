'use client'

import Link from 'next/link'
import { PageMessage, primaryAction, secondaryAction } from '@/components/page-message'

// The error itself is never shown: its text can hold internal addresses.
export default function PageError() {
  return (
    <PageMessage
      alert
      title="화면을 열지 못했어요"
      description="잠깐 생긴 문제일 수 있어요. 다시 시도해도 열리지 않으면 잠시 뒤에 다시 들어와 주세요."
    >
      {/* A full reload also fetches server data and new files again; reset() only redraws. */}
      <button type="button" onClick={() => window.location.reload()} className={primaryAction}>다시 시도</button>
      <Link href="/search" className={secondaryAction}>책 검색</Link>
      <Link href="/" className={secondaryAction}>홈으로</Link>
    </PageMessage>
  )
}
