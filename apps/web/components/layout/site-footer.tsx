import Link from 'next/link'
import { Mail } from 'lucide-react'
import { BrandMark } from './brand-mark'

// 값이 없는 빌드 인자는 빈 문자열로 들어오므로 ??를 쓰지 않는다.
const CONTACT_EMAIL = process.env.NEXT_PUBLIC_CONTACT_EMAIL || 'chonghg22@gmail.com'
const OPERATOR_NAME = process.env.NEXT_PUBLIC_OPERATOR_NAME || 'Jack Laps'

const DATA_SOURCE = '도서 정보 출처: 도서관 정보나루(국립중앙도서관) · 알라딘'

/** iOS 앱은 바닥글을 숨긴다(globals.css). 출처 한 줄은 앱의 웹 화면 아래에도 남긴다. */
export function IosDataSource() {
  return <p className="hidden px-4 py-6 text-center text-xs text-gray-600 [html[data-app=ios]_&]:block">{DATA_SOURCE}</p>
}

export function SiteFooter() {
  const year = new Date().getFullYear()
  return (
    <footer className="mt-16 border-t border-gray-200 bg-gray-50">
      <div className="mx-auto max-w-7xl px-4 py-10 lg:px-8">
        <div className="grid gap-8 md:grid-cols-4">
          {/* 브랜드 */}
          <div className="md:col-span-1">
            <Link href="/" className="flex items-center gap-2">
              <BrandMark className="h-8 w-8" />
              <span className="text-base font-bold text-gray-900">우리동네책</span>
            </Link>
            <p className="mt-3 text-sm leading-relaxed text-gray-600">
              한국 1,400+ 공공도서관의 책 보유 여부와 대출 가능성을 확인하세요.
            </p>
          </div>

          {/* 서비스 */}
          <div>
            <h3 className="text-sm font-semibold text-gray-900">서비스</h3>
            <ul className="mt-4 space-y-2 text-sm text-gray-600">
              <li><Link href="/" className="hover:text-primary">홈</Link></li>
              <li><Link href="/libraries" className="hover:text-primary">지역별 도서관</Link></li>
              <li><Link href="/explore" className="hover:text-primary">탐색</Link></li>
              <li><Link href="/popular" className="hover:text-primary">인기도서</Link></li>
              <li><Link href="/category" className="hover:text-primary">카테고리</Link></li>
              <li><Link href="/guides" className="hover:text-primary">도서관 이용 가이드</Link></li>
            </ul>
          </div>

          {/* 정책 */}
          <div>
            <h3 className="text-sm font-semibold text-gray-900">정책</h3>
            <ul className="mt-4 space-y-2 text-sm text-gray-600">
              <li><Link href="/terms" className="hover:text-primary">이용약관</Link></li>
              <li><Link href="/privacy" className="hover:text-primary">개인정보처리방침</Link></li>
              <li><Link href="/account-deletion" className="hover:text-primary">계정 삭제 안내</Link></li>
              <li><Link href="/notices" className="hover:text-primary">공지사항</Link></li>
              <li><Link href="/qna" className="hover:text-primary">자주 묻는 질문</Link></li>
              <li><Link href="/feedback" className="hover:text-primary">오류신고&건의사항</Link></li>
            </ul>
          </div>

          {/* 연락 */}
          <div>
            <h3 className="text-sm font-semibold text-gray-900">연락</h3>
            <ul className="mt-4 space-y-2 text-sm text-gray-600">
              <li className="flex items-center gap-2">
                <Mail className="h-4 w-4 shrink-0" />
                <a href={`mailto:${CONTACT_EMAIL}`} className="break-all hover:text-primary">
                  {CONTACT_EMAIL}
                </a>
              </li>
              <li className="text-xs text-gray-500">{OPERATOR_NAME}</li>
              <li className="text-xs text-gray-500">서비스 문의와 데이터 오류 제보를 받습니다.</li>
            </ul>
          </div>
        </div>

        {/* 서점 링크에는 제휴 코드가 없다. 제휴 링크를 넣으면 표시광고법에 따라 여기에 밝힌다. */}
        <div className="mt-10 border-t border-gray-200 pt-6">
          <p className="text-xs leading-relaxed text-gray-500">
            책 화면의 서점 링크를 누르면 외부 서점으로 이동합니다. 우리동네책은 이 링크로 수수료를 받지 않습니다.
          </p>
          <p className="mt-4 text-xs text-gray-500">
            {DATA_SOURCE}
          </p>
        </div>

        {/* 카피라이트 */}
        <div className="mt-6 flex flex-col items-start justify-between gap-2 border-t border-gray-200 pt-6 text-xs text-gray-500 sm:flex-row sm:items-center">
          <span>© {year} 우리동네책. All rights reserved.</span>
          <span>한국 공공도서관 통합 책 검색</span>
        </div>
      </div>
    </footer>
  )
}
