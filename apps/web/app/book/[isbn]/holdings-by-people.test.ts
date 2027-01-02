// @vitest-environment jsdom
import { createElement as h } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { HOLDINGS_CHECK_HEADER } from '@nearbook/shared-types'
import { trackEvent } from '@/lib/analytics'
import { isOpenedByPerson, markBookLinkClick, markOpenedBook } from '@/lib/opened-books'
import { LibraryStatus } from './_components/library-status'
import { BookHoldingsProvider, MyHoldingsSummary } from './_components/my-holdings-summary'

const isbn = '9788954682152'
const mine = { mode: 'library', libraryId: 111314, libraryName: '검증도서관0', label: '검증도서관0', lat: 37.5, lng: 127 }
let location: Record<string, unknown>
vi.mock('@/lib/use-location-context', () => ({
  useLocationContext: () => ({ isLoaded: true, isSet: location.mode === 'library', location }),
}))
vi.mock('@/components/location-bar', () => ({ LocationBar: () => null }))
vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }))

/** Like the API: libraries nobody has asked about come back unknown unless a stored answer exists. */
let stored: number
const fetchMock = vi.fn<typeof fetch>()
const asked = () => fetchMock.mock.calls.map(([, init]) => new Headers(init?.headers).get(HOLDINGS_CHECK_HEADER) === '1')
function answer(init?: RequestInit) {
  const known = new Headers(init?.headers).get(HOLDINGS_CHECK_HEADER) === '1' ? 3 : stored
  const now = new Date().toISOString()
  const libraries = [0, 1, 2].map((i) => ({
    id: 111314 + i, name: `검증도서관${i}`, homepage: 'https://lib.example.test/', lat: 37.5, lng: 127, distanceKm: i,
    status: i < known ? 'available' : 'unknown', hasBook: i < known ? true : null, loanAvailable: i < known ? true : null,
    checkedAt: i < known ? now : null, lastAttemptAt: now, stale: false, source: 'jeongbonaru:bookExist',
  }))
  return Response.json({ libraries, holdings: { nearbyCount: 3, attemptedCount: 3, checkedCount: known, heldCount: known,
    availableCount: known, borrowedCount: 0, notHeldCount: 0, unknownCount: 3 - known, uncheckedCount: 0, limited: false,
    source: 'jeongbonaru:bookExist' } })
}
const mount = () => render(h(BookHoldingsProvider, null, h(MyHoldingsSummary), h(LibraryStatus, { isbn })))
const event = (type: string) => vi.mocked(trackEvent).mock.calls.filter(([name]) => name === type).map(([, payload]) => payload)

