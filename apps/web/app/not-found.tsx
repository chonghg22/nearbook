import type { Metadata } from 'next'
import Link from 'next/link'
import { PageMessage, primaryAction, secondaryAction } from '@/components/page-message'

export const metadata: Metadata = {
  title: '없는 화면',
  robots: { index: false, follow: false },
}

export default function NotFound() {
  return (
    <PageMessage
      title="찾는 화면이 없어요"
      description="주소가 잘못되었거나 지금은 없는 화면이에요. 찾는 책이 있다면 제목으로 검색해 보세요."
    >
      <Link href="/search" className={primaryAction}>책 검색</Link>
      <Link href="/" className={secondaryAction}>홈으로</Link>
    </PageMessage>
  )
}
