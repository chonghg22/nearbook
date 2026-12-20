jest.mock('@nearbook/db', () => {
  type Chain = { rows: unknown[][]; [key: string]: unknown }
  const chain: Chain = { rows: [] }
  const self = (): Chain => chain
  Object.assign(chain, {
    select: jest.fn(self),
    from: jest.fn(self),
    where: jest.fn(self),
    orderBy: jest.fn(self),
    limit: jest.fn(async () => chain.rows.shift() ?? []),
  })
  const sql = Object.assign(() => ({}), { join: () => ({}) })
  return {
    db: Object.assign(chain, { query: { libraries: { findFirst: jest.fn() } } }),
    libraries: { id: 'id', region: 'region' },
    sql,
    and: () => ({}),
    asc: () => ({}),
    eq: () => ({}),
    gte: () => ({}),
    lte: () => ({}),
    ilike: () => ({}),
  }
})

import { db } from '@nearbook/db'
import { CacheService } from '../../common/cache.service'
import { LibrariesService } from './libraries.service'
import { aggregateRegionalPopular } from './regional-popular'

const doc = (isbn: string, bookname: string, loan = 1) => ({ doc: { isbn13: isbn, bookname, authors: 'A', loan_count: String(loan) } })
const payload = (...docs: ReturnType<typeof doc>[]) => ({
  response: { docs },
  cacheInfo: { fetchedAt: '2026-12-19T01:00:00.000Z', stale: true },
})

describe('aggregateRegionalPopular', () => {
  it('ranks books listed by more libraries first, then by summed loans', () => {
    const rows = aggregateRegionalPopular([
      payload(doc('1', 'One', 100), doc('2', 'Two', 5)),
      payload(doc('2', 'Two', 6), doc('3', 'Three', 500)),
    ], 10)
    expect(rows.map((row) => [row.isbn, row.libraryCount, row.loanCount])).toEqual([
      ['2', 2, 11],
      ['3', 1, 500],
      ['1', 1, 100],
    ])
  })

  it('skips docs without ISBN or title and counts a library once per book', () => {
    const rows = aggregateRegionalPopular([
      payload(doc('1', 'One'), doc('1', 'One'), doc('', 'No isbn'), { doc: { isbn13: '9' } } as never),
    ], 10)
    expect(rows).toEqual([expect.objectContaining({ isbn: '1', libraryCount: 1 })])
  })
})

describe('LibrariesService.getRegionalPopularBooks (cache only)', () => {
  const chain = db as unknown as { rows: unknown[][]; query: { libraries: { findFirst: jest.Mock } } }
  const peekMany = jest.fn()
  const getLoanItemBooks = jest.fn()
  const getLibraryDetail = jest.fn()
  const make = () => new LibrariesService(
    {} as never,
    { getLibraryDetail } as never,
    new CacheService(),
    { getLoanItemBooks } as never,
    { peekMany } as never,
  )

  beforeEach(() => {
    chain.rows = []
    peekMany.mockReset()
    getLoanItemBooks.mockReset()
    getLibraryDetail.mockReset()
    chain.query.libraries.findFirst.mockResolvedValue({ id: 10, region: '경기도 이천시' })
  })

  it('aggregates other libraries in the same sigungu from the provider cache', async () => {
    chain.rows = [[{ id: 11 }, { id: 12 }]]
    peekMany.mockResolvedValue([
      { index: 0, value: payload(doc('1', 'One'), doc('2', 'Two'), doc('3', 'Three')) },
      { index: 1, value: payload(doc('2', 'Two')) },
    ])
    const result = await make().getRegionalPopularBooks(10, 10)
    expect(result).toMatchObject({ scope: 'sigungu', regionLabel: '경기도 이천시', libraryCount: 2 })
    expect(result.books[0].isbn).toBe('2')
    expect(peekMany).toHaveBeenCalledWith('/loanItemSrch', [
      { libCode: 11, pageNo: 1, pageSize: 200 },
      { libCode: 12, pageNo: 1, pageSize: 200 },
    ], 14)
    expect(getLibraryDetail).not.toHaveBeenCalled()
  })

  it('widens to the sido, then falls back to the stored national curation without provider calls', async () => {
    chain.rows = [[{ id: 11 }], [{ id: 20 }]]
    peekMany.mockResolvedValue([])
    getLoanItemBooks.mockResolvedValue([
      { isbn: '7', title: 'National', author: null, publisher: null, coverUrl: null, loanCount: 3, fetchedAt: '2026-12-19T18:10:30.137Z' },
    ])
    const result = await make().getRegionalPopularBooks(10, 10)
    expect(peekMany).toHaveBeenCalledTimes(2)
    expect(result).toMatchObject({ scope: 'national', regionLabel: null, fetchedAt: '2026-12-19T18:10:30.137Z' })
    expect(result.books).toEqual([{ isbn: '7', title: 'National', author: null, publisher: null, coverUrl: null, loanCount: 3 }])
    expect(getLibraryDetail).not.toHaveBeenCalled()
  })

  it('returns none when nothing is stored', async () => {
    chain.query.libraries.findFirst.mockResolvedValue({ id: 10, region: '-' })
    getLoanItemBooks.mockRejectedValue(new Error('db down'))
    await expect(make().getRegionalPopularBooks(10, 10)).resolves.toMatchObject({ scope: 'none', books: [] })
    expect(peekMany).not.toHaveBeenCalled()
  })
})
