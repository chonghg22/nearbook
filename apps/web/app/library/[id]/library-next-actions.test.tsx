// @vitest-environment jsdom
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LocationProvider, useLocationContext } from '@/lib/use-location-context'
import { LibraryBookSearch, librarySearchHref } from '@/components/library/library-book-search'
import {
  RegionalPopularBooks,
  parseRegionalPopular,
  regionalHeading,
} from '@/components/library/regional-popular-books'
import { trackEvent } from '@/lib/analytics'
import { readSearchLibrary } from '@/lib/search-library'

const push = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }))
vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }))
vi.mock('next/image', () => ({ default: (props: Record<string, unknown>) => h('img', { alt: props.alt }) }))

let context: ReturnType<typeof useLocationContext>
function Probe() {
  context = useLocationContext()
  return null
}

const library = { id: 141029, name: '이천시립도서관', lat: 37.2868263, lng: 127.4368133 }

describe('LibraryBookSearch', () => {
  beforeEach(() => {
    push.mockReset()
    vi.mocked(trackEvent).mockReset()
    localStorage.clear()
  })
  afterEach(cleanup)

  it('searches with a temporary reference and keeps the saved library', () => {
    render(h(LocationProvider, null, h(Probe), h(LibraryBookSearch, { library })))
    act(() => void context.selectLibrary({ id: 111314, name: '서울도서관', lat: 37.56, lng: 126.97 }))
    const input = screen.getByLabelText('이 도서관에서 책 찾기')
    fireEvent.change(input, { target: { value: '  엉덩이 탐정 ' } })
    fireEvent.submit(input.closest('form')!)

    const url = new URL(push.mock.calls[0]![0], 'https://example.test')
    expect(url.searchParams.get('q')).toBe('엉덩이 탐정')
    expect(url.search).not.toContain('141029') // the marker says nothing about the library
    expect(readSearchLibrary(url.searchParams.get('base'))).toMatchObject({ libraryId: 141029, lat: library.lat, lng: library.lng })
    expect(context.location).toMatchObject({ mode: 'library', libraryId: 111314 })
    expect(JSON.parse(localStorage.getItem('nearbook_location_ctx')!)).toMatchObject({ libraryId: 111314 })
    expect(trackEvent).toHaveBeenCalledWith('library_click', {
      libraryId: '141029',
      action: 'book_search',
      source: 'library_detail',
    })
  })

  it('needs no temporary reference when this already is my library', () => {
    render(h(LocationProvider, null, h(Probe), h(LibraryBookSearch, { library })))
    act(() => void context.selectLibrary(library))
    const input = screen.getByLabelText('이 도서관에서 책 찾기')
    fireEvent.change(input, { target: { value: '아몬드' } })
    fireEvent.submit(input.closest('form')!)
    expect(push).toHaveBeenCalledWith(librarySearchHref('아몬드'))
  })

  it('ignores empty queries', () => {
    render(h(LocationProvider, null, h(LibraryBookSearch, { library })))
    fireEvent.submit(screen.getByRole('search'))
    expect(push).not.toHaveBeenCalled()
    expect(trackEvent).not.toHaveBeenCalled()
  })

  it('builds a plain search URL', () => {
    expect(librarySearchHref(' 아몬드 ')).toBe('/search?q=%EC%95%84%EB%AA%AC%EB%93%9C')
  })
})

describe('RegionalPopularBooks', () => {
  const regional = parseRegionalPopular({
    scope: 'sigungu',
    regionLabel: '경기도 이천시',
    libraryCount: 3,
    fetchedAt: '2026-12-19T01:00:00.000Z',
    books: [
      { isbn: '1', title: '엉덩이 탐정. 4, 수수께끼', author: '트롤' },
      { isbn: '2', title: '엉덩이 탐정. 2', author: '트롤' },
      { isbn: '3', title: '아몬드', author: '손원평' },
      { isbn: '', title: 'bad' },
    ],
  })!

  it('renders grouped regional books linking to book detail', () => {
    const html = renderToStaticMarkup(h(RegionalPopularBooks, { data: regional, libraryName: '이천시립도서관' }))
    expect(html).toContain('경기도 이천시 도서관 인기도서')
    expect(html).toContain('다른 도서관 3곳')
    expect(html).toContain('href="/book/1"')
    expect(html).not.toContain('href="/book/2"')
    expect(html).toContain('2·4권 함께 인기')
    expect(html).toContain('href="/book/3"')
  })

  it('labels the national fallback honestly and validates the payload', () => {
    const national = parseRegionalPopular({ scope: 'national', regionLabel: null, libraryCount: 0, fetchedAt: null, books: [{ isbn: '9', title: '소년이 온다' }] })!
    expect(regionalHeading(national)).toBe('전국 도서관 인기 대출 도서')
    const html = renderToStaticMarkup(h(RegionalPopularBooks, { data: national, libraryName: '이천시립도서관' }))
    expect(html).toContain('전국 공공도서관 순위')
    expect(parseRegionalPopular({ scope: 'weird', books: [] })).toBeNull()
    expect(parseRegionalPopular(null)).toBeNull()
    expect(renderToStaticMarkup(h(RegionalPopularBooks, { data: { ...national, books: [] }, libraryName: 'x' }))).toBe('')
  })
})