beforeEach(() => {
  sessionStorage.clear()
  stored = 0
  location = { mode: 'region', label: '서울특별시', lat: 37.5665, lng: 126.978 }
  vi.mocked(trackEvent).mockClear()
  fetchMock.mockReset().mockImplementation(async (_url, init) => answer(init))
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it('opened from outside: says nobody has checked yet, never absence, and the button checks once', async () => {
  mount()
  expect(await screen.findByText(/이 책이 있는지 아직 확인하지 않았습니다.*책이 없다는 뜻은 아닙니다/)).toBeTruthy()
  expect(asked()).toEqual([false])
  expect(document.body.textContent).not.toMatch(/미소장(?!으로)|확인 불가|확인하지 못|소장 확인 0곳/)
  expect(screen.queryByRole('region', { name: '책을 찾는 다른 방법' })).toBeNull()
  expect(screen.getAllByText('확인 전')).toHaveLength(3)
  expect(event('holdings_request_completed')[0]).toMatchObject({ outcome: 'not_asked', checkedCount: 0 })
  expect(event('library_status_view')).toEqual([])

  fireEvent.click(screen.getByRole('button', { name: '소장 여부 확인하기' }))
  const results = screen.getByRole('group', { name: '주변 도서관 확인 결과' })
  expect(document.activeElement).toBe(results)
  expect(await screen.findByText(/상태 확인 3곳/)).toBeTruthy()
  expect(asked()).toEqual([false, true])
  expect(document.activeElement).toBe(results)
  expect(screen.queryByRole('button', { name: '소장 여부 확인하기' })).toBeNull()
  expect(event('holdings_request_completed')[1]).toMatchObject({ outcome: 'complete' })
  expect(event('library_status_view')).toHaveLength(1)
})

it('stored answers are shown as they are, and only what is missing waits for the button', async () => {
  stored = 3
  const view = mount()
  expect(await screen.findByText(/상태 확인 3곳/)).toBeTruthy()
  expect(screen.queryByRole('button', { name: '소장 여부 확인하기' })).toBeNull()
  view.unmount()
  stored = 1
  mount()
  expect(await screen.findByText(/아직 확인하지 않은 도서관이 있습니다/)).toBeTruthy()
  expect(screen.getByText(/상태 확인 1곳/).textContent).toContain('아직 확인하지 않음 2곳')
  expect(screen.getAllByText('확인 전')).toHaveLength(2)
  expect(asked()).toEqual([false, false])
})

it('a book opened inside the site asks at once, again after a reload, and another book does not', async () => {
  markOpenedBook(isbn)
  mount()
  await screen.findByText(/상태 확인 3곳/)
  cleanup()
  mount()
  await screen.findByText(/상태 확인 3곳/)
  expect(asked()).toEqual([true, true])
  expect(isOpenedByPerson('9791161571195')).toBe(false)
})

it('changing the radius before checking only changes the area; after checking it asks again', async () => {
  mount()
  await screen.findByRole('button', { name: '소장 여부 확인하기' })
  fireEvent.click(screen.getByRole('button', { name: '10km' }))
  await vi.waitFor(() => expect(asked()).toEqual([false, false]))
  fireEvent.click(await screen.findByRole('button', { name: '소장 여부 확인하기' }))
  await screen.findByText(/상태 확인 3곳/)
  expect(String(fetchMock.mock.calls.at(-1)?.[0])).toContain('radius=10')
  fireEvent.click(screen.getByRole('button', { name: '20km' }))
  await vi.waitFor(() => expect(asked()).toEqual([false, false, true, true]))
})

it('retry after a failure counts as asking', async () => {
  fetchMock.mockResolvedValueOnce(new Response('down', { status: 503 }))
  mount()
  fireEvent.click(await screen.findByRole('button', { name: '다시 시도' }))
  await screen.findByText(/상태 확인 3곳/)
  expect(asked()).toEqual([false, true])
})

it('my library and the summary under the title say "not yet", and the card has the button too', async () => {
  location = mine
  mount()
  const card = await screen.findByRole('article', { name: '내 도서관 검증도서관0' })
  expect(card.textContent).toContain('아직 이 도서관의 소장 여부를 확인하지 않았습니다.')
  const summary = screen.getAllByRole('link').find((link) => link.getAttribute('href') === '#library-holdings')!
  await vi.waitFor(() => expect(summary.textContent).toContain('확인 전'))
  expect(summary.textContent).toContain('책이 없다는 뜻은 아닙니다')
  fireEvent.click(card.querySelector('button')!)
  await vi.waitFor(() => expect(summary.textContent).toContain('대출 가능'))
  const pinned = screen.getByRole('group', { name: '내 도서관 확인 결과' })
  expect(document.activeElement).toBe(pinned)
  expect(pinned.contains(screen.getByRole('article', { name: '내 도서관 검증도서관0' }))).toBe(true)
  expect(asked()).toEqual([false, true])
})

it('checked but unanswered keeps the existing wording', async () => {
  markOpenedBook(isbn)
  fetchMock.mockImplementation(async () => answer())
  mount()
  expect(await screen.findByText(/일부 도서관의 보유 현황을 확인하지 못했습니다/)).toBeTruthy()
  expect(screen.getByRole('button', { name: '보유 현황 다시 확인' })).toBeTruthy()
  expect(screen.queryByText('확인 전')).toBeNull()
})

it.each([
  ['the iOS app', () => vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (iPhone) NearBookiOS/1.0.0' })],
  ['the Android app', () => sessionStorage.setItem('nearbook-android-app', '1')],
])('every book in %s is opened by a person', async (_name, enter) => {
  enter()
  mount()
  await screen.findByText(/상태 확인 3곳/)
  expect(asked()).toEqual([true])
})

it('marks plain clicks on links to other books only', () => {
  const press = (href: string, init: MouseEventInit = {}, target = '') => {
    sessionStorage.clear()
    document.body.innerHTML = `<a href="${href}" target="${target}"><b>책</b></a>`
    const click = new MouseEvent('click', { bubbles: true, cancelable: true, ...init })
    document.addEventListener('click', markBookLinkClick, true)
    document.body.addEventListener('click', (e) => e.preventDefault(), { once: true })
    act(() => { document.querySelector('b')!.dispatchEvent(click) })
    document.removeEventListener('click', markBookLinkClick, true)
    return isOpenedByPerson(isbn)
  }
  expect(press(`/book/${isbn}`)).toBe(true)
  expect(press(`/book/${isbn}?library=111315`)).toBe(true)
  for (const key of ['metaKey', 'ctrlKey', 'shiftKey'] as const) expect(press(`/book/${isbn}`, { [key]: true })).toBe(false)
  expect(press(`/book/${isbn}`, { button: 1 })).toBe(false)
  expect(press(`/book/${isbn}`, {}, '_blank')).toBe(false)
  expect(press(`https://elsewhere.example/book/${isbn}`)).toBe(false)
  expect(press('/library/111314')).toBe(false)
  // "내 도서관 기준으로 보기" links to the book already on screen.
  window.history.replaceState(null, '', `/book/${isbn}?library=111315`)
  expect(press(`/book/${isbn}`)).toBe(false)
  window.history.replaceState(null, '', '/')
})
