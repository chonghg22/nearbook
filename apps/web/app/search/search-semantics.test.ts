// @vitest-environment jsdom
import { createElement } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { SWRConfig } from 'swr'
import { SearchPageInner } from './_components/search-page-inner'
import { trackEvent } from '@/lib/analytics'
import { hasUsefulAction } from '@/lib/pwa-install-eligibility'

const navigation = vi.hoisted(() => ({ params: new URLSearchParams(), push: vi.fn() }))
vi.mock('next/navigation', () => {
  const router = { push: navigation.push } // stable between renders, like Next's
  return {
    useSearchParams: () => navigation.params,
    useRouter: () => router,
  }
})
vi.mock('next/image', () => ({ default: () => null }))
vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }))
const fetchMock = vi.fn<typeof fetch>()
const items = [
  {
    isbn: '9788936434120',
    title: '소년이 온다',
    author: '지은이: 한강',
    publisher: '창비',
    coverUrl: null,
  },
  {
    isbn: '9788936434410',
    title: '소년이 온다 [큰글자책]',
    author: '한강 (지은이)',
    publisher: '창비',
    coverUrl: null,
  },
  {
    isbn: '9780000000019',
    title: '소년이 온다 필사책',
    author: null,
    publisher: null,
    coverUrl: null,
  },
]
beforeEach(() => {
  vi.mocked(trackEvent).mockClear()
  sessionStorage.clear()
  vi.stubGlobal('fetch', fetchMock)
  navigation.push.mockReset()
  fetchMock.mockImplementation(async () =>
    Response.json({ data: { items, total: 3, page: 1, pageSize: 10 } })
  )
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  fetchMock.mockReset()
})
function mount(params: string) {
  navigation.params = new URLSearchParams(params)
  return render(createElement(SearchPageInner), {
    wrapper: ({ children }) =>
      createElement(SWRConfig, { value: { provider: () => new Map(), dedupingInterval: 0 } }, children),
  })
}
/** The browser event for coming back from another app or tab, after SWR's 5s focus throttle. */
async function returnToTab() {
  vi.setSystemTime(Date.now() + 6000)
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(0) // SWR refreshes on the next timer tick
  })
}
const lastRequest = () =>
  new URL(String(fetchMock.mock.calls.at(-1)![0]), 'https://example.test').searchParams
