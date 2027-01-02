// @vitest-environment jsdom
import { createElement as h, type ReactNode } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SWRConfig } from 'swr'
import type { NearbyHolding } from '@nearbook/shared-types'
import { LocationProvider, useLocationContext } from '@/lib/use-location-context'
import { LOCATION_STORAGE_KEY, libraryLocation } from '@/lib/location-state'
import { markOpenedBook } from '@/lib/opened-books'
import { readSearchLibrary, rememberSearchLibrary } from '@/lib/search-library'
import { LocationBar } from '@/components/location-bar'
import { MyLibrarySetting } from '@/components/library/my-library-setting'
import { LibraryStatus } from './book/[isbn]/_components/library-status'
import {
  BookHoldingsProvider,
  MyHoldingsSummary,
} from './book/[isbn]/_components/my-holdings-summary'
import { ResultList } from './search/_components/result-list'
import { trackEvent } from '@/lib/analytics'

const nav = vi.hoisted(() => ({ search: '' }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(nav.search),
}))
vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }))

const isbn = '9788936434120'
const icheon = { id: 141029, name: '이천시립도서관', lat: 37.28, lng: 127.43 }
const wanju = { id: 145001, name: '완주군립도서관', lat: 35.9, lng: 127.16 }
const fetchMock = vi.fn<typeof fetch>()
let current: ReturnType<typeof useLocationContext>
function Probe() {
  current = useLocationContext()
  return null
}
function mount(content: ReactNode) {
  return render(
    h(
      SWRConfig,
      { value: { provider: () => new Map(), revalidateOnFocus: false } },
      h(LocationProvider, null, content, h(Probe))
    )
  )
}
const book = () =>
  mount(h(BookHoldingsProvider, null, h(MyHoldingsSummary), h(LibraryStatus, { isbn })))

function holding(id: number, name: string, status: NearbyHolding['status']): NearbyHolding {
  const now = new Date().toISOString()
  return {
    id,
    name,
    distanceKm: 1,
    status,
    source: 'jeongbonaru:bookExist',
    stale: false,
    hasBook: status === 'unknown' ? null : status !== 'not_held',
    loanAvailable: status === 'unknown' ? null : status === 'available',
    checkedAt: status === 'unknown' ? null : now,
    lastAttemptAt: now,
    ...{ homepage: 'https://lib.example.test/', lat: 37.2, lng: 127.4 },
  }
}
function answer(rows: NearbyHolding[], nearbyCount = rows.length) {
  const count = (status: string) => rows.filter((row) => row.status === status).length
  return Response.json({
    libraries: rows,
    holdings: {
      source: 'jeongbonaru:bookExist',
      nearbyCount,
      attemptedCount: rows.length,
      checkedCount: rows.length - count('unknown'),
      heldCount: rows.filter((row) => row.hasBook).length,
      availableCount: count('available'),
      borrowedCount: count('borrowed'),
      notHeldCount: count('not_held'),
      unknownCount: count('unknown'),
      uncheckedCount: nearbyCount - rows.length,
      limited: nearbyCount > rows.length,
    },
  })
}
const save = (library: typeof icheon) =>
  localStorage.setItem(LOCATION_STORAGE_KEY, JSON.stringify(libraryLocation(library)))
const holdingUrls = () =>
  fetchMock.mock.calls
    .map(([url]) => new URL(String(url), 'https://example.test'))
    .filter((url) => url.pathname.endsWith('/holdings'))
const events = (type: string) =>
  vi
    .mocked(trackEvent)
    .mock.calls.filter(([name]) => name === type)
    .map(([, payload]) => payload)

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  nav.search = ''
  vi.mocked(trackEvent).mockClear()
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  cleanup()
  // Module memory must not leak a temporary library into the next test.
  localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('library page setting', () => {
  const setting = (library = icheon) => h(MyLibrarySetting, { library, loginHref: '/login?next=x' })
  it('sets, survives a reload, and clears; login is offered only afterwards', async () => {
    const view = mount(setting())
    expect(screen.queryByRole('link', { name: /로그인/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '내 도서관으로 설정' }))
    expect(screen.getByText('내 도서관으로 설정했습니다')).toBeTruthy()
    expect(
      screen.getByRole('link', { name: '로그인하고 알림용 도서관 등록' }).getAttribute('href')
    ).toBe('/login?next=x')
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: '다른 곳으로 변경' }))
    )
    view.unmount()
    mount(setting())
    expect(screen.getByText('내 도서관으로 설정했습니다')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '설정 해제' }))
    expect(localStorage.getItem(LOCATION_STORAGE_KEY)).toBeNull()
    expect(current.isSet).toBe(false)
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: '내 도서관으로 설정' })
      )
    )
  })
  it('names the library that would be replaced', () => {
    save(wanju)
    mount(setting())
    expect(screen.getByText(/지금 내 도서관은 완주군립도서관입니다/)).toBeTruthy()
  })
  it('hides the setting without coordinates but keeps the login route', () => {
    mount(h(MyLibrarySetting, { library: { ...icheon, lat: null }, loginHref: '/login' }))
    expect(screen.queryByRole('button', { name: '내 도서관으로 설정' })).toBeNull()
    expect(screen.getByRole('link', { name: '로그인하고 알림용 도서관 등록' })).toBeTruthy()
  })
  it('says so when the browser refuses to store the choice, and still applies it', () => {
    mount(setting())
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    fireEvent.click(screen.getByRole('button', { name: '내 도서관으로 설정' }))
    expect(current.location).toMatchObject({ libraryId: icheon.id })
    expect(screen.getByText(/저장하지 못했습니다/)).toBeTruthy()
    expect(screen.queryByText(/이 브라우저에만 저장됩니다/)).toBeNull()
  })
  it('records only the kind of reference', () => {
    mount(setting())
    fireEvent.click(screen.getByRole('button', { name: '내 도서관으로 설정' }))
    fireEvent.click(screen.getByRole('button', { name: '설정 해제' }))
    expect(events('reference_set')).toEqual([{ referenceKind: 'library' }])
    expect(events('reference_clear')).toEqual([{ referenceKind: 'library' }])
  })
})

