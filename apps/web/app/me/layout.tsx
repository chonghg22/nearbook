import type { Metadata } from 'next'
import { redirectToLogin } from '@/lib/auth/login-redirect'
import { getServerSession } from '@/lib/auth/server'
import { MeNav } from '@/components/me/me-nav'

// 로그인한 사용자의 개인 데이터 화면. 색인도 링크 추적도 하지 않는다.
export const metadata: Metadata = {
  title: '마이페이지',
  robots: { index: false, follow: false },
}

export default async function MeLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const session = await getServerSession()

  if (!session) {
    return redirectToLogin()
  }

  return (
    <div className="max-w-4xl mx-auto px-4 py-8">
      <MeNav />
      {children}
    </div>
  )
}
