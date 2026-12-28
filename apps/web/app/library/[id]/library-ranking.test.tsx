import { createElement as h, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import LibraryPage, { generateMetadata } from './page'

vi.mock('next/image', () => ({ default: (props: Record<string, unknown>) => h('img', { alt: props.alt }) }))
vi.mock('@/components/library/location-map', () => ({ LocationMap: () => null }))
vi.mock('@/components/library/library-favorite-button', () => ({ LibraryFavoriteButton: () => null }))
vi.mock('@/components/library/library-book-search', () => ({
  LibraryBookSearch: ({ library }: { library: { name: string } }) => h('form', { role: 'search', 'aria-label': `${library.name}에서 책 찾기` }) as ReactNode,
}))

const libraries: Record<string, Record<string, unknown>> = {
  '141029': { id: 141029, name: '이천시립도서관', address: '경기도 이천시 설봉로81번길 50', region: '경기도 이천시', lat: 37.28, lng: 127.43,
    phone: '031-000-0000', homepage: 'https://library.example.test/', operatingHours: { text: '08:00 ~ 23:00', closed: '매주 월요일' } },
  '124003': { id: 124003, name: '광주광역시립무등도서관', address: '광주광역시 북구 면앙로 130', region: '광주광역시 북구', lat: 35.17, lng: 126.92,
    phone: '062-000-0000', homepage: 'https://library.example.test/', operatingHours: { text: '09:00~22:00', closed: '둘째주 월요일' } },
}
const national = [
  { isbn: '9788972756194', title: '전국 순위 첫째 책', author: '저자' },
  { isbn: '9788936434120', title: '전국 순위 둘째 책', author: '저자' },
]
const requested: string[] = []

/** 고치기 전 API: 어느 도서관을 물어도 같은 전국 목록을 도서관·지역 순위라고 답한다. */
function oldApi(input: RequestInfo | URL) {
  const path = new URL(String(input instanceof Request ? input.url : input)).pathname.replace(/^\/api/, '')
  requested.push(path)
  const id = /^\/libraries\/(\d+)/.exec(path)?.[1] ?? ''
  let data: unknown = []
  if (path === `/libraries/${id}`) data = libraries[id]
  else if (path.endsWith('/regional-popular')) data = { scope: 'sigungu', regionLabel: '경기도 이천시', libraryCount: 3, fetchedAt: null, books: national }
  else if (path.endsWith('/popular')) data = national
  else if (path.endsWith('/new-arrivals') && id === '124003') data = [{ isbn: '9791161571195', title: '무등에 새로 온 책', author: '저자' }]
  return Promise.resolve(Response.json({ data }))
}

async function open(id: string) {
  const params = Promise.resolve({ id })
  const metadata = await generateMetadata({ params })
  return { metadata, html: renderToStaticMarkup(await LibraryPage({ params })) }
}

describe('library page and the national ranking', () => {
  beforeEach(() => { requested.length = 0; vi.stubGlobal('fetch', vi.fn(oldApi)) })
  afterEach(() => vi.unstubAllGlobals())

  it('never shows the same national list as the ranking of two different libraries', async () => {
    for (const id of ['141029', '124003']) {
      const { metadata, html } = await open(id)
      for (const book of national) {
        expect(html).not.toContain(book.title)
        expect(html).not.toContain(`/book/${book.isbn}`)
      }
      expect(html).not.toMatch(/인기도서 TOP|지역 인기도서|도서관 인기도서|많이 빌려/)
      expect(JSON.stringify(metadata)).not.toMatch(/인기|많이 빌려/)
    }
    expect(requested.filter((path) => /popular|recent/.test(path))).toEqual([])
  })

  it('points to the national ranking only through a clearly labelled link', async () => {
    const { html } = await open('141029')
    expect(html).toMatch(/<a[^>]*href="\/popular"[^>]*>전국 인기도서<\/a>/)
    expect(html.match(/인기도서/g)).toHaveLength(1)
  })

  it('keeps the hours-first title, search, homepage link and real new arrivals', async () => {
    const icheon = await open('141029')
    expect(icheon.metadata.title).toBe('이천시립도서관 운영시간·휴관일')
    for (const text of ['08:00 ~ 23:00', '매주 월요일', '이천시립도서관에서 책 찾기', '도서관 홈페이지']) expect(icheon.html).toContain(text)
    expect(icheon.html).not.toContain('새로 들어온 책')

    const mudeung = await open('124003')
    expect(mudeung.metadata.title).toBe('광주광역시립무등도서관 운영시간·휴관일·신착도서')
    expect(mudeung.html).toContain('무등에 새로 온 책')
  })
})
