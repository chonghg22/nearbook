// @vitest-environment jsdom
import { createElement } from 'react'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SWRConfig } from 'swr'
import { SearchPageInner } from './_components/search-page-inner'
import { trackEvent } from '@/lib/analytics'
import { parseSearchResult } from '@/lib/api-contracts'
import {
  exactMatchAnalytics,
  nationalLibrarySearchUrl,
  showNoExactNotice,
  similarDividerIndex,
  titleOnlyQuery,
} from '@/lib/search-exact'

const navigation = vi.hoisted(() => ({ params: new URLSearchParams(), push: vi.fn() }))
vi.mock('next/navigation', () => ({
  useSearchParams: () => navigation.params,
  useRouter: () => ({ push: navigation.push }),
}))
vi.mock('next/image', () => ({ default: () => null }))
vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }))

const fetchMock = vi.fn<typeof fetch>()
const book = (isbn: string, title: string, exactMatch?: boolean) => ({
  isbn, title, author: '테스트 저자', publisher: '테스트 출판', coverUrl: null,
  ...(exactMatch === undefined ? {} : { exactMatch }),
})
const similar = [
  book('9788936434120', '이건 진짜 비밀인데!', false),
  book('9788936434410', '중세 해상제국 베네치아', false),
]
const respond = (data: Record<string, unknown>) =>
  fetchMock.mockImplementation(async () => Response.json({ data: { page: 1, pageSize: 10, ...data } }))

beforeEach(() => {
  vi.mocked(trackEvent).mockClear()
  sessionStorage.clear()
  vi.stubGlobal('fetch', fetchMock)
  navigation.push.mockReset()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  fetchMock.mockReset()
})
function mount(params: string) {
  navigation.params = new URLSearchParams(params)
  return render(createElement(SWRConfig, { value: { provider: () => new Map(), dedupingInterval: 0 } },
    createElement(SearchPageInner)))
}

describe('search exact-match helpers', () => {
  it('shows the notice only on a reported zero exact count with results', () => {
    expect(showNoExactNotice({ total: 312, exactMatchTotal: 0, searchType: 'all' })).toBe(true)
    expect(showNoExactNotice({ total: 312, exactMatchTotal: 2, searchType: 'all' })).toBe(false)
    expect(showNoExactNotice({ total: 312, exactMatchTotal: undefined, searchType: 'all' })).toBe(false)
    expect(showNoExactNotice({ total: 0, exactMatchTotal: 0, searchType: 'all' })).toBe(false)
    expect(showNoExactNotice({ total: 1, exactMatchTotal: 0, searchType: 'isbn' })).toBe(false)
  })
  it('drops the last word for a title-only retry', () => {
    expect(titleOnlyQuery('음악의 쓰임 조혜림')).toBe('음악의 쓰임')
    expect(titleOnlyQuery(' 베네딕트   비밀클럽 ')).toBe('베네딕트')
    expect(titleOnlyQuery('비밀클럽')).toBeNull()
  })
  it('builds an encoded National Library search link', () => {
    expect(nationalLibrarySearchUrl(' 베네딕트 비밀클럽 ')).toBe(
      'https://www.nl.go.kr/NL/contents/search.do?kwd=%EB%B2%A0%EB%84%A4%EB%94%95%ED%8A%B8+%EB%B9%84%EB%B0%80%ED%81%B4%EB%9F%BD'
    )
  })
  it('places the similar divider only after an exact-first prefix', () => {
    expect(similarDividerIndex([{ exactMatch: true }, { exactMatch: false }, { exactMatch: false }])).toBe(1)
    expect(similarDividerIndex([{ exactMatch: false }, { exactMatch: false }])).toBe(0)
    expect(similarDividerIndex([{ exactMatch: true }, { exactMatch: true }])).toBe(-1)
    expect(similarDividerIndex([{ exactMatch: false }, { exactMatch: true }])).toBe(-1)
    expect(similarDividerIndex([{}, {}])).toBe(-1)
  })
  it('describes exact state for analytics, null when the API did not say', () => {
    expect(exactMatchAnalytics(312, 0)).toEqual({ exactMatchTotal: 0, hasExactMatch: false, noExactNotice: true })
    expect(exactMatchAnalytics(5, 2)).toEqual({ exactMatchTotal: 2, hasExactMatch: true, noExactNotice: false })
    expect(exactMatchAnalytics(5, undefined)).toEqual({ exactMatchTotal: null, hasExactMatch: null, noExactNotice: false })
  })
  it('parses optional exact fields and rejects inconsistent ones', () => {
    const base = { items: similar, total: 2, page: 1, pageSize: 10 }
    expect(parseSearchResult({ data: { ...base, exactMatchTotal: 0 } }).data).toMatchObject({ exactMatchTotal: 0 })
    expect(parseSearchResult({ data: { ...base, exactMatchTotal: 0 } }).data.items[0]).toMatchObject({ exactMatch: false })
    expect(parseSearchResult({ data: { items: [book('9788936434120', '책')], total: 1, page: 1, pageSize: 10 } }).data)
      .not.toHaveProperty('exactMatchTotal')
    expect(() => parseSearchResult({ data: { ...base, exactMatchTotal: 3 } })).toThrow()
    expect(() => parseSearchResult({ data: { ...base, items: [{ ...similar[0], exactMatch: 'yes' }] } })).toThrow()
  })
})