it('default discovery stays same-origin and uses a rollout-compatible omitted all type', async () => {
  mount('q=한강')
  await screen.findByRole('link', { name: /ISBN 9788936434120/ })
  expect(hasUsefulAction()).toBe(true)
  expect((screen.getByRole('combobox', { name: '검색 유형' }) as HTMLSelectElement).value).toBe(
    'all'
  )
  const [url, init] = fetchMock.mock.calls[0]!
  expect(String(url)).toMatch(/^\/api\/search\?/)
  expect(new URL(String(url), 'https://example.test').searchParams.has('searchType')).toBe(false)
  expect(init?.credentials).toBe('same-origin')
})
it.each(['title', 'author', 'publisher'])(
  'selected %s goes to the actual API request',
  async (type) => {
    mount(`q=한강&searchType=${type}`)
    await screen.findByRole('link', { name: /ISBN 9788936434120/ })
    expect(
      new URL(String(fetchMock.mock.calls[0]?.[0]), 'https://example.test').searchParams.get(
        'searchType'
      )
    ).toBe(type)
  }
)
it.each(['8936434128', '978-89-364-3412-0'])(
  'detects %s and displays canonical ISBN and selector',
  async (q) => {
    mount(new URLSearchParams({ q }).toString())
    await screen.findByRole('link', { name: /ISBN 9788936434120/ })
    const sent = new URL(String(fetchMock.mock.calls[0]?.[0]), 'https://example.test').searchParams
    expect(sent.get('q')).toBe('9788936434120')
    expect(sent.get('searchType')).toBe('isbn')
    expect((screen.getByRole('combobox', { name: '검색 유형' }) as HTMLSelectElement).value).toBe(
      'isbn'
    )
    expect(screen.getByText(/ISBN을 감지해/).textContent).toContain('9788936434120')
  }
)
it.each(['q=9788936434121&searchType=isbn', 'q=9788936434121'])(
  'invalid ISBN %s shows input guidance without fetching or claiming zero results',
  (params) => {
    mount(params)
    expect(screen.getByRole('alert').textContent).toContain('체크 숫자가 유효한')
    expect(fetchMock).not.toHaveBeenCalled()
    expect(screen.queryByText(/검색결과 0건/)).toBeNull()
  }
)
it('shows distinct ISBNs and title-evidence edition badges without inventing regular edition', async () => {
  mount('q=소년이+온다')
  await screen.findByRole('link', { name: /ISBN 9788936434120/ })
  expect(screen.getByText('큰글자 표기')).toBeDefined()
  expect(screen.getByText('필사 표기')).toBeDefined()
  expect(screen.queryByText('일반판')).toBeNull()
  expect(screen.getByText(/표기가 없는 책의 판본을 확정/)).toBeDefined()
  expect(screen.getByRole('link', { name: /ISBN 9788936434410/ }).getAttribute('href')).toBe(
    '/book/9788936434410'
  )
  expect(screen.getAllByTitle('지은이: 한강')[0]?.textContent).toBe('한강 · 창비')
})
it('filter navigation preserves query/type and resets the page before the next request', async () => {
  fetchMock.mockImplementation(async () => Response.json({ data: { items, total: 30, page: 3, pageSize: 10 } }))
  mount('q=한강&page=3')
  await screen.findByRole('link', { name: /ISBN 9788936434120/ })
  fireEvent.change(screen.getByRole('combobox', { name: '검색 유형' }), {
    target: { value: 'author' },
  })
  const target = new URL(navigation.push.mock.calls[0]?.[0], 'https://example.test')
  expect(target.searchParams.get('q')).toBe('한강')
  expect(target.searchParams.get('searchType')).toBe('author')
  expect(target.searchParams.get('page')).toBe('1')
})
it('automatic ISBN mode does not stick when submitting a new title query', async () => {
  mount('q=8936434128')
  await screen.findByRole('link', { name: /ISBN 9788936434120/ })
  fireEvent.change(screen.getByRole('textbox', { name: '검색어' }), {
    target: { value: '소년이 온다' },
  })
  fireEvent.submit(screen.getByRole('search'))
  const target = new URL(navigation.push.mock.calls[0]?.[0], 'https://example.test')
  expect(target.searchParams.get('q')).toBe('소년이 온다')
  expect(target.searchParams.has('searchType')).toBe(false)
})
it.each(['all', 'title', 'isbn'])(
  'an ISBN search requested as %s keeps that type through sort, paging and a new title query',
  async (type) => {
    fetchMock.mockImplementation(async () => Response.json({ data: { items, total: 20, page: 1, pageSize: 10 } }))
    const view = mount(new URLSearchParams({ q: '8936434128', ...(type !== 'all' && { searchType: type }) }).toString())
    const followNavigation = () => {
      navigation.params = new URL(navigation.push.mock.calls.at(-1)![0], 'https://example.test').searchParams
      view.rerender(createElement(SearchPageInner))
      return navigation.params
    }
    await screen.findByRole('link', { name: /ISBN 9788936434120/ })
    fireEvent.change(screen.getByRole('combobox', { name: '정렬' }), { target: { value: 'recent' } })
    expect(followNavigation().get('searchType')).toBe(type)
    await screen.findByRole('link', { name: /ISBN 9788936434120/ })
    expect(Object.fromEntries(lastRequest())).toMatchObject({ q: '9788936434120', searchType: 'isbn', sort: 'recent' })
    fireEvent.click(screen.getByRole('button', { name: '2 페이지' }))
    expect(followNavigation().get('searchType')).toBe(type)
    await screen.findByRole('link', { name: /ISBN 9788936434120/ })
    expect(Object.fromEntries(lastRequest())).toMatchObject({ q: '9788936434120', searchType: 'isbn', page: '2' })

    fireEvent.change(screen.getByRole('textbox', { name: '검색어' }), { target: { value: '소년이 온다' } })
    fireEvent.submit(screen.getByRole('search'))
    const requests = fetchMock.mock.calls.length
    followNavigation()
    if (type === 'isbn') {
      // The user chose ISBN, so a title is still invalid input.
      expect(screen.getByRole('alert').textContent).toContain('체크 숫자가 유효한')
      expect(fetchMock).toHaveBeenCalledTimes(requests)
    } else {
      await screen.findByRole('link', { name: /ISBN 9788936434120/ })
      expect(lastRequest().get('q')).toBe('소년이 온다')
      expect(lastRequest().get('searchType')).toBe(type === 'all' ? null : type)
      expect(screen.queryByRole('alert')).toBeNull()
    }
  }
)
it.each(['503', 'timeout'])(
  'returning to the tab with a %s failure keeps the count, results and paging, then retry replaces them',
  async (failure) => {
    vi.useFakeTimers()
    const page = (item: (typeof items)[number], total: number) =>
      Response.json({ data: { items: [item], total, page: 2, pageSize: 10 } })
    fetchMock
      .mockImplementationOnce(async () => page(items[0]!, 25))
      .mockImplementationOnce(() => failure === '503'
        ? Promise.resolve(new Response('unavailable', { status: 503 }))
        : new Promise(() => {}))
      .mockImplementationOnce(async () => page(items[1]!, 26))
    await act(async () => { mount('q=소년이+온다&page=2') })
    await returnToTab()
    if (failure === 'timeout') await act(async () => { await vi.advanceTimersByTimeAsync(15000) })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('status').textContent).toContain('이전에 불러온 결과')
    expect(screen.getByText(/검색결과 25건/)).toBeDefined()
    expect(screen.queryByText(/검색 결과를 불러오지 못했습니다/)).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('link', { name: /ISBN 9788936434120/ })).toBeDefined()
    expect(screen.getByRole('button', { name: '3 페이지' })).toBeDefined()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '다시 시도' })) })
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.queryByRole('button', { name: '다시 시도' })).toBeNull()
    expect(screen.getByText(/검색결과 26건/)).toBeDefined()
    expect(screen.queryByRole('link', { name: /ISBN 9788936434120/ })).toBeNull()
    expect(screen.getByRole('link', { name: /ISBN 9788936434410/ })).toBeDefined()
  }
)
it('previous results are not carried into a changed query that fails', async () => {
  const view = mount('q=소년이+온다')
  await screen.findByRole('link', { name: /ISBN 9788936434120/ })
  fetchMock.mockImplementation(async () => new Response('unavailable', { status: 503 }))
  navigation.params = new URLSearchParams({ q: '다른 제목' })
  view.rerender(createElement(SearchPageInner))
  expect((await screen.findByRole('alert')).textContent).toContain('검색 결과가 없다는 뜻은 아닙니다')
  expect(lastRequest().get('q')).toBe('다른 제목')
  expect(screen.queryByRole('link', { name: /ISBN 9788936434120/ })).toBeNull()
  expect(screen.queryByText(/이전에 불러온 결과/)).toBeNull()
  expect(screen.getAllByRole('button', { name: '다시 시도' })).toHaveLength(1)
})
it('new API failures are still errors, not a normal empty search', async () => {
  fetchMock.mockImplementation(async () => new Response('unavailable', { status: 503 }))
  mount('q=소년이+온다')
  expect((await screen.findByRole('alert')).textContent).toContain(
    '검색 결과가 없다는 뜻은 아닙니다'
  )
  expect(screen.queryByText('검색 결과가 없어요.')).toBeNull()
  expect(trackEvent).toHaveBeenCalledWith('search_request_failed', expect.objectContaining({ errorKind: 'http', httpStatus: 503 }))
  expect(vi.mocked(trackEvent).mock.calls.some(([type]) => type === 'search_result_view')).toBe(false)
})

