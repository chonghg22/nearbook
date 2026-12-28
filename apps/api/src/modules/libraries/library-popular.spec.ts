const mockRows: Array<{ id: number; region: string }> = []
jest.mock('@nearbook/db', () => ({
  db: { select: () => ({ from: async () => mockRows }) },
  libraries: { id: 'id', region: 'region' },
}))

import { Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { CacheService } from '../../common/cache.service'
import { LibrariesController } from './libraries.controller'
import { comparedIsbns, isSameList, judgeList, libraryPopularBooks, mergeRankings } from './library-popular'
import { LibraryPopularService } from './library-popular.service'

const isbn = (n: number) => `979${String(n).padStart(10, '0')}`
/** `count` books numbered from `start`: lists with far-apart starts share nothing. */
const range = (start: number, count = 30) => Array.from({ length: count }, (_, i) => isbn(start + i))
const payload = (isbns: string[]) => ({
  response: { libNm: 'fixture', docs: isbns.map((isbn13) => ({ doc: { isbn13, bookname: `book ${isbn13}`, authors: 'A' } })) },
  cacheInfo: { fetchedAt: '2026-12-28T01:00:00.000Z', stale: false },
})
const national = range(1)

describe('library ranking checks', () => {
  const list = (isbns: string[]) => comparedIsbns(isbns)

  it('treats the same list read on different days as one list, but not lists that share some bestsellers', () => {
    const aWeekLater = [...national.slice(0, 18), isbn(901), isbn(902)]
    expect(isSameList(list(national), list(aWeekLater))).toBe(true)
    expect(isSameList(list(national), list([...national].reverse().slice(10)))).toBe(true)
    const local = [...national.slice(0, 12), ...range(500, 8)]
    expect(isSameList(list(national), list(local))).toBe(false)
    // A tiny library whose few books all happen to be nationwide bestsellers is not the nationwide list.
    expect(isSameList(list(national.slice(0, 6)), list(national))).toBe(false)
    expect(isSameList(list([]), list([]))).toBe(false)
  })

  it('needs a nationwide list and two other libraries before vouching for a ranking', () => {
    const own = list(range(100)); const peers = [list(range(200)), list(range(300))]
    expect(judgeList(own, list(national), peers)).toBe('ok')
    expect(judgeList(own, list(national), peers.slice(1))).toBe('unverified')
    expect(judgeList(own, list(national), [peers[0]!, list(range(400, 2))])).toBe('unverified')
    expect(judgeList(own, list([]), peers)).toBe('unverified')
    expect(judgeList(own, list(national), [...peers, list(range(100))])).toBe('duplicate')
    expect(judgeList(list(national), list(national), peers)).toBe('national')
    expect(judgeList(list(range(100, 4)), list(national), peers)).toBe('short')
  })

  it('drops unusable rows and repeated books', () => {
    const response = { docs: [{}, { doc: { isbn13: 'x', bookname: 'x' } }, { doc: { isbn13: isbn(1) } },
      { doc: { isbn13: isbn(2), bookname: ' Two ', bookImageURL: '' } }, { doc: { isbn13: isbn(2), bookname: 'Two' } }] }
    expect(libraryPopularBooks({ response } as never)).toEqual([
      { isbn: isbn(2), title: 'Two', author: null, publisher: null, coverUrl: null },
    ])
  })

  it('merges by number of libraries, then by average place', () => {
    const books = (...ns: number[]) => libraryPopularBooks(payload(ns.map(isbn)) as never)
    // 2 and 3 are on two lists (tie on average place, first seen first); 4 and 9 lead their only list.
    expect(mergeRankings([books(1, 2, 3), books(4, 3, 2), books(9)], 5).map((book) => book.isbn))
      .toEqual([2, 3, 1, 4, 9].map(isbn))
  })
})

describe('LibraryPopularService', () => {
  /** What the provider answers per library, and which of those are already stored. */
  let provider: Map<number, string[]>
  let stored: Set<number>
  const getLibraryDetail = jest.fn()
  const peekTopIsbns = jest.fn()
  const peekMany = jest.fn()
  const getLoanItemBooks = jest.fn()
  const sendDiscord = jest.fn()
  const make = (settings: { flag?: string | undefined } = { flag: 'true' }) => new LibraryPopularService(
    { getLibraryDetail } as never, { peekTopIsbns, peekMany } as never, { getLoanItemBooks } as never,
    new CacheService(), { sendDiscord } as never, new ConfigService({ JEONGBONARU_LIBRARY_POPULAR_ENABLED: settings.flag }))
  const controllerFor = (service: LibraryPopularService) => new LibrariesController({} as never, service)
  const shown = async (service: LibraryPopularService, id: number) => (await service.getPopular(id)).books.map((book) => book.isbn)

  beforeEach(() => {
    jest.resetAllMocks()
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {})
    mockRows.splice(0, Infinity, ...[1, 2, 3, 4, 5].map((id) => ({ id, region: '경기도 이천시' })), { id: 9, region: '부산광역시' })
    provider = new Map([1, 2, 3, 4, 5].map((id) => [id, range(id * 100)]))
    stored = new Set()
    getLibraryDetail.mockImplementation(async (_endpoint, { libCode }) => { stored.add(libCode); return payload(provider.get(libCode) ?? []) })
    peekTopIsbns.mockImplementation(async (_endpoint, params: Array<{ libCode: number }>, _age, top: number) =>
      params.flatMap(({ libCode }, index) => stored.has(libCode) ? [{ index, isbns: provider.get(libCode)!.slice(0, top) }] : []))
    peekMany.mockImplementation(async (_endpoint, params: Array<{ libCode: number }>) =>
      params.flatMap(({ libCode }, index) => stored.has(libCode) ? [{ index, value: payload(provider.get(libCode)!) }] : []))
    getLoanItemBooks.mockResolvedValue(national.slice(0, 20).map((value) => ({ isbn: value, title: value })))
    sendDiscord.mockResolvedValue({ sent: false })
  })
  afterEach(() => jest.restoreAllMocks())

  it.each([undefined, '', 'false', '1', 'TRUE'])('stays empty without a provider call or a DB read when the switch is %p', async (flag) => {
    const service = make({ flag }); const controller = controllerFor(service)
    expect(await controller.getLibraryPopular(1, 20)).toEqual({ data: { basis: 'library', books: [] } })
    expect(await controller.getLibraryRegionalPopular(1, 20)).toEqual({ data: {
      basis: 'library', scope: 'none', regionLabel: null, libraryCount: 0, fetchedAt: null, books: [],
    } })
    expect(await controller.popularStatus()).toEqual({ data: { enabled: false } })
    for (const call of [getLibraryDetail, peekTopIsbns, peekMany, getLoanItemBooks]) expect(call).not.toHaveBeenCalled()
  })

  it('asks the per-library endpoint and shows a ranking once two other libraries prove rankings differ', async () => {
    const service = make()
    expect(await shown(service, 1)).toEqual([])
    expect(await shown(service, 2)).toEqual([])
    expect(await service.getPopular(3, 20)).toEqual({
      basis: 'library', cacheInfo: { fetchedAt: '2026-12-28T01:00:00.000Z', stale: false },
      books: range(300, 20).map((value) => ({ isbn: value, title: `book ${value}`, author: 'A', publisher: null, coverUrl: null })),
    })
    expect(await shown(service, 1)).toEqual(range(100, 20))
    expect(getLibraryDetail.mock.calls[0]).toEqual(['/loanItemSrchByLib', { libCode: 1, pageNo: 1, pageSize: 50 }])
    expect(sendDiscord).not.toHaveBeenCalled()
  })

  it('never shows one nationwide list as the ranking of two different libraries, and warns', async () => {
    stored = new Set([3, 4])
    provider.set(1, national); provider.set(2, [...national.slice(0, 18), isbn(901), isbn(902)])
    const service = make()
    expect(await shown(service, 1)).toEqual([])
    expect(await shown(service, 2)).toEqual([])
    await shown(service, 1)
    expect(sendDiscord.mock.calls.map(([alert]) => alert.cooldownKey)).toEqual(['library-popular:national', 'library-popular:national'])
    expect(await shown(service, 3)).toEqual(range(300, 20))
  })

  it('hides both libraries when they share a list that is not the nationwide one', async () => {
    stored = new Set([3, 4])
    provider.set(2, provider.get(1)!)
    const service = make()
    expect(await shown(service, 1)).toEqual(range(100, 20)) // nothing to contradict it yet
    expect(await shown(service, 2)).toEqual([])
    expect(await shown(service, 1)).toEqual([])
    expect(sendDiscord).toHaveBeenCalledWith(expect.objectContaining({ level: 'warn', cooldownKey: 'library-popular:duplicate' }))
    expect(await service.getStatus()).toMatchObject({ enabled: true, libraries: 6, stored: 4, ok: 2, duplicate: 2, national: 0 })
  })

  it('answers 503 on outages, reports an unexpected format, and spends nothing on unknown ids', async () => {
    const service = make()
    getLibraryDetail.mockRejectedValueOnce(new Error('timeout'))
    await expect(service.getPopular(1)).rejects.toMatchObject({ status: 503 })
    expect(sendDiscord).not.toHaveBeenCalled()
    getLibraryDetail.mockRejectedValueOnce(new Error('INVALID_PROVIDER_RESPONSE'))
    await expect(service.getPopular(1)).rejects.toMatchObject({ status: 503 })
    expect(sendDiscord).toHaveBeenCalledWith(expect.objectContaining({ cooldownKey: 'library-popular:format' }))
    getLibraryDetail.mockClear()
    expect(await shown(service, 404404)).toEqual([])
    expect(getLibraryDetail).not.toHaveBeenCalled()
  })

  it('retries the comparison data after a DB failure instead of remembering it', async () => {
    const service = make()
    peekTopIsbns.mockRejectedValueOnce(new Error('db down'))
    await expect(service.getPopular(1)).rejects.toMatchObject({ status: 503 })
    await expect(service.getPopular(1)).resolves.toMatchObject({ books: [] })
  })

  it('shows a regional ranking only after enough neighbours have verified rankings, without provider calls', async () => {
    stored = new Set([2, 3])
    expect(await make().getRegional(1)).toMatchObject({ scope: 'none', books: [] })
    stored = new Set([2, 3, 4])
    const result = await make().getRegional(1, 5)
    expect(result).toMatchObject({ basis: 'library', scope: 'sigungu', regionLabel: '경기도 이천시', libraryCount: 3 })
    expect(result.books.map((book) => book.isbn)).toEqual([200, 300, 400, 201, 301].map(isbn))
    expect(getLibraryDetail).not.toHaveBeenCalled()
  })

  it('never builds a regional ranking from nationwide copies, thin coverage or a province alone', async () => {
    stored = new Set([2, 3, 4, 5])
    for (const id of [2, 3, 4, 5]) provider.set(id, national)
    expect(await make().getRegional(1)).toMatchObject({ scope: 'none' })
    expect(peekMany).not.toHaveBeenCalled()

    for (const id of [2, 3, 4]) provider.set(id, range(id * 100))
    mockRows.push(...[11, 12, 13, 14].map((id) => ({ id, region: '경기도 이천시' }))) // 3 of 8 neighbours
    stored = new Set([2, 3, 4])
    expect(await make().getRegional(1)).toMatchObject({ scope: 'none' })
    expect(await make().getRegional(9)).toMatchObject({ scope: 'none' })
  })
})
