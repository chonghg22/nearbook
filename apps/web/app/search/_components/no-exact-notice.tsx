'use client'

import Link from 'next/link'
import { trackEvent } from '@/lib/analytics'
import { nationalLibrarySearchUrl, titleOnlyQuery } from '@/lib/search-exact'

type Props = {
  query: string
  searchType: string
  onSearch: (query: string, searchType?: string) => void
}

export function NoExactNotice({ query, searchType, onSearch }: Props) {
  const shorter = titleOnlyQuery(query)
  const track = (action: string) =>
    trackEvent('search_no_exact_action', { query, searchType, action })

  return (
    <section
      aria-labelledby="no-exact-title"
      className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-gray-700"
    >
      <h2 id="no-exact-title" className="text-base font-bold text-gray-900">
        정확히 일치하는 책을 찾지 못했어요
      </h2>
      <p className="mt-1 [overflow-wrap:anywhere]">
        &ldquo;{query}&rdquo;의 모든 단어가 들어간 책이 아직 우리동네책 검색 목록에 없어요. 아래는
        일부 단어만 같은 비슷한 책이에요.
      </p>
      <ul className="mt-3 space-y-2">
        {shorter && (
          <li>
            <button
              type="button"
              onClick={() => {
                track('title_only_search')
                onSearch(shorter, searchType === 'all' ? 'title' : searchType)
              }}
              className="text-left font-medium text-primary-700 underline underline-offset-2 [overflow-wrap:anywhere]"
            >
              제목만으로 다시 검색: &ldquo;{shorter}&rdquo;
            </button>
            <span className="block text-xs text-gray-500">저자 이름을 함께 입력했다면 빼고 찾아보세요.</span>
          </li>
        )}
        <li>
          <a
            href={nationalLibrarySearchUrl(query)}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => track('national_library_search')}
            className="font-medium text-primary-700 underline underline-offset-2"
          >
            국립중앙도서관에서 이 책 찾기 ↗
          </a>
          <span className="block text-xs text-gray-500">정확한 제목·ISBN을 확인한 뒤 다시 검색할 수 있어요.</span>
        </li>
        <li>
          <Link
            href="/libraries"
            onClick={() => track('hope_book_guide')}
            className="font-medium text-primary-700 underline underline-offset-2"
          >
            가까운 도서관에 희망도서 신청하기
          </Link>
          <span className="block text-xs text-gray-500">
            도서관 홈페이지의 &lsquo;희망도서 신청&rsquo;에서 구입을 요청할 수 있어요.
          </span>
        </li>
      </ul>
    </section>
  )
}