it('initial loading never displays a confirmed zero or empty message', () => {
  fetchMock.mockImplementation(() => new Promise(() => {}))
  mount('q=제목')
  expect(screen.getByText(/검색 중/)).toBeDefined()
  expect(screen.queryByText(/검색결과 0건/)).toBeNull()
  expect(screen.queryByText('검색 결과가 없어요.')).toBeNull()
})
it('cold enrichment polls then shows results without an interim false zero', async () => {
  vi.useFakeTimers()
  fetchMock.mockImplementationOnce(async () => Response.json({ data: { items: [], total: 0, page: 1, pageSize: 10, enrichmentPending: true } }))
  await act(async () => { mount('q=새로운+제목') })
  expect(screen.getByRole('status').textContent).toContain('확인하고 있습니다')
  expect(trackEvent).toHaveBeenCalledWith('search_request_completed', expect.objectContaining({ outcome: 'pending' }))
  expect(vi.mocked(trackEvent).mock.calls.some(([type]) => type === 'search_result_view')).toBe(false)
  expect(hasUsefulAction()).toBe(false)
  expect(screen.queryByText(/검색결과 0건/)).toBeNull()
  expect(screen.queryByText('검색 결과가 없어요.')).toBeNull()
  await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
  expect(fetchMock).toHaveBeenCalledTimes(2)
  expect(screen.getByRole('link', { name: /ISBN 9788936434120/ })).toBeDefined()
  expect(screen.queryByRole('status')).toBeNull()
  await act(async () => { await vi.advanceTimersByTimeAsync(10_000) })
  expect(fetchMock).toHaveBeenCalledTimes(2)
})
it('polling is capped at 15 and stops on unmount, with manual retry available', async () => {
  vi.useFakeTimers()
  fetchMock.mockImplementation(async () => Response.json({ data: { items: [], total: 0, page: 1, pageSize: 10, enrichmentPending: true } }))
  let view!: ReturnType<typeof mount>
  await act(async () => { view = mount('q=지연+제목') })
  for (let i = 0; i < 15; i++) await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
  expect(fetchMock).toHaveBeenCalledTimes(16)
  expect(screen.getByRole('status').textContent).toContain('지연되고 있습니다')
  await act(async () => { await vi.advanceTimersByTimeAsync(10_000) })
  expect(fetchMock).toHaveBeenCalledTimes(16)
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '다시 시도' })) })
  expect(fetchMock).toHaveBeenCalledTimes(17)
  view.unmount()
  await act(async () => { await vi.advanceTimersByTimeAsync(10_000) })
  expect(fetchMock).toHaveBeenCalledTimes(17)
})
it('provider failure after a cold search shows retry, not absence', async () => {
  fetchMock.mockImplementation(async () => Response.json({ data: { items: [], total: 0, page: 1, pageSize: 10, enrichmentFailed: true } }))
  mount('q=실패+제목')
  expect((await screen.findByRole('alert')).textContent).toContain('검색 결과가 없다는 뜻은 아닙니다')
  expect(hasUsefulAction()).toBe(false)
  expect(screen.getByRole('button', { name: '다시 시도' })).toBeDefined()
  expect(screen.queryByText('검색 결과가 없어요.')).toBeNull()
})
it('valid completed zero remains an empty search rather than an error', async () => {
  fetchMock.mockImplementation(async () => Response.json({ data: { items: [], total: 0, page: 1, pageSize: 10, enrichmentPending: false } }))
  mount('q=완료+제목')
  expect(await screen.findByText('검색 결과가 없어요.')).toBeDefined()
  expect(trackEvent).toHaveBeenCalledWith('search_result_view', expect.objectContaining({ zeroResult: true, total: 0 }))
  expect(hasUsefulAction()).toBe(false)
  expect(screen.queryByRole('alert')).toBeNull()
})
it('out-of-range old bookmarks offer first-page navigation, not book absence', async () => {
  fetchMock.mockImplementation(async () => Response.json({ data: { items: [], total: 3, page: 99, pageSize: 10 } }))
  mount('q=한강&page=99')
  const first = await screen.findByRole('button', { name: '첫 페이지로 돌아가기' })
  expect(screen.queryByText('검색 결과가 없어요.')).toBeNull()
  expect(screen.queryByRole('navigation', { name: '페이지 네비게이션' })).toBeNull()
  fireEvent.click(first)
  expect(new URL(navigation.push.mock.calls[0]?.[0], 'https://example.test').searchParams.get('page')).toBe('1')
})
it('page count is based on returned index total and invalid page input defaults to one', async () => {
  fetchMock.mockImplementation(async () => Response.json({ data: { items, total: 11, page: 1, pageSize: 10 } }))
  mount('q=한강&page=NaN')
  await screen.findByRole('link', { name: /ISBN 9788936434120/ })
  expect(new URL(String(fetchMock.mock.calls[0]?.[0]), 'https://example.test').searchParams.get('page')).toBe('1')
  expect(screen.getByRole('button', { name: '2 페이지' })).toBeDefined()
  expect(screen.queryByRole('button', { name: '3 페이지' })).toBeNull()
})
it('sorting an ISBN search from a library page keeps that library and does not pin the detected ISBN type', async () => {
  const view = mount('q=8936434128&base=ab12')
  await screen.findByRole('link', { name: /ISBN 9788936434120/ })
  fireEvent.change(screen.getByRole('combobox', { name: '정렬' }), { target: { value: 'recent' } })
  navigation.params = new URL(navigation.push.mock.calls.at(-1)![0], 'https://example.test').searchParams
  expect(Object.fromEntries(navigation.params)).toMatchObject({ base: 'ab12', searchType: 'all', sort: 'recent' })

  // The library only changes: the next sort must carry the new one, not the first render's.
  navigation.params = new URLSearchParams('q=8936434128&base=cd34')
  view.rerender(createElement(SearchPageInner))
  await screen.findByRole('link', { name: /ISBN 9788936434120/ })
  fireEvent.change(screen.getByRole('combobox', { name: '정렬' }), { target: { value: 'recent' } })
  expect(new URL(navigation.push.mock.calls.at(-1)![0], 'https://example.test').searchParams.get('base')).toBe('cd34')
})
it('results kept after a failed refresh still open books for the library the search came from', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  mount('q=소년이 온다&base=ab12')
  await screen.findByRole('link', { name: /ISBN 9788936434120/ })
  fetchMock.mockImplementation(async () => new Response(null, { status: 503 }))
  await returnToTab()
  await screen.findByText(/이전에 불러온 결과/)
  expect(screen.getByRole('link', { name: /ISBN 9788936434120/ }).getAttribute('href')).toBe('/book/9788936434120?base=ab12')
})
