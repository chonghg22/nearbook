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

  it('returns the same book fields with a shared upstream query for different limits', async () => {
    getLibraryDetail.mockResolvedValue({
      cacheInfo,
      response: { docs: [
        { doc: { isbn13: '123', bookname: 'First', authors: 'Author', publisher: 'Publisher', loan_count: '17' } },
        { doc: { isbn13: '456', bookname: 'Second' } },
      ] },
    })
    const first = await controller.getLibraryPopular(111314, 1)
    expect(first).toEqual({ data: [{
      isbn: '123', title: 'First', author: 'Author', publisher: 'Publisher', coverUrl: null, loanCount: 17, cacheInfo,
    }] })
    const both = await controller.getLibraryPopular(111314, 20)
    expect(both.data).toHaveLength(2)
    expect(getLibraryDetail.mock.calls).toEqual(Array.from({ length: 2 }, () => [
      '/loanItemSrch', { libCode: 111314, pageNo: 1, pageSize: 200 },
    ]))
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
    getLibraryDetail.mockResolvedValueOnce({ response: { docs: [] }, cacheInfo })
      .mockRejectedValue(new Error('API_LIMIT_EXCEEDED'))
    await expect(controller.getLibraryPopular(111314, 20)).resolves.toEqual({ data: [] })
    await expect(controller.getLibraryPopular(111314, 20)).rejects.toMatchObject({ status: 503 })
    await expect(controller.getLibraryTrends(111314)).rejects.toMatchObject({ status: 503 })
  })
})
