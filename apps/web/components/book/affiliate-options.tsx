'use client'

import useSWR from 'swr'
import { trackEvent } from '@/lib/analytics'
import { PUBLIC_API_BASE_URL } from '@/lib/constants'

interface AffiliateItem {
  provider: string
  url: string
}

// 여기 없는 곳은 책으로 이어진다고 확인하지 못한 곳이므로 보여주지 않는다.
const STORES = new Map([
  ['kyobo', '교보문고'],
  ['aladin', '알라딘'],
])

async function fetchAffiliates(isbn: string): Promise<AffiliateItem[]> {
  const res = await fetch(`${PUBLIC_API_BASE_URL}/books/${isbn}/affiliates`)
  if (!res.ok) return []
  const json = await res.json()
  return json.data ?? []
}

export function AffiliateOptions({ isbn }: { isbn: string }) {
  const { data, isLoading } = useSWR<AffiliateItem[]>(
    isbn ? `affiliates-${isbn}` : null,
    () => fetchAffiliates(isbn),
    { revalidateOnFocus: false },
  )
  const options = data?.filter((option) => STORES.has(option.provider)) ?? []

  if (!isLoading && options.length === 0) return null

  return (
    <>
      <h2 className="text-lg font-bold text-foreground mb-4">🛒 서점에서 찾기</h2>
      <div className={`my-6 rounded-lg bg-gray-50 p-4 ${isLoading ? 'animate-pulse' : ''}`}>
        <p className="mb-3 text-xs text-gray-600">
          이 책의 ISBN으로 서점에서 검색합니다. 서점에 없는 책은 검색 결과가 나오지 않습니다.
        </p>
        <ul className="space-y-2">
          {isLoading
            ? [1, 2].map((i) => <li key={i} className="h-12 rounded bg-gray-200" />)
            : options.map(({ provider, url }) => (
                <li key={provider}>
                  <a
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => trackEvent('affiliate_click', { isbn, provider })}
                    className="flex w-full items-center justify-between rounded-lg border bg-white p-3 text-sm font-medium transition-colors hover:bg-gray-50"
                  >
                    {STORES.get(provider)}에서 검색하기
                    <span aria-hidden="true" className="font-semibold text-blue-600">→</span>
                  </a>
                </li>
              ))}
        </ul>
      </div>
    </>
  )
}
