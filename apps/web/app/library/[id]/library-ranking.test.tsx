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
  '150005': { id: 150005, name: '보람동도서관', address: '세종특별자치시 호려울로 42', region: '세종특별자치시 호려울로', lat: 36.47, lng: 127.29,
    phone: null, homepage: null, operatingHours: null },
}
const national = [
  { isbn: '9788972756194', title: '전국 순위 첫째 책', author: '저자' },
  { isbn: '9788936434120', title: '전국 순위 둘째 책', author: '저자' },
]

type Answers = { popular?: unknown; regional?: unknown; trends?: unknown }
const books = (...titles: string[]) => titles.map((title, i) => ({ isbn: `97911000000${i}0`, title, author: '저자', coverUrl: null }))
const own = (...titles: string[]) => ({ basis: 'library', books: books(...titles), cacheInfo: { fetchedAt: '2026-12-28T01:00:00.000Z', stale: false } })
const hidden = { basis: 'library', books: [] }
const noRegion = { basis: 'library', scope: 'none', regionLabel: null, libraryCount: 0, fetchedAt: null, books: [] }
/** 고치기 전 API: 어느 도서관을 물어도 같은 전국 목록을 도서관·지역 순위라고 답한다. */
const oldApi: Answers = {
  popular: national,
  regional: { scope: 'sigungu', regionLabel: '경기도 이천시', libraryCount: 3, fetchedAt: null, books: national },
}

/** 답이 없는 주소는 404. 인기 순위 주소가 없는 API와 같다. */
function serve(answers: Answers | ((id: string) => Answers)) {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const path = new URL(String(input instanceof Request ? input.url : input)).pathname.replace(/^\/api/, '')
    const id = /^\/libraries\/(\d+)/.exec(path)?.[1] ?? ''
    const answer = typeof answers === 'function' ? answers(id) : answers
    let data: unknown = []
    if (path === `/libraries/${id}`) data = libraries[id]
    else if (path.endsWith('/regional-popular')) data = answer.regional
    else if (path.endsWith('/popular')) data = answer.popular
    else if (path.endsWith('/trends')) data = answer.trends
    else if (path.endsWith('/new-arrivals') && id === '124003') data = [{ isbn: '9791161571195', title: '무등에 새로 온 책', author: '저자' }]
    return data === undefined ? Response.json({ message: 'Not Found' }, { status: 404 }) : Response.json({ data })
  }))
}

async function open(id: string) {
  const params = Promise.resolve({ id })
  const metadata = await generateMetadata({ params })
  return { metadata, html: renderToStaticMarkup(await LibraryPage({ params })) }
}

describe('library page and the national ranking', () => {
  beforeEach(() => serve(oldApi))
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
  })

  it('groups Sejong libraries by the city, not by the road in the address', async () => {
    const page = vi.mocked(fetch).getMockImplementation()!
    vi.mocked(fetch).mockImplementation(async (input, init) => String(input).includes('/by-region')
      ? Response.json({ data: [{ id: 150001, name: '도담동도서관', address: '세종특별자치시 보람로 77', lat: 36.5, lng: 127.2 }] })
      : page(input, init))
    const { html } = await open('150005')
    expect(html).toContain('세종특별자치시의 다른 도서관')
    expect(html).not.toContain('세종특별자치시 호려울로<')
    const asked = vi.mocked(fetch).mock.calls.map(([input]) => new URL(String(input))).find((url) => url.pathname.endsWith('/by-region'))!
    expect([asked.searchParams.get('sido'), asked.searchParams.get('sigungu')]).toEqual(['세종특별자치시', null])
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

  it('renders exactly the same page while the switch is off, whichever API answers', async () => {
    for (const id of ['141029', '124003']) {
      serve({})
      const base = await open(id)
      for (const answers of [{ popular: hidden, regional: noRegion }, oldApi, { popular: { basis: 'library' }, regional: { basis: 'library' } }]) {
        serve(answers)
        expect(await open(id)).toEqual(base)
      }
    }
  })
})

