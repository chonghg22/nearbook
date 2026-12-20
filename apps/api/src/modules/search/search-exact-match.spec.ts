import { Logger } from '@nestjs/common'
import { SearchIndexRepository } from './search-index.repository'
import { OramaIndexService } from './orama-index.service'
import { matchesAllQueryTokens, searchQueryTokens } from './search-ranking'

jest.mock('@nearbook/db', () => ({ db: {}, sql: jest.fn() }))

const isbnFor = (id: number) => {
  const prefix = '978' + String(id).padStart(9, '0')
  const sum = [...prefix].reduce((n, digit, i) => n + Number(digit) * (i % 2 ? 3 : 1), 0)
  return prefix + String((10 - (sum % 10)) % 10)
}
const book = (id: number, title: string, extra: Record<string, unknown> = {}) => ({
  isbn: isbnFor(id),
  title,
  author: '테스트 저자',
  publisher: '테스트 출판',
  category: '',
  coverUrl: null,
  popularityScore: 0,
  publishedYear: 2000,
  ...extra,
})

async function indexOf(rows: ReturnType<typeof book>[]) {
  const stored = [...rows].sort((a, b) => a.isbn.localeCompare(b.isbn))
  const source = {
    snapshot: (read: (reader: unknown) => Promise<unknown>) => read({}),
    popularity: async () => ({
      period: 'fixture',
      scores: new Map(stored.map((b) => [b.isbn, b.popularityScore])),
    }),
    page: async (after: string, limit: number) =>
      stored.filter((b) => b.isbn > after).slice(0, limit),
    byIsbns: async (isbns: string[]) => stored.filter((b) => isbns.includes(b.isbn)),
  }
  const service = new OramaIndexService(source as unknown as SearchIndexRepository)
  await service.fullRebuild()
  return service
}

// Partial matches seen in production for "베네딕트 비밀클럽" (2026-12-20 report).
const similar = [
  book(1, '이건 진짜 비밀인데!', { popularityScore: 900 }),
  book(2, '중세 해상제국 베네치아', { popularityScore: 800 }),
  book(3, '베네딕트 수도 규칙', { popularityScore: 700 }),
  book(4, '비밀 정원', { popularityScore: 600 }),
  book(5, '클럽 활동 가이드', { popularityScore: 500 }),
  book(6, '문학의 선율, 음악의 서술', { popularityScore: 400 }),
]

describe('query token exact matching', () => {
  it('tokenizes on whitespace with search normalization', () => {
    expect(searchQueryTokens('  베네딕트   비밀클럽! ')).toEqual(['베네딕트', '비밀클럽'])
    expect(searchQueryTokens('ＴＨＥ  Hobbit  the')).toEqual(['the', 'hobbit'])
    expect(searchQueryTokens(' !! ')).toEqual([])
  })
  it('requires every token, ignoring spaces and punctuation inside the field', () => {
    const target = book(10, '베네딕트 비밀 클럽')
    expect(matchesAllQueryTokens(target, '베네딕트 비밀클럽', 'all')).toBe(true)
    expect(matchesAllQueryTokens(target, '베네딕트비밀클럽', 'title')).toBe(true)
    for (const partial of similar)
      expect(matchesAllQueryTokens(partial, '베네딕트 비밀클럽', 'all')).toBe(false)
  })
  it('lets title and author tokens match across fields only for all searches', () => {
    const target = book(11, '음악의 쓰임', { author: '조혜림 (지은이)' })
    expect(matchesAllQueryTokens(target, '음악의 쓰임 조혜림', 'all')).toBe(true)
    expect(matchesAllQueryTokens(target, '음악의 쓰임 조혜림', 'title')).toBe(false)
    expect(matchesAllQueryTokens(target, '조혜림', 'author')).toBe(true)
    expect(matchesAllQueryTokens(target, '테스트 출판', 'publisher')).toBe(true)
    expect(matchesAllQueryTokens(target, '조혜림', 'publisher')).toBe(false)
  })
  it('does not treat a token split across two fields as a match', () => {
    expect(matchesAllQueryTokens(book(12, '음악', { author: '쓰임' }), '음악쓰임', 'all')).toBe(false)
  })
  it('ISBN lookups are exact by construction; empty queries never are', () => {
    expect(matchesAllQueryTokens(book(13, '아무 책'), '9788936434120', 'isbn')).toBe(true)
    expect(matchesAllQueryTokens(book(13, '아무 책'), '   ', 'all')).toBe(false)
  })
})