describe('picker', () => {
  const regionReply = (data: unknown[], center: unknown = { lat: 37, lng: 127, zoom: 13 }) =>
    Response.json({ data, center: data.length ? center : null, limited: false })
  async function openDistrict() {
    mount(h(LocationBar))
    fireEvent.click(screen.getByRole('button', { name: '내 동네·도서관 고르기' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: '경기도' }))
    fireEvent.click(within(dialog).getByRole('button', { name: '이천시' }))
    return dialog
  }
  it('reaches a library through province and district', async () => {
    fetchMock.mockResolvedValue(regionReply([{ ...icheon, address: '경기도 이천시 설봉로 1' }]))
    const dialog = await openDistrict()
    fireEvent.click(await within(dialog).findByRole('button', { name: /이천시립도서관/ }))
    expect(current.location).toMatchObject({ mode: 'library', libraryId: icheon.id })
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: '지역·도서관 변경' }))
    )
  })
  it('explains a district without libraries instead of setting an empty place', async () => {
    fetchMock.mockResolvedValue(regionReply([]))
    const dialog = await openDistrict()
    expect(await within(dialog).findByText(/아직 등록된 도서관이 없습니다/)).toBeTruthy()
    expect(within(dialog).queryByRole('button', { name: /전체를 내 동네로/ })).toBeNull()
  })
  it('a failed list is not an empty district, and can be retried', async () => {
    fetchMock.mockResolvedValueOnce(new Response('', { status: 503 }))
    fetchMock.mockResolvedValue(regionReply([{ ...icheon, address: '경기도 이천시 1' }]))
    const dialog = await openDistrict()
    expect((await within(dialog).findByRole('alert')).textContent).toContain('없다는 뜻은 아닙니다')
    fireEvent.click(within(dialog).getByRole('button', { name: '다시 시도' }))
    expect(await within(dialog).findByRole('button', { name: /전체를 내 동네로/ })).toBeTruthy()
  })
  it('clears from inside the dialog', async () => {
    save(icheon)
    mount(h(LocationBar))
    fireEvent.click(screen.getByRole('button', { name: '지역·도서관 변경' }))
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: '설정 해제' })
    )
    expect(current.isSet).toBe(false)
    expect(screen.getByRole('button', { name: '내 동네·도서관 고르기' })).toBeTruthy()
  })
})

