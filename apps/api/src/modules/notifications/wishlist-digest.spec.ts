import { WishlistDigestCron } from './wishlist-digest.cron'

jest.mock('@nearbook/db', () => {
  const state = { existing: new Set<number>(), insertFailsFor: new Set<number>(), logged: [] as number[] }
  return {
    state,
    db: {
      select: () => ({ from: () => ({ where: async (id: number) => (state.existing.has(id) ? [{ id }] : []) }) }),
      insert: () => ({
        values: async (rows: { userId: number }[]) => {
          if (state.insertFailsFor.has(rows[0].userId)) throw Object.assign(new Error('fk'), { code: '23503' })
          state.logged.push(rows[0].userId)
        },
      }),
      update: () => ({ set: () => ({ where: async () => [] }) }),
    },
    eq: (_column: unknown, value: unknown) => value,
    users: {}, notificationLogs: {}, notificationPreferences: {},
  }
})
const { state } = jest.requireMock('@nearbook/db')

it('skips accounts deleted during the batch and still notifies everyone after them', async () => {
  const resend = { send: jest.fn(async () => ({ ok: true, messageId: 'm' })) }
  const push = { sendToUser: jest.fn(async () => ({ sent: 0 })) }
  const cron = new WishlistDigestCron({} as never, {} as never, resend as never, {} as never, push as never)
  const candidate = (userId: number) => ({
    userId, email: `reader${userId}@example.com`, nickname: null, unsubscribeToken: 't', isbn: '9788936434120',
    title: '책', author: null, coverUrl: null, libraryId: 1, libraryName: '도서관', digestFrequency: 'daily',
  })
  jest.spyOn(cron as any, 'collectCandidates').mockResolvedValue([1, 2, 3, 4].map(candidate))
  state.existing = new Set([1, 3, 4]) // 2 left before its turn
  state.insertFailsFor = new Set([3]) // 3 left between the check and the log

  const result = await (cron as any).runForFrequency('daily', { lookbackDays: 1 })

  expect(resend.send.mock.calls.map(([mail]: any) => mail.to)).toEqual(['reader1@example.com', 'reader3@example.com', 'reader4@example.com'])
  expect(push.sendToUser).toHaveBeenCalledTimes(3)
  expect(state.logged).toEqual([1, 4])
  expect(result).toMatchObject({ sentUsers: 2, failedUsers: 1 })
})
