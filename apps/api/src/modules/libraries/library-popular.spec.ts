const mockRows: Array<{ id: number; name: string; region: string }> = []
jest.mock('@nearbook/db', () => ({
  db: { select: () => ({ from: async () => mockRows }) },
  libraries: { id: 'id', name: 'name', region: 'region' },
}))

import { Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { CacheService } from '../../common/cache.service'
import { LibrariesController } from './libraries.controller'
import { comparedIsbns, isSameLibraryName, isSameList, judgeList, libraryPopularBooks, mergeRankings } from './library-popular'
import { LibraryPopularService } from './library-popular.service'

const isbn = (n: number) => `979${String(n).padStart(10, '0')}`
/** `count` books numbered from `start`: lists with far-apart starts share nothing. */
const range = (start: number, count = 30) => Array.from({ length: count }, (_, i) => isbn(start + i))
const nameOf = (id: number) => `이천시립가나${id}도서관`
const payload = (isbns: string[], libNm = 'fixture') => ({
  response: { libNm, docs: isbns.map((isbn13) => ({ doc: { isbn13, bookname: `book ${isbn13}`, authors: 'A' } })) },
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

  it('reads numbers as text and never throws on other types', () => {
    const doc = (value: unknown) => ({ doc: value })
    const docs = [null, doc(null), doc('text'), doc({ isbn13: '', bookname: 'x' }), doc({ isbn13: null, bookname: 'x' }),
      doc({ isbn13: {}, bookname: 'x' }), doc({ isbn13: isbn(3), bookname: ['x'] }), doc({ isbn13: isbn(4), bookname: true }),
      doc({ isbn13: Number(isbn(1)), bookname: 1984, authors: 7, publisher: {}, bookImageURL: 5 }),
      doc({ isbn13: ` ${isbn(2)} `, bookname: 'Two', authors: ['A'], publisher: ' P ', bookImageURL: 'https://example.test/2.jpg' })]
    expect(libraryPopularBooks({ response: { docs } } as never)).toEqual([
      { isbn: isbn(1), title: '1984', author: '7', publisher: null, coverUrl: null },
      { isbn: isbn(2), title: 'Two', author: null, publisher: 'P', coverUrl: 'https://example.test/2.jpg' },
    ])
    for (const response of [undefined, null, {}, { docs: null }, { docs: {} }, { docs: 'x' }])
      expect(libraryPopularBooks({ response } as never)).toEqual([])
    expect([...comparedIsbns(['', '1', ` ${isbn(1)}`, isbn(1), isbn(2)])]).toEqual([isbn(1), isbn(2)])
  })

  it.each([
    ['이천 시립 도서관', '이천시립도서관'], ['광주광역시 무등도서관', '광주광역시립무등도서관'],
    ['논현문화마루도서관', '논현문화마루도서관(분관)'], ['정독도서관', '서울특별시교육청정독도서관'],
    ['ＬＨ 작은도서관', 'LH작은도서관'], ['꿈도서관', '꿈 도서관'], [365, '365'],
  ])('accepts %p as the name of %p', (answered, expected) => {
    expect(isSameLibraryName(answered, expected)).toBe(true)
  })

  it.each([
    ['광주광역시립무등도서관', '이천시립도서관'], ['광주광역시립사직도서관', '광주광역시립무등도서관'],
    ['이천시립청미도서관', '이천시립효양도서관'], ['도서관', '이천시립도서관'], ['시립도서관', '이천시립도서관'],
    ['', '이천시립도서관'], [' ', ''], [null, '이천시립도서관'], [{}, '이천시립도서관'],
  ])('refuses %p as the name of %p', (answered, expected) => {
    expect(isSameLibraryName(answered, expected)).toBe(false)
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
  /** Libraries the provider labels with another name than ours. */
  let labels: Map<number, string>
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
    mockRows.splice(0, Infinity, ...[1, 2, 3, 4, 5].map((id) => ({ id, name: nameOf(id), region: '경기도 이천시' })), { id: 9, name: nameOf(9), region: '부산광역시' })
    provider = new Map([1, 2, 3, 4, 5].map((id) => [id, range(id * 100)]))
    stored = new Set()
    labels = new Map()
    const answer = (id: number) => payload(provider.get(id) ?? [], labels.get(id) ?? nameOf(id))
    getLibraryDetail.mockImplementation(async (_endpoint, { libCode }) => { stored.add(libCode); return answer(libCode) })
    peekTopIsbns.mockImplementation(async (_endpoint, params: Array<{ libCode: number }>, _age, top: number) =>
      params.flatMap(({ libCode }, index) => stored.has(libCode) ? [{ index, libNm: labels.get(libCode) ?? nameOf(libCode), isbns: provider.get(libCode)!.slice(0, top) }] : []))
    peekMany.mockImplementation(async (_endpoint, params: Array<{ libCode: number }>) =>
      params.flatMap(({ libCode }, index) => stored.has(libCode) ? [{ index, value: answer(libCode) }] : []))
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
    expect(getLibraryDetail.mock.calls[0]).toEqual(['/loanItemSrchByLib', { libCode: 1, startDt: '2014-01-01', pageNo: 1, pageSize: 50 }])
    expect(sendDiscord).not.toHaveBeenCalled()
  })

  it('never shows one nationwide list as the ranking of two different libraries, and warns', async () => {
    stored = new Set([3, 4])
    provider.set(1, national); provider.set(2, [...national.slice(0, 18), isbn(901), isbn(902)])
    const service = make()
    expect(await shown(service, 1)).toEqual([])
    expect(await shown(service, 2)).toEqual([])
    await shown(service, 1)
    expect(sendDiscord.mock.calls.map(([alert]) => alert.cooldownKey)).toEqual(['library-popular:national'])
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

  it('hides and reports a list labelled with another library, without letting it count against others', async () => {
    stored = new Set([1, 3, 4])
    provider.set(2, provider.get(1)!); labels.set(2, nameOf(1).replace('1', '일'))
    const service = make()
    expect(await shown(service, 2)).toEqual([])
    expect(sendDiscord.mock.calls.map(([alert]) => alert.cooldownKey)).toEqual(['library-popular:misnamed'])
    expect(await shown(service, 1)).toEqual(range(100, 20)) // its own list is not a "duplicate" of the mislabelled copy
    expect(await service.getStatus()).toMatchObject({ stored: 4, ok: 3, misnamed: 1, duplicate: 0 })
    expect(await make().getStatus()).toMatchObject({ stored: 4, ok: 3, misnamed: 1 }) // also when read back from storage
  })

  it('warns once a day per reason however many libraries are affected', async () => {
    stored = new Set([1, 2, 3, 4, 5])
    for (const id of [1, 2, 3]) provider.set(id, national)
    provider.set(5, provider.get(4)!)
    const warn = jest.spyOn(Logger.prototype, 'warn')
    const service = make()
    for (const id of [1, 2, 3, 4, 5, 1]) expect(await shown(service, id)).toEqual([])
    expect(sendDiscord.mock.calls.map(([alert]) => alert.cooldownKey)).toEqual(['library-popular:national', 'library-popular:duplicate'])
    expect(warn).toHaveBeenCalledTimes(2)
  })

  it('answers with an empty list and a warning, not an error, when no row can be read', async () => {
    getLibraryDetail.mockResolvedValue({ response: { libNm: nameOf(1), docs: [{ doc: { isbn13: {}, bookname: 'x' } }, null] } })
    await expect(make().getPopular(1)).resolves.toEqual({ basis: 'library', books: [] })
    expect(sendDiscord).toHaveBeenCalledWith(expect.objectContaining({ cooldownKey: 'library-popular:format' }))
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
    mockRows.push(...[11, 12, 13, 14].map((id) => ({ id, name: nameOf(id), region: '경기도 이천시' }))) // 3 of 8 neighbours
    stored = new Set([2, 3, 4])
    expect(await make().getRegional(1)).toMatchObject({ scope: 'none' })
    expect(await make().getRegional(9)).toMatchObject({ scope: 'none' })
  })
})