describe('exact matches across the whole Orama result', () => {
  beforeAll(() => jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {}))
  afterAll(() => jest.restoreAllMocks())

  it('reports zero exact matches while still returning similar books', async () => {
    const service = await indexOf(similar)
    const result = await service.query({ q: '베네딕트 비밀클럽', limit: 10, offset: 0 })
    expect(result.total).toBeGreaterThan(1)
    expect(result.exactMatchTotal).toBe(0)
    expect(result.hits.every((hit) => hit.exactMatch === false)).toBe(true)
  })

  it('moves an exact match above more popular partial matches and counts it off-page', async () => {
    const exact = book(20, '베네딕트 비밀 클럽', { popularityScore: 0 })
    const service = await indexOf([...similar, exact])
    const first = await service.query({ q: '베네딕트 비밀클럽', limit: 1, offset: 0 })
    expect(first.hits[0]).toMatchObject({ isbn: exact.isbn, exactMatch: true })
    expect(first.exactMatchTotal).toBe(1)
    const second = await service.query({ q: '베네딕트 비밀클럽', limit: 1, offset: 1 })
    expect(second.hits[0]).toMatchObject({ exactMatch: false })
    expect(second.exactMatchTotal).toBe(1)
  })

  it('promotes a title + author query above a partial title match', async () => {
    const exact = book(21, '음악의 쓰임', { author: '조혜림' })
    const service = await indexOf([...similar, exact])
    const result = await service.query({ q: '음악의 쓰임 조혜림', limit: 10, offset: 0 })
    expect(result.hits[0]).toMatchObject({ isbn: exact.isbn, exactMatch: true })
    expect(result.exactMatchTotal).toBe(1)
  })

  it('ranks an all-token match above a one-token match with a higher text score', async () => {
    // Before this change the relevance score put both partial books first.
    const exact = book(23, '일상의 소리와 함께한 긴 시간의 기록과 음악', {
      author: '조혜림 지음, 김철수 그림, 이영희 옮김',
    })
    const oneToken = book(33, '조혜림', { author: '조혜림', publisher: '조혜림' })
    const service = await indexOf([...similar, exact, oneToken])
    const result = await service.query({ q: '조혜림 음악', limit: 3, offset: 0 })
    expect(result.hits.map((hit) => hit.isbn)).toEqual([
      exact.isbn,
      oneToken.isbn,
      expect.any(String),
    ])
    expect(result.exactMatchTotal).toBe(1)
  })

  it('keeps an explicit popular order but still reports the exact count', async () => {
    const exact = book(22, '베네딕트 비밀 클럽', { popularityScore: 0 })
    const service = await indexOf([...similar, exact])
    const result = await service.query({
      q: '베네딕트 비밀클럽',
      sort: 'popular',
      limit: 50,
      offset: 0,
    })
    expect(result.hits[0].isbn).not.toBe(exact.isbn)
    expect(result.hits.at(-1)).toMatchObject({ isbn: exact.isbn, exactMatch: true })
    expect(result.exactMatchTotal).toBe(1)
  })

  it('a single result reports its flag; an off-page single result is unknown', async () => {
    const service = await indexOf([book(30, '고유한 제목')])
    const one = await service.query({ q: '고유한 제목', limit: 10, offset: 0 })
    expect(one.total).toBe(1)
    expect(one.exactMatchTotal).toBe(1)
    const offPage = await service.query({ q: '고유한 제목', limit: 10, offset: 10 })
    expect(offPage.exactMatchTotal).toBeUndefined()
  })
})
