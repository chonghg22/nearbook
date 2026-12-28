jest.mock('@nearbook/db', () => ({}))

import { JeongbonaruService } from '../jeongbonaru/jeongbonaru.service'
import { LibrariesController } from './libraries.controller'
import { LibrariesService } from './libraries.service'

describe('library detail API contract', () => {
  const getLibraryDetail = jest.fn()
  const client = { getLibraryDetail } as never
  const naru = new JeongbonaruService(client, {} as never)
  const controller = new LibrariesController(new LibrariesService(naru, client, {} as never, {} as never))
  const cacheInfo = { fetchedAt: '2026-12-01T02:00:00.000Z', stale: true }

  beforeEach(() => { getLibraryDetail.mockReset() })

  it('has no per-library popularity route and never reads the national ranking for a library', async () => {
    const proto = LibrariesController.prototype as unknown as Record<string, object>
    const routes = Object.getOwnPropertyNames(proto).map((name) => Reflect.getMetadata('path', proto[name]))
    expect(routes).toEqual(expect.arrayContaining([':id', ':id/new-arrivals', ':id/trends']))
    // /loanItemSrch is nationwide, so every library would show the same list under its own name.
    for (const path of [':id/popular', ':id/regional-popular', ':id/recent']) expect(routes).not.toContain(path)

    getLibraryDetail.mockResolvedValue({ cacheInfo, response: { results: [] } })
    for (const id of [141029, 124003]) await controller.getLibraryTrends(id)
    expect(getLibraryDetail.mock.calls.map(([endpoint]) => endpoint)).toEqual(Array(4).fill('/usageTrend'))
  })

  it('keeps the two trend series and cache metadata in the existing envelope', async () => {
    const hourlyCache = { ...cacheInfo, stale: false }
    getLibraryDetail.mockResolvedValueOnce({ cacheInfo, response: { results: [
      { result: { dayOfWeek: '월', loan: '4', return: '5' } },
    ] } }).mockResolvedValueOnce({ cacheInfo: hourlyCache, response: { results: [
      { result: { hour: '12', loan: '6', return: '7' } },
    ] } })
    expect(await controller.getLibraryTrends(111314)).toEqual({ data: {
      dayOfWeek: [{ dayOfWeek: '월', hour: null, loan: 4, return: 5 }],
      hours: [{ dayOfWeek: null, hour: '12', loan: 6, return: 7 }],
      cacheInfo: { days: cacheInfo, hours: hourlyCache },
    } })
    expect(getLibraryDetail.mock.calls).toEqual([
      ['/usageTrend', { libCode: 111314, type: 'D' }],
      ['/usageTrend', { libCode: 111314, type: 'H' }],
    ])
  })

  it('distinguishes an empty success from the existing 503 contract for cold failures', async () => {
    getLibraryDetail.mockResolvedValueOnce({ response: { results: [] }, cacheInfo })
      .mockResolvedValueOnce({ response: { results: [] }, cacheInfo })
      .mockRejectedValue(new Error('API_LIMIT_EXCEEDED'))
    await expect(controller.getLibraryTrends(111314)).resolves.toMatchObject({ data: { dayOfWeek: [], hours: [] } })
    await expect(controller.getLibraryTrends(111314)).rejects.toMatchObject({ status: 503 })
  })
})
