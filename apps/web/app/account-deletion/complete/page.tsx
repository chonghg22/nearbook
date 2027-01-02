import type { Metadata } from 'next'
import Link from 'next/link'

export const metadata: Metadata = {
  title: '계정 삭제 완료',
  robots: { index: false, follow: false },
}

export default function AccountDeletionCompletePage() {
  return (
    <div className="mx-auto max-w-xl px-4 py-16">
      <div className="rounded-3xl border bg-white p-8 shadow-sm">
        <h1 className="text-2xl font-semibold text-gray-900">계정을 삭제했습니다</h1>
        <p className="mt-4 text-sm leading-6 text-gray-600">
          계정과 안내한 정보를 지웠습니다. 다른 기기의 로그인도 끝났지만, 화면은 최대 15분 동안 로그인된 것처럼 보일 수 있습니다. 로그인하지 않아도 책 검색은 계속 쓸 수 있습니다.
        </p>
        <p className="mt-3 text-sm leading-6 text-gray-600">
          카카오나 Apple의 연결된 서비스 목록에 우리동네책이 계속 남아 있으면 직접 끊을 수 있습니다.{' '}
          <Link href="/account-deletion#kakao" className="font-semibold text-primary-700 hover:underline">연결 끊는 방법</Link>
        </p>
        <Link
          href="/"
          className="mt-6 inline-flex rounded-full bg-primary px-5 py-2.5 text-sm font-semibold text-white hover:bg-primary-700"
        >
          홈으로
        </Link>
      </div>
    </div>
  )
}
