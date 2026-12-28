// @vitest-environment jsdom
import { createElement as h } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LocationProvider, useLocationContext } from '@/lib/use-location-context'
import { LibraryBookSearch, librarySearchHref } from '@/components/library/library-book-search'
import { trackEvent } from '@/lib/analytics'
import { readSearchLibrary } from '@/lib/search-library'

const push = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }))
vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }))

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
