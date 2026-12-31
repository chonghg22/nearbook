'use client'

import { useSearchParams, useRouter } from 'next/navigation'
import { useCallback, useEffect, useRef, useState } from 'react'
import useSWR from 'swr'
import { SearchBar } from './search-bar'
import { FilterPanel } from './filter-panel'
import { HideFooterWhileLoading } from './hide-footer-while-loading'
import { ResultList } from './result-list'
import { Pagination } from './pagination'
import { PopularQueries } from './popular-queries'
import { NoExactNotice } from './no-exact-notice'
import { exactMatchAnalytics, showNoExactNotice } from '@/lib/search-exact'
import { publicApiJson } from '@/lib/public-api-client'
import { parseSearchResult } from '@/lib/api-contracts'
import { trackEvent } from '@/lib/analytics'
import { DIRECT_SEARCH_HEADER, resolveSearchInput } from '@nearbook/shared-types'
import { markUsefulAction } from '@/lib/pwa-install-eligibility'
import { requestFailure, searchSubmission } from '@/lib/analytics-events'
import { SEARCH_LIBRARY_PARAM } from '@/lib/search-library'
import { markDirectSearch, useDirectSearch } from '@/lib/direct-search'

const PAGE_SIZE = 10

const fetcher = async ([path, direct]: readonly [string, boolean]) => {
  const params = new URLSearchParams(path.split('?')[1])
  const context = {
    query: params.get('q'), searchType: params.get('searchType') ?? 'all',
    sort: params.get('sort') ?? 'relevance', page: Number(params.get('page') ?? 1),
  }
  const started = Date.now()
  try {
    const result = await publicApiJson(path, parseSearchResult, {
      timeoutMs: 15000, ...(direct && { headers: { [DIRECT_SEARCH_HEADER]: '1' } }),
    })
    trackEvent('search_request_completed', {
      ...context, durationMs: Math.max(0, Date.now() - started),
      outcome: result.data.enrichmentFailed ? 'enrichment_failed'
        : result.data.enrichmentPending ? 'pending' : 'ready',
      total: result.data.total, resultCount: result.data.items.length,
      exactMatchTotal: result.data.exactMatchTotal ?? null,
      serviceDurationMs: result.data.durationMs,
    })
    return result
  } catch (cause) {
    trackEvent('search_request_failed', {
      ...context, ...requestFailure(cause), durationMs: Math.max(0, Date.now() - started),
    })
    throw cause
  }
}

