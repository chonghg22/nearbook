// @vitest-environment jsdom
import { createElement as h } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LocationProvider, useLocationContext } from '@/lib/use-location-context'
import { LibraryBookSearch, librarySearchHref } from '@/components/library/library-book-search'
import { trackEvent } from '@/lib/analytics'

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

  it('searches and makes this library the holdings reference location', () => {
    render(h(LocationProvider, null, h(Probe), h(LibraryBookSearch, { library })))
    const input = screen.getByLabelText('이 도서관에서 책 찾기')
    fireEvent.change(input, { target: { value: '  엉덩이 탐정 ' } })
    fireEvent.submit(input.closest('form')!)

    expect(push).toHaveBeenCalledWith('/search?q=%EC%97%89%EB%8D%A9%EC%9D%B4+%ED%83%90%EC%A0%95')
    expect(context.location).toMatchObject({ mode: 'library', libraryId: 141029, lat: library.lat, lng: library.lng })
    expect(trackEvent).toHaveBeenCalledWith('library_click', {
      libraryId: '141029',
      action: 'book_search',
      source: 'library_detail',
    })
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