describe('search page with no exact match', () => {
  it('shows the notice, next actions and a similar-books label above the results', async () => {
    respond({ items: similar, total: 312, exactMatchTotal: 0 })
    mount('q=베네딕트+비밀클럽')
    const notice = await screen.findByRole('region', { name: '정확히 일치하는 책을 찾지 못했어요' })
    expect(within(notice).getByRole('link', { name: /국립중앙도서관/ }).getAttribute('href')).toBe(
      nationalLibrarySearchUrl('베네딕트 비밀클럽'))
    expect(within(notice).getByRole('link', { name: /희망도서/ }).getAttribute('href')).toBe('/libraries')
    expect(screen.getByRole('heading', { name: '비슷한 책' })).toBeDefined()
    expect(trackEvent).toHaveBeenCalledWith('search_result_view', expect.objectContaining({
      total: 312, exactMatchTotal: 0, hasExactMatch: false, noExactNotice: true,
    }))
    const result = screen.getByRole('link', { name: /ISBN 9788936434120/ })
    result.addEventListener('click', (event) => event.preventDefault()) // jsdom cannot navigate
    fireEvent.click(result)
    expect(trackEvent).toHaveBeenCalledWith('book_result_click', expect.objectContaining({
      exactMatch: false, surface: 'similar_results',
    }))
  })
  it('title-only retry searches the title field without the last word', async () => {
    respond({ items: similar, total: 40, exactMatchTotal: 0 })
    mount('q=음악의+쓰임+조혜림')
    fireEvent.click(await screen.findByRole('button', { name: /제목만으로 다시 검색/ }))
    const target = new URL(navigation.push.mock.calls[0]?.[0], 'https://example.test')
    expect(target.searchParams.get('q')).toBe('음악의 쓰임')
    expect(target.searchParams.get('searchType')).toBe('title')
    expect(trackEvent).toHaveBeenCalledWith('search_no_exact_action', expect.objectContaining({ action: 'title_only_search' }))
    expect(trackEvent).toHaveBeenCalledWith('search_submit', expect.objectContaining({ source: 'no_exact_notice' }))
  })
  it('exact matches first: no notice, divider before the similar remainder', async () => {
    respond({ items: [book('9788936434427', '베네딕트 비밀 클럽', true), ...similar], total: 3, exactMatchTotal: 1 })
    mount('q=베네딕트+비밀클럽')
    await screen.findByRole('link', { name: /베네딕트 비밀 클럽/ })
    expect(screen.queryByRole('region', { name: '정확히 일치하는 책을 찾지 못했어요' })).toBeNull()
    const list = screen.getAllByRole('listitem').map((li) => li.textContent ?? '')
    expect(list.findIndex((text) => text.startsWith('비슷한 책'))).toBe(1)
    expect(trackEvent).toHaveBeenCalledWith('search_result_view', expect.objectContaining({ exactMatchTotal: 1, hasExactMatch: true, noExactNotice: false }))
  })
  it.each([
    ['all similar', similar, 0, 0],
    ['exact first', [book('9780000000019', '정확한 책', true), ...similar], 1, 1],
  ] as const)('keeps the similar-books split for %s when a refresh on return fails', async (_name, items, exact, before) => {
    respond({ items, total: 12, exactMatchTotal: exact })
    mount('q=베네딕트+비밀클럽')
    await screen.findByRole('heading', { name: '비슷한 책' })
    fetchMock.mockImplementation(async () => new Response('unavailable', { status: 503 }))
    vi.setSystemTime(Date.now() + 6000) // past SWR's 5s focus throttle
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    expect(await screen.findByText(/이전에 불러온 결과/)).toBeDefined()
    const heading = screen.getByRole('heading', { name: '비슷한 책' })
    const links = screen.getAllByRole('link', { name: /ISBN/ })
    expect(links.filter((link) => link.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING))
      .toHaveLength(before)
    expect(links).toHaveLength(items.length)
    expect(screen.queryAllByRole('heading', { name: /정확히 일치/ })).toHaveLength(exact === 0 ? 1 : 0)
  })
  it('older API responses without exact fields keep the previous view', async () => {
    respond({ items: similar.map(({ exactMatch: _exact, ...rest }) => rest), total: 2 })
    mount('q=베네딕트+비밀클럽')
    await screen.findByRole('link', { name: /ISBN 9788936434120/ })
    expect(screen.queryByRole('region', { name: '정확히 일치하는 책을 찾지 못했어요' })).toBeNull()
    expect(screen.queryByRole('heading', { name: '비슷한 책' })).toBeNull()
    expect(trackEvent).toHaveBeenCalledWith('search_result_view', expect.objectContaining({ exactMatchTotal: null, hasExactMatch: null }))
  })
})
