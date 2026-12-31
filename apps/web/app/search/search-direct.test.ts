// @vitest-environment jsdom
import { createElement } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SWRConfig } from 'swr'
import { DIRECT_SEARCH_HEADER } from '@nearbook/shared-types'
import { SearchPageInner } from './_components/search-page-inner'
import { SearchBar } from '@/components/search/search-bar'
import { DirectSearchForm } from '@/components/search/direct-search-form'
import { isDirectSearch, markDirectSearch } from '@/lib/direct-search'

const navigation = vi.hoisted(() => ({ params: new URLSearchParams(), push: vi.fn() }))
vi.mock('next/navigation', () => {
  const router = { push: navigation.push }
  return { useSearchParams: () => navigation.params, useRouter: () => router }
})
vi.mock('next/image', () => ({ default: () => null }))
vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }))

const fetchMock = vi.fn<typeof fetch>()
const item = { isbn: '9788936434120', title: '소년이 온다', author: '한강', publisher: '창비', coverUrl: null }
let total = 30
beforeEach(() => {
  total = 30
  sessionStorage.clear()
  navigation.push.mockReset()
  vi.stubGlobal('fetch', fetchMock)
  fetchMock.mockImplementation(async (_url, init) => {
    const asked = new Headers(init?.headers).get(DIRECT_SEARCH_HEADER) === '1'
    return Response.json({ data: { items: total ? [item] : [], total, page: 1, pageSize: 10, enrichmentFailed: !total && !asked } })
  })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  fetchMock.mockReset()
})
function mount(params: string) {
  navigation.params = new URLSearchParams(params)
  return render(createElement(SWRConfig, { value: { provider: () => new Map(), dedupingInterval: 0 } }, createElement(SearchPageInner)))
}
const requests = () => fetchMock.mock.calls.filter(([url]) => String(url).startsWith('/api/search?'))
const sent = () => requests().map(([, init]) => new Headers(init?.headers).get(DIRECT_SEARCH_HEADER))

describe('which searches ask as the visitor', () => {
  it('a link is unmarked, and so are its next page and another order', async () => {
    mount('q=링크 저자')
    fireEvent.click(await screen.findByRole('button', { name: '2 페이지' }))
    fireEvent.change(screen.getByLabelText('정렬'), { target: { value: 'recent' } })
    expect(sent()).toEqual([null])
    expect(isDirectSearch('링크 저자')).toBe(false)
  })
  it('a submitted search is marked for every page and order, in a header and not in the address', async () => {
    markDirectSearch(' 직접  제목 ')
    mount('q=직접 제목&page=2&sort=recent')
    await screen.findByRole('link', { name: /소년이 온다/ })
    expect(sent()).toEqual(['1'])
    expect(String(requests()[0]![0])).not.toMatch(/direct/)
  })
  it('entering the search on screen again sends one new marked request', async () => {
    mount('q=링크로 온 검색')
    await screen.findByRole('link', { name: /소년이 온다/ })
    await act(async () => { fireEvent.submit(screen.getByRole('search')) })
    await screen.findByRole('link', { name: /소년이 온다/ })
    expect(sent()).toEqual([null, '1'])
    expect(navigation.push.mock.calls).toEqual([[`/search?${new URLSearchParams({ q: '링크로 온 검색' })}`]])
  })
  it('retry on an unchecked link result asks once as the visitor', async () => {
    total = 0
    mount('q=색인에 없는 저자')
    fireEvent.click(await screen.findByRole('button', { name: '다시 시도' }))
    expect(await screen.findByText('검색 결과가 없어요.')).toBeDefined()
    expect(sent()).toEqual([null, '1'])
  })
  it('a chosen search type and a popular word are direct; the original link stays a link', async () => {
    mount('q=유형 바꿀 검색')
    await screen.findByRole('link', { name: /소년이 온다/ })
    fireEvent.change(screen.getByLabelText('검색 유형'), { target: { value: 'author' } })
    expect(isDirectSearch('유형 바꿀 검색', 'author')).toBe(true)
    expect(isDirectSearch('유형 바꿀 검색')).toBe(false)
    cleanup()
    mount('')
    fireEvent.click(screen.getByRole('button', { name: '채식주의자' }))
    expect(isDirectSearch('채식주의자')).toBe(true)
  })
  it('the shared search box and the guide form mark what was typed', () => {
    const bar = render(createElement(SearchBar))
    fireEvent.change(screen.getByRole('combobox'), { target: { value: ' 머리글 검색 ' } })
    fireEvent.submit(screen.getByRole('search'))
    expect(isDirectSearch('머리글 검색')).toBe(true)
    bar.unmount()
    const form = render(createElement(DirectSearchForm, null, createElement('input', { name: 'q', defaultValue: '가이드 검색' })))
    const element = form.container.querySelector('form')!
    element.addEventListener('submit', (event) => event.preventDefault()) // jsdom cannot navigate
    fireEvent.submit(element)
    expect(isDirectSearch('가이드 검색')).toBe(true)
    expect(element.getAttribute('action')).toBe('/search')
  })
  it('still works inside the app when storage is blocked, and survives damaged storage', () => {
    sessionStorage.setItem('nearbook:direct-searches', '{broken')
    expect(isDirectSearch('저장소 고장')).toBe(false)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked') })
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })
    markDirectSearch('저장소 막힘')
    expect(isDirectSearch('저장소 막힘')).toBe(true)
  })
  it('keeps the newest 50', () => {
    for (let i = 0; i < 51; i++) markDirectSearch(`제목 ${i}`)
    expect(isDirectSearch('제목 0')).toBe(false)
    expect(isDirectSearch('제목 1')).toBe(true)
    expect(isDirectSearch('제목 50')).toBe(true)
  })
})