describe('book page', () => {
  it('asks once for my library first and pins it above better-placed libraries', async () => {
    save(icheon)
    fetchMock.mockResolvedValue(
      answer([holding(icheon.id, icheon.name, 'borrowed'), holding(2, '옆도서관', 'available')])
    )
    book()
    const card = await screen.findByRole('article', { name: '내 도서관 이천시립도서관' })
    expect(holdingUrls()).toHaveLength(1)
    expect(holdingUrls()[0]!.searchParams.get('libraryId')).toBe(String(icheon.id))
    const other = screen.getByRole('link', { name: '옆도서관' })
    expect(card.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getAllByRole('link', { name: '이천시립도서관' })).toHaveLength(1)
    expect(screen.getByText('내 도서관을 포함한 수입니다.')).toBeTruthy()
    expect(events('holdings_request_completed')[0]).toMatchObject({ referenceKind: 'library' })
    expect(JSON.stringify(vi.mocked(trackEvent).mock.calls)).not.toMatch(/이천|37\.28|127\.43/)
  })
  it('an unknown answer for my library never reads as absence', async () => {
    save(icheon)
    fetchMock.mockImplementation(async () => answer([holding(icheon.id, icheon.name, 'unknown')]))
    markOpenedBook(isbn)
    book()
    const card = await screen.findByRole('article', { name: '내 도서관 이천시립도서관' })
    expect(card.textContent).toContain('책이 없다는 뜻은 아닙니다')
    expect(card.textContent).not.toContain('미소장')
    fireEvent.click(within(card).getByRole('button', { name: '다시 확인' }))
    await waitFor(() => expect(holdingUrls()).toHaveLength(2))
  })
  it('works with an API that does not know libraryId and left my library out', async () => {
    save(icheon)
    fetchMock.mockResolvedValue(answer([holding(2, '옆도서관', 'not_held')], 12))
    book()
    const card = await screen.findByRole('article', { name: '내 도서관 이천시립도서관' })
    expect(card.textContent).toContain('책이 없다는 뜻은 아닙니다')
    expect(screen.queryByText('내 도서관을 포함한 수입니다.')).toBeNull()
  })
  it('states the Seoul fallback and sends no library when nothing is chosen', async () => {
    fetchMock.mockResolvedValue(answer([holding(2, '서울도서관', 'available')], 30))
    book()
    expect(await screen.findByRole('link', { name: '서울도서관' })).toBeTruthy()
    expect(screen.getByText(/아래는 서울특별시 기준 결과입니다/)).toBeTruthy()
    expect(screen.getByRole('heading', { name: '서울특별시 기준 결과' })).toBeTruthy()
    expect(holdingUrls()[0]!.searchParams.has('libraryId')).toBe(false)
    expect(events('holdings_request_completed')[0]).toMatchObject({ referenceKind: 'none' })
  })
  it('offers a wider radius when the area has only one or two libraries, without asking by itself', async () => {
    save(icheon)
    fetchMock.mockImplementation(async () => answer([holding(icheon.id, icheon.name, 'available')]))
    book()
    expect(await screen.findByText(/반경 5km 안에 등록된 도서관이 1곳뿐입니다/)).toBeTruthy()
    expect(holdingUrls()).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: '10km로 넓혀보기' }))
    await waitFor(() => expect(holdingUrls()[1]?.searchParams.get('radius')).toBe('10'))
  })
  it('uses the searched library once, keeps mine, and returns to mine without the marker', async () => {
    save(icheon)
    nav.search = `base=${rememberSearchLibrary(libraryLocation(wanju)!)}`
    fetchMock.mockImplementation(async () => answer([holding(wanju.id, wanju.name, 'available')]))
    const view = book()
    expect(
      await screen.findByRole('article', { name: '이번 검색 도서관 완주군립도서관' })
    ).toBeTruthy()
    expect(holdingUrls()[0]!.searchParams.get('libraryId')).toBe(String(wanju.id))
    expect(screen.getByText(/저장된 설정\(이천시립도서관\)은 그대로입니다/)).toBeTruthy()
    expect(screen.getByRole('link', { name: '내 도서관 기준으로 보기' }).getAttribute('href')).toBe(
      `/book/${isbn}`
    )
    expect(JSON.parse(localStorage.getItem(LOCATION_STORAGE_KEY)!).libraryId).toBe(icheon.id)
    view.unmount()
    nav.search = ''
    book()
    await screen.findByRole('article', { name: /내 도서관 이천시립도서관/ })
    expect(holdingUrls()[1]!.searchParams.get('libraryId')).toBe(String(icheon.id))
  })
  it('an unknown marker from someone else falls back to the saved choice', async () => {
    save(icheon)
    nav.search = 'base=someoneelse'
    fetchMock.mockResolvedValue(answer([holding(icheon.id, icheon.name, 'available')]))
    book()
    expect(await screen.findByRole('article', { name: '내 도서관 이천시립도서관' })).toBeTruthy()
  })
  it('choosing a library ends the temporary reference', async () => {
    const base = rememberSearchLibrary(libraryLocation(wanju)!)
    nav.search = `base=${base}`
    fetchMock.mockImplementation(async () => answer([holding(wanju.id, wanju.name, 'available')]))
    book()
    await screen.findByRole('article', { name: '이번 검색 도서관 완주군립도서관' })
    act(() => void current.selectLibrary(icheon))
    expect(readSearchLibrary(base)).toBeNull()
    expect(await screen.findByRole('article', { name: '내 도서관 이천시립도서관' })).toBeTruthy()
  })
})

describe('temporary search library storage', () => {
  it('works from memory when storage is blocked and ignores damaged storage', () => {
    localStorage.setItem('nearbook_search_library', '{"broken"')
    expect(readSearchLibrary('x')).toBeNull()
    localStorage.setItem(
      'nearbook_search_library',
      '[null,{"key":"x","library":{"libraryId":-1}},3]'
    )
    expect(readSearchLibrary('x')).toBeNull()
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    const key = rememberSearchLibrary(libraryLocation(wanju)!)
    expect(readSearchLibrary(key)).toMatchObject({ libraryId: wanju.id })
  })
  it('search results carry the marker to the book, and nothing otherwise', () => {
    const items = [{ isbn, title: '책', author: null, publisher: null, coverUrl: null }] as never
    const view = render(h(ResultList, { isLoading: false, items, query: '책', base: 'ab12' }))
    expect(screen.getByRole('link', { name: /책/ }).getAttribute('href')).toBe(
      `/book/${isbn}?base=ab12`
    )
    view.rerender(h(ResultList, { isLoading: false, items, query: '책' }))
    expect(screen.getByRole('link', { name: /책/ }).getAttribute('href')).toBe(`/book/${isbn}`)
  })
})