export function SearchPageInner() {
  const params = useSearchParams()
  const router = useRouter()

  const q = params.get('q') || ''
  // 도서관 페이지에서 시작한 검색이면 이 화면 안에서 다시 검색·정렬해도 임시 기준을 이어 간다.
  const base = params.get(SEARCH_LIBRARY_PARAM) || ''
  const sort = params.get('sort') || 'relevance'
  const requestedSearchType = params.get('searchType') || 'all'
  const input = resolveSearchInput(q, requestedSearchType)
  const searchType = input.searchType
  const requestedPage = Number(params.get('page') || '1')
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1

  const buildSearchUrl = (): string | null => {
    if (!input.q || input.invalidIsbn) return null
    const qs = new URLSearchParams({
      q: input.q,
      pageSize: String(PAGE_SIZE),
      page: String(page),
      ...(searchType !== 'all' && { searchType }),
      ...(sort !== 'relevance' && { sort }),
    })
    return `/search?${qs.toString()}`
  }

  const searchUrl = buildSearchUrl()
  // Part of the key: entering the search on screen again by hand must send a new, marked request.
  const direct = useDirectSearch(q, requestedSearchType)
  const { data, error, isLoading, isValidating, mutate } = useSWR(
    searchUrl ? ([searchUrl, direct] as const) : null,
    fetcher,
    { keepPreviousData: false, shouldRetryOnError: false },
  )
  const lastResultEventKey = useRef<string | null>(null)
  const [poll, setPoll] = useState({ key: searchUrl, attempts: 0 })
  const pollAttempts = poll.key === searchUrl ? poll.attempts : 0
  const pending = data?.data?.enrichmentPending === true
  // A failed refresh (e.g. on returning to the tab) must not hide results already on screen.
  const refreshFailed = !!error && (data?.data?.items.length ?? 0) > 0
  const resultError = refreshFailed ? undefined
    : error || (data?.data?.enrichmentFailed ? new Error('enrichment unavailable') : undefined)

  useEffect(() => {
    if (!pending || error || isValidating || pollAttempts >= 15) return
    const timer = setTimeout(() => {
      setPoll({ key: searchUrl, attempts: pollAttempts + 1 })
      void mutate()
    }, 2000)
    return () => clearTimeout(timer)
  }, [pending, error, isValidating, mutate, pollAttempts, searchUrl])

  const total = data?.data?.total ?? 0
  const exactMatchTotal = data?.data?.exactMatchTotal
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  // The skeleton is on screen and will be replaced by itself. Once automatic checking stops, the footer comes back.
  const waitingForResults = !input.invalidIsbn && !resultError && (data?.data?.items.length ?? 0) === 0
    && (pending ? pollAttempts < 15 : isLoading || isValidating)

  useEffect(() => {
    if (!q || !data?.data || isLoading || isValidating || error || pending || data.data.enrichmentFailed) return

    const eventKey = `${q}:${searchType}:${sort}:${page}:${total}`
    if (lastResultEventKey.current === eventKey) return
    lastResultEventKey.current = eventKey
    if (data.data.items.length > 0) markUsefulAction()

    trackEvent('search_result_view', {
      query: input.q,
      searchType,
      sort,
      page,
      pageSize: PAGE_SIZE,
      total,
      resultCount: data.data.items?.length ?? 0,
      durationMs: data.data.durationMs,
      zeroResult: total === 0,
      ...exactMatchAnalytics(total, exactMatchTotal),
    })
  }, [data, error, isLoading, isValidating, pending, page, q, input.q, searchType, sort, total, exactMatchTotal])

  const pushParams = useCallback((overrides: Record<string, string>) => {
    // Keep the type the user asked for; automatic ISBN detection belongs to this query only.
    const next = new URLSearchParams({ q, sort, searchType: requestedSearchType, page: String(page) })
    for (const [k, v] of Object.entries(overrides)) {
      next.set(k, v)
    }
    if (base) next.set(SEARCH_LIBRARY_PARAM, base)
    // 필터 변경 시 페이지 1로 리셋
    if (!('page' in overrides)) {
      next.set('page', '1')
    }
    router.push(`/search?${next.toString()}`)
  }, [q, sort, requestedSearchType, page, base, router])

  const handleSearch = useCallback((query: string, typeOverride?: string, source = 'search_page') => {
    const nextQuery = query.trim()
    if (!nextQuery) return
    const nextType = typeOverride ?? requestedSearchType

    trackEvent('search_submit', searchSubmission(nextQuery, nextType, source))

    markDirectSearch(nextQuery, nextType)

    // Automatic ISBN detection is query-specific, not a sticky user-selected mode.
    const next = new URLSearchParams({ q: nextQuery,
      ...(nextType !== 'all' && { searchType: nextType }),
      ...(base && { [SEARCH_LIBRARY_PARAM]: base }) })
    router.push(`/search?${next.toString()}`)
  }, [router, requestedSearchType, base])
  const showNoExact = !resultError && !isLoading && !isValidating && !pending && !input.invalidIsbn &&
    page <= totalPages && showNoExactNotice({ total, exactMatchTotal, searchType })

  const handleFilterChange = useCallback((key: string, value: string | null) => {
    if (value === null) return
    trackEvent('search_filter_change', { query: q, filter: key, value })
    // Another type is another search; another order shows the same one.
    if (key === 'searchType') markDirectSearch(q, value)
    pushParams({ [key]: value })
  }, [pushParams, q])

  const handleRetry = () => {
    setPoll({ key: searchUrl, attempts: 0 })
    if (direct) void mutate()
    else markDirectSearch(q, requestedSearchType) // the new key fetches by itself
  }

  const handlePageChange = useCallback((p: number) => {
    trackEvent('search_page_change', { query: q, searchType, sort, page: p })
    pushParams({ page: String(p) })
  }, [pushParams, q, searchType, sort])

  return (
    <div className="max-w-4xl mx-auto px-4 py-8">
      <SearchBar defaultValue={q} onSubmit={(query) => handleSearch(query)} />

      {q ? (
        <>
          {waitingForResults && <HideFooterWhileLoading />}
          <div className="flex items-center gap-3 my-4">
            <p className="min-w-0 text-sm text-gray-500 [overflow-wrap:anywhere]">
              &ldquo;{q}&rdquo; {input.invalidIsbn ? 'ISBN 입력을 확인해 주세요' : resultError ? '검색 결과를 불러오지 못했습니다' : isLoading ? '검색 중...' : pending ? '추가 도서 정보를 확인 중입니다' : `검색결과 ${total}건`}
            </p>
          </div>
          <FilterPanel
            searchType={searchType}
            sort={sort}
            onChange={handleFilterChange}
          />
          {searchType === 'isbn' && !input.invalidIsbn && <p className="mt-3 text-xs text-muted-foreground">ISBN을 감지해 {input.q}와 정확히 일치하는 책을 찾습니다. 다른 판본은 ISBN이 다를 수 있습니다.</p>}
          {refreshFailed && (
            <div role="status" className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-gray-200 bg-gray-50 p-3">
              <p className="min-w-0 flex-1 basis-48 text-sm text-gray-600">최신 결과를 불러오지 못해 이전에 불러온 결과를 보여 드립니다.</p>
              <button type="button" onClick={() => void mutate()} disabled={isValidating} className="min-h-11 rounded-full border border-gray-300 bg-white px-5 text-sm disabled:opacity-60">다시 시도</button>
            </div>
          )}
          {showNoExact && <NoExactNotice query={input.q} searchType={searchType} onSearch={(query, type) => handleSearch(query, type, 'no_exact_notice')} />}
          {pending && <p role="status" className="mt-4 text-sm text-muted-foreground">{pollAttempts >= 15 ? '추가 도서 확인이 지연되고 있습니다. 다시 확인해 주세요.' : '추가 도서 정보를 확인하고 있습니다. 잠시 기다려 주세요.'}</p>}
          {input.invalidIsbn ? <p role="alert" className="py-8 text-sm text-muted-foreground">체크 숫자가 유효한 ISBN-10 또는 ISBN-13을 입력해 주세요. 공백과 하이픈은 사용할 수 있습니다.</p> : !resultError && !isLoading && !pending && total > 0 && page > totalPages ? <div role="status" className="py-12 text-center"><p>현재 검색 결과에 없는 페이지입니다.</p><button type="button" className="mt-4 rounded-full bg-primary px-5 py-2 text-sm text-white" onClick={() => handlePageChange(1)}>첫 페이지로 돌아가기</button></div> : <ResultList
            isLoading={isLoading || isValidating || pending}
            items={data?.data?.items ?? []}
            error={resultError}
            query={input.q}
            page={page}
            pageSize={PAGE_SIZE}
            searchType={searchType}
            sort={sort}
            allSimilar={showNoExact}
            base={base}
          />}
          {!input.invalidIsbn && <p className="mt-3 text-xs text-muted-foreground">큰글자·필사 표기는 책 제목을 기준으로 표시합니다. 표기가 없는 책의 판본을 확정하는 정보는 아니며, 상세 페이지에서 ISBN을 확인해 주세요.</p>}
          {!input.invalidIsbn && <p className="mt-2 text-xs text-muted-foreground">총건수는 현재 검색 가능한 도서 기준입니다. 추가 도서 정보는 다음 검색에 반영될 수 있습니다.</p>}
          {(resultError || (pending && pollAttempts >= 15)) && <div className="text-center"><button type="button" onClick={handleRetry} className="rounded-full bg-primary px-5 py-2 text-sm text-white" disabled={isValidating}>다시 시도</button></div>}
          {!resultError && !isLoading && !pending && total > PAGE_SIZE && page <= totalPages && (
            <Pagination
              currentPage={page}
              totalPages={totalPages}
              onPageChange={handlePageChange}
            />
          )}
        </>
      ) : (
        <PopularQueries onSelect={(query) => handleSearch(query)} />
      )}
    </div>
  )
}
