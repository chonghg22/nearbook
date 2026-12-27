import { AdminNoticesService } from './admin-notices.service'

// One-row stand-in for the notices table; no database is contacted.
let row: Record<string, any> | undefined
jest.mock('@nearbook/db', () => {
  const rows = () => (row ? [{ ...row }] : [])
  return {
    db: {
      select: () => ({ from: () => ({ where: () => ({ limit: async () => rows() }) }) }),
      insert: () => ({ values: (values: object) => ({ returning: async () => { row = { id: 1, ...values }; return rows() } }) }),
      update: () => ({ set: (values: object) => ({ where: () => ({ returning: async () => {
        if (row) row = { ...row, ...values }
        return rows()
      } }) }) }),
    },
    notices: {},
    eq: jest.fn(),
    // The old code used sql`published_at` to mean "leave the column as it is".
    sql: () => row?.publishedAt,
  }
})

const day = (n: number) => new Date(Date.UTC(2026, 11, n, 3))
// Dates are shown by day, so compare the day only.
const shownDay = () => row!.publishedAt.toISOString().slice(0, 10)
const text = { title: '점검 안내', content: '점검 내용입니다' }

describe('notice publish date', () => {
  const service = new AdminNoticesService()
  beforeEach(() => jest.useFakeTimers({ now: day(1) }))
  afterEach(() => { jest.useRealTimers(); row = undefined })

  it('keeps the date when a published notice is edited (the form always sends isPublished)', async () => {
    await service.create({ ...text, isPublished: true })
    jest.setSystemTime(day(20))
    await service.update(1, { ...text, title: '점검 안내(오타 수정)', isPublished: true })
    expect(row).toMatchObject({ title: '점검 안내(오타 수정)', updatedAt: day(20) })
    expect(shownDay()).toBe('2026-12-01')
    await service.setPublish(1, true)
    expect(shownDay()).toBe('2026-12-01')
  })

  it.each(['form', 'toggle'])('dates a draft on the day it is first published by the %s', async (by) => {
    await service.create({ ...text, isPublished: false })
    jest.setSystemTime(day(5))
    await service.update(1, { ...text, content: '아직 초안입니다', isPublished: false })
    jest.setSystemTime(day(10))
    if (by === 'form') await service.update(1, { ...text, isPublished: true })
    else await service.setPublish(1, true)
    expect(shownDay()).toBe('2026-12-10')
  })

  it.each([true, false])('keeps the first date when hidden and published again (created published: %s)', async (published) => {
    await service.create({ ...text, isPublished: published })
    if (!published) await service.setPublish(1, true)
    jest.setSystemTime(day(20))
    await service.setPublish(1, false)
    jest.setSystemTime(day(21))
    await service.update(1, { ...text, isPublished: false })
    jest.setSystemTime(day(25))
    await service.setPublish(1, true)
    expect(shownDay()).toBe('2026-12-01')
  })

  it('reports a missing notice', async () => {
    await expect(service.setPublish(9, true)).rejects.toThrow('Notice not found')
    await expect(service.update(9, { isPublished: true })).rejects.toThrow('Notice not found')
  })
})
