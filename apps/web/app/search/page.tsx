import { Suspense } from 'react'
import type { Metadata } from 'next'
import { HideFooterWhileLoading } from './_components/hide-footer-while-loading'
import { SearchPageInner } from './_components/search-page-inner'
import { buildPageMetadata } from '@/lib/seo/metadata'

// 검색 결과는 쿼리마다 내용이 달라 고유 콘텐츠를 보장할 수 없다.
// 색인은 막되 링크는 따라가게 해서 책 상세로 가는 크롤 경로는 유지한다.
export const metadata: Metadata = buildPageMetadata({
  path: '/search',
  title: '책 검색',
  description: '책 제목이나 저자로 검색하고, 우리 동네 공공도서관의 소장 여부를 확인하세요.',
  index: false,
})

export default function SearchPage() {
  return (
    <Suspense fallback={<SearchPageFallback />}>
      <SearchPageInner />
    </Suspense>
  )
}

// 검색어는 브라우저에서만 읽으므로 서버 HTML에는 이 임시 화면만 들어간다.
// 화면 높이만큼 자리를 잡고, 떠 있는 동안에는 푸터를 숨긴다. 그러지 않으면 짧은 화면 아래
// 보이던 푸터가 본문이 뜰 때 밀려난다. 검색어 유무에 따라 푸터 위치가 달라 높이만으로는 막지 못한다.
// 스크립트를 받지 못하면 이 화면이 그대로 남으므로, 느린 망의 정상 로딩보다 긴 시간 뒤에는 푸터를 보여 준다.
function SearchPageFallback() {
  return (
    <div data-search-fallback className="min-h-screen max-w-4xl mx-auto px-4 py-8">
      <HideFooterWhileLoading revealAfterSeconds={20} />
      <div className="h-14 rounded-lg bg-gray-100 animate-pulse" />
    </div>
  )
}
