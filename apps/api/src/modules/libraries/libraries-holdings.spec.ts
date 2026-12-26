import { LibrariesService } from './libraries.service'
import { observeHolding } from './holding-observation'
import { JeongbonaruService } from '../jeongbonaru/jeongbonaru.service'
import { CacheService } from '../../common/cache.service'

const execute = jest.fn()
jest.mock('@nearbook/db', () => ({ db: { execute: (...args: unknown[]) => execute(...args) }, sql: jest.fn() }))
const isbn = '9788936434120'
const now = new Date('2026-10-14T00:00:00Z')
const near = Array.from({ length: 30 }, (_, i) => ({ id: 111000 + i, name: `도서관${i}`, region: '서울특별시', distanceKm: i / 10 }))
const snapshot = (has: string, loan?: string) => ({ availability: observeHolding({ response: { result: { hasBook: has, loanAvailable: loan } } }, now) })

describe('nearby holding coverage', () => {
  const upstream = { getLibrariesByBook: jest.fn(), getBookOwnership: jest.fn() }
  let service: LibrariesService
  beforeEach(() => {
    jest.resetAllMocks()
    upstream.getLibrariesByBook.mockResolvedValue([])
    upstream.getBookOwnership.mockResolvedValue(snapshot('N', 'N'))
    service = new LibrariesService(upstream as never, {} as never, {} as never, {} as never)
    jest.spyOn(service, 'findNear').mockResolvedValue(near)
  })
  it('does not call upstream when there are no nearby libraries', async () => {
    jest.spyOn(service, 'findNear').mockResolvedValue([])
    expect((await service.getNearbyHoldings(37, 127, isbn)).holdings).toMatchObject({ nearbyCount: 0, checkedCount: 0, unknownCount: 0 })
    expect(upstream.getLibrariesByBook).not.toHaveBeenCalled()
    expect(upstream.getBookOwnership).not.toHaveBeenCalled()
  })
  it('retains real nonownership and makes the ten-call limit explicit', async () => {
    const result = await service.getNearbyHoldings(37, 127, isbn)
    expect(result.libraries).toHaveLength(10)
    expect(result.holdings).toMatchObject({ notHeldCount: 10, checkedCount: 10, uncheckedCount: 20, limited: true })
    expect(upstream.getBookOwnership).toHaveBeenCalledTimes(10)
  })
  it('retains unknown rows rather than dropping them, without retrying twice', async () => {
    upstream.getBookOwnership.mockRejectedValue(new Error('API_LIMIT_EXCEEDED'))
    const result = await service.getNearbyHoldings(37, 127, isbn)
    expect(result.libraries.every((lib) => lib.status === 'unknown' && lib.hasBook === null)).toBe(true)
    expect(result.holdings).toMatchObject({ checkedCount: 0, unknownCount: 10, notHeldCount: 0 })
    expect(upstream.getBookOwnership).toHaveBeenCalledTimes(10)
  })
  it('uses holding index only to prioritize, not to prove other libraries do not hold the book', async () => {
    upstream.getLibrariesByBook.mockResolvedValue([{ id: near[20]!.id }])
    upstream.getBookOwnership.mockResolvedValueOnce(snapshot('Y', 'Y')).mockRejectedValueOnce({ response: { status: 503 } })
    const result = await service.getNearbyHoldings(37, 127, isbn)
    expect(result.libraries[0]!.id).toBe(near[20]!.id)
    expect(result.holdings).toMatchObject({ heldCount: 1, availableCount: 1, unknownCount: 1, notHeldCount: 8 })
    expect(upstream.getBookOwnership).toHaveBeenCalledTimes(10)
  })
  it('falls back to nearby candidates after index outage', async () => {
    upstream.getLibrariesByBook.mockRejectedValue(new Error('503'))
    upstream.getBookOwnership.mockResolvedValue(snapshot('Y', 'N'))
    const result = await service.getNearbyHoldings(37, 127, isbn)
    expect(result.holdings).toMatchObject({ heldCount: 10, borrowedCount: 10, unknownCount: 0 })
  })
  it('keeps the single ownership helper nullable during errors', async () => {
    upstream.getBookOwnership.mockRejectedValue(new Error('429'))
    expect(await service.checkOwnership(isbn, 111314)).toBeNull()
  })

  describe('preferred library', () => {
    const heldElsewhere = near.slice(10, 25).map(({ id }) => ({ id }))
    const checkedIds = () => upstream.getBookOwnership.mock.calls.map((call) => Number(call[1]))
    it('takes one of the ten checks even when ten other candidates are indexed as holding the book', async () => {
      upstream.getLibrariesByBook.mockResolvedValue(heldElsewhere)
      const before = await service.getNearbyHoldings(37, 127, isbn)
      expect(before.libraries.map((lib) => lib.id)).not.toContain(near[0]!.id)
      upstream.getBookOwnership.mockClear()
      upstream.getLibrariesByBook.mockClear()
      const result = await service.getNearbyHoldings(37, 127, isbn, 5, { preferredLibraryId: near[0]!.id })
      expect(result.libraries[0]!.id).toBe(near[0]!.id)
      expect(new Set(checkedIds()).size).toBe(10)
      expect(upstream.getBookOwnership).toHaveBeenCalledTimes(10)
      expect(upstream.getLibrariesByBook).toHaveBeenCalledTimes(1)
      expect(result.holdings).toMatchObject({ nearbyCount: 30, attemptedCount: 10, uncheckedCount: 20 })
      expect(execute).not.toHaveBeenCalled()
    })
    it('stays first when the holding index is down', async () => {
      upstream.getLibrariesByBook.mockRejectedValue(new Error('503'))
      const result = await service.getNearbyHoldings(37, 127, isbn, 5, { preferredLibraryId: near[25]!.id })
      expect(result.libraries.map((lib) => lib.id)).toEqual([near[25]!.id, ...near.slice(0, 9).map((lib) => lib.id)])
    })
    it('is added from outside the radius without exceeding thirty candidates or ten checks', async () => {
      execute.mockResolvedValue([{ id: 999, name: '먼 도서관', region: '부산광역시', distance_m: 12345 }])
      const result = await service.getNearbyHoldings(37, 127, isbn, 5, { preferredLibraryId: 999 })
      expect(result.libraries[0]).toMatchObject({ id: 999, distanceKm: 12.35 })
      expect(result.holdings).toMatchObject({ nearbyCount: 30, attemptedCount: 10 })
      expect(upstream.getBookOwnership).toHaveBeenCalledTimes(10)
      expect(upstream.getLibrariesByBook).toHaveBeenCalledWith(isbn, '11', 200, {}) // the area being searched, not Busan
    })
    it('is the only check when nothing else is nearby', async () => {
      jest.spyOn(service, 'findNear').mockResolvedValue([])
      execute.mockResolvedValue([{ id: 999, name: '외딴 도서관', region: '경상북도 울릉군', distance_m: 0 }])
      const result = await service.getNearbyHoldings(37, 127, isbn, 5, { preferredLibraryId: 999 })
      expect(result.holdings).toMatchObject({ nearbyCount: 1, attemptedCount: 1 })
      expect(upstream.getBookOwnership).toHaveBeenCalledTimes(1)
    })
    it.each([['unknown id', () => execute.mockResolvedValue([])], ['lookup failure', () => execute.mockRejectedValue(new Error('db'))]])(
      '%s returns the ordinary nearby result', async (_name, arrange) => {
        arrange()
        const result = await service.getNearbyHoldings(37, 127, isbn, 5, { preferredLibraryId: 999 })
        expect(result.libraries.map((lib) => lib.id)).toEqual(near.slice(0, 10).map((lib) => lib.id))
      })
    it('keeps crawler lookups cache-only', async () => {
      await service.getNearbyHoldings(37, 127, isbn, 5, { cacheOnly: true, preferredLibraryId: near[3]!.id })
      expect(upstream.getBookOwnership.mock.calls.every((call) => call[3].cacheOnly === true)).toBe(true)
    })
    it('two readers with different libraries share per-library caches but never each other\'s order', async () => {
      const get = jest.fn(async (path: string, params: { libCode?: string }) => path === '/libSrchByBook'
        ? { response: { libs: [] } }
        : { response: { result: { hasBook: params.libCode === String(near[20]!.id) ? 'Y' : 'N', loanAvailable: params.libCode === String(near[20]!.id) ? 'Y' : 'N' } } })
      const real = new JeongbonaruService(...([{ get }, new CacheService()] as unknown as ConstructorParameters<typeof JeongbonaruService>))
      const shared = new LibrariesService(real, {} as never, {} as never, {} as never)
      jest.spyOn(shared, 'findNear').mockResolvedValue(near)
      const a = await shared.getNearbyHoldings(37, 127, isbn, 5, { preferredLibraryId: near[20]!.id })
      const b = await shared.getNearbyHoldings(37, 127, isbn, 5, { preferredLibraryId: near[21]!.id })
      const plain = await shared.getNearbyHoldings(37, 127, isbn)
      expect(a.libraries[0]).toMatchObject({ id: near[20]!.id, status: 'available' })
      expect(b.libraries[0]).toMatchObject({ id: near[21]!.id, status: 'not_held' })
      expect(b.libraries.map((lib) => lib.id)).not.toContain(near[20]!.id)
      expect(plain.libraries.map((lib) => lib.id)).toEqual(near.slice(0, 10).map((lib) => lib.id))
      // 1 index + 10 checks, then only the libraries not cached yet.
      expect(get).toHaveBeenCalledTimes(1 + 10 + 1 + 1)
    })
  })
})