describe('library page with verified rankings', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('shows each library its own list, grouped by series, and says what the ranking is', async () => {
    serve((id) => id === '141029'
      ? { popular: own('이천에서 많이 읽은 책', '엉덩이 탐정. 4, 수수께끼', '엉덩이 탐정. 2') }
      : { popular: own('무등에서 많이 읽은 책') })
    const icheon = await open('141029')
    expect(icheon.metadata.title).toBe('이천시립도서관 운영시간·휴관일·인기도서')
    expect(icheon.html.replace(/<!-- -->/g, '')).toContain('인기도서 TOP 2')
    expect(icheon.html).not.toMatch(/빌려 간 책을 셌습니다|같은 번호로/)
    expect(icheon.html).toContain('2·4권 함께 인기')
    expect(icheon.html).toContain('href="#library-popular"')
    expect(icheon.html).not.toContain('무등에서 많이 읽은 책')

    const mudeung = await open('124003')
    expect(mudeung.metadata.title).toBe('광주광역시립무등도서관 운영시간·휴관일·인기도서·신착도서')
    expect(mudeung.html).toContain('무등에서 많이 읽은 책')
    expect(mudeung.html).not.toContain('이천에서 많이 읽은 책')
  })

  it('writes the period and tied places the provider reported, and never a wait notice for a list being renewed', async () => {
    const ranked = (period: unknown, ranks: number[]) => {
      const answer = own(...ranks.map((_, i) => `책 ${'가나다라마바'[i]}`))
      return { ...answer, period, cacheInfo: { ...answer.cacheInfo, stale: true }, books: answer.books.map((book, i) => ({ ...book, rank: ranks[i] })) }
    }
    const section = async (popular: unknown) => {
      serve({ popular })
      const html = (await open('141029')).html.replace(/<!-- -->/g, '')
      return html.slice(html.indexOf('id="library-popular"'), html.indexOf('</section>', html.indexOf('id="library-popular"')))
    }
    const numbers = (html: string) => [...html.matchAll(/shadow-sm">(\d+)<\/span>/g)].map((match) => Number(match[1]))

    const tied = await section(ranked({ from: '2026-09-28', to: '2026-12-27' }, [1, 2, 2, 7, 7, 7]))
    expect(tied).toContain('이천시립도서관의 대출 순위입니다. 2026년 9월 28일부터 12월 27일까지 빌려 간 책을 셌습니다. 순위가 같은 책은 같은 번호로 적었습니다.')
    expect(numbers(tied)).toEqual([1, 2, 2, 4, 4, 4])
    expect(tied).not.toContain('확인하기 어려워')
    expect(tied).toContain('정보 확인: 2026. 12. 28.')

    const unknown = await section(ranked(null, [1, 2, 3]))
    expect(unknown).not.toMatch(/\d{4}년|셌습니다|같은 번호/)
    expect(numbers(unknown)).toEqual([1, 2, 3])
    const allTied = await section(ranked({ from: '2025-12-01', to: '2026-02-28' }, [1, 1, 1]))
    expect(allTied).toContain('2025년 12월 1일부터 2026년 2월 28일까지')
    expect(allTied).toContain('모두 같은 순위라 번호는 적지 않았습니다.')
    expect(numbers(allTied)).toEqual([])
  })

  it('shows a regional ranking only when the library has none, without promising it in the title', async () => {
    const regional = { ...noRegion, scope: 'sigungu', regionLabel: '경기도 이천시', libraryCount: 4, books: books('이천 지역에서 많이 읽은 책') }
    serve({ popular: hidden, regional })
    const page = await open('141029')
    expect(page.html.replace(/<!-- -->/g, '')).toContain('경기도 이천시의 다른 도서관 4곳에서 많이 빌려 간 책입니다.')
    expect(page.html).toContain('이천 지역에서 많이 읽은 책')
    expect(page.html).toContain('href="#regional-popular"')
    expect(page.metadata.title).toBe('이천시립도서관 운영시간·휴관일')
    serve({ popular: own('이천에서 많이 읽은 책'), regional })
    expect((await open('141029')).html).not.toContain('이천 지역에서 많이 읽은 책')
  })
})

describe('library page loan pattern dates', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('shows when each stored pattern was really fetched, not when the page was opened', async () => {
    serve({ trends: {
      dayOfWeek: [{ dayOfWeek: '월', hour: null, loan: 4, return: 5 }],
      hours: [{ dayOfWeek: null, hour: '12', loan: 6, return: 7 }],
      cacheInfo: {
        days: { fetchedAt: '2026-01-02T15:30:00.000Z', stale: false },
        hours: { fetchedAt: '2026-01-05T01:00:00.000Z', stale: true },
      },
    } })
    const html = (await open('141029')).html.replace(/<!-- -->/g, '')
    // Node builds differ in how they write 오전.
    expect(html).toMatch(/>요일 자료 확인: 2026\. 1\. 3\. (?:오전|AM) 12:30</)
    expect(html).toMatch(/>최신 정보를 확인하기 어려워 이전에 가져온 내용을 보여드립니다\. 시간대 자료 확인: 2026\. 1\. 5\. (?:오전|AM) 10:00</)
  })
})
