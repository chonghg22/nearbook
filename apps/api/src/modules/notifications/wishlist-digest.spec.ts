import { createECDH, randomBytes } from 'crypto'
import { AddressInfo, createServer, Socket } from 'net'
import { Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { JeongbonaruService } from '../jeongbonaru/jeongbonaru.service'
import { QuotaBlockedError, QuotaAccountingUnavailableError } from '../quota/quota.errors'
import { PushService } from './push.service'
import { WishlistDigestCron } from './wishlist-digest.cron'

// In-memory stand-in for the tables the digest touches. No mail, push or provider call leaves this machine.
jest.mock('@nearbook/db', () => {
  const users = { id: 'users.id' }, wishlists = {}, bookCache = {}, pushSubscriptions = {}
  const notificationPreferences = { emailOnAvailable: 'pref.on', emailStatus: 'pref.status' }
  const notificationLogs = { id: 'logs.id', userId: 'logs.userId', isbn: 'logs.isbn', status: 'logs.status' }
  const state = {
    readers: [] as { userId: number; isbns: string[]; frequency: string }[],
    deleted: new Set<number>(), mailOff: new Set<number>(), bounced: new Set<number>(),
    subscriptions: [] as { id: number; userId: number }[], removedSubscriptions: 0, insertError: new Map<number, string>(),
    callsToday: 0,
    logs: [] as { id: number; userId: number; isbn: string; status: string; resendMessageId?: string | null }[],
  }
  const value = (conditions: any[], column: string) => conditions.find((c) => c?.column === column)?.value
  const db = {
    execute: async () => [{ count: state.callsToday }],
    select: () => ({
      from: (table: unknown) => ({
        innerJoin: () => ({ where: async (conditions: any[]) => state.readers
          .filter((r) => conditions.some((c) => c?.value === r.frequency))
          .filter((r) => [undefined, r.userId].includes(value(conditions, 'users.id')) && !state.deleted.has(r.userId))
          .filter((r) => !(value(conditions, 'pref.on') && state.mailOff.has(r.userId)))
          .filter((r) => !(value(conditions, 'pref.status') === 'active' && state.bounced.has(r.userId)))
          .map((r) => ({ userId: r.userId, email: `reader${r.userId}@example.com`, nickname: null, region: null,
            unsubscribeToken: 't', digestFrequency: r.frequency })) }),
        leftJoin: () => ({ where: async (c: any) =>
          (state.readers.find((r) => r.userId === c.value)?.isbns ?? []).map((isbn) => ({ isbn, title: isbn })) }),
        where: (c: any) => table === pushSubscriptions
          ? Promise.resolve(state.subscriptions.filter((s) => s.userId === c.value))
          : { limit: async () => state.logs.filter((log) => log.userId === value(c, 'logs.userId') &&
              log.isbn === value(c, 'logs.isbn') && log.status === value(c, 'logs.status')) },
      }),
    }),
    delete: () => ({ where: async () => { state.removedSubscriptions += 1 } }),
    insert: () => ({ values: (rows: any[]) => ({ returning: async () => {
      const code = state.insertError.get(rows[0].userId)
      if (code) throw Object.assign(new Error('insert'), { code })
      const saved = rows.map((row, i) => ({ ...row, id: state.logs.length + i + 1 }))
      state.logs.push(...saved)
      return saved
    } }) }),
    update: (table: unknown) => ({ set: (patch: object) => ({ where: async (c: any) => {
      if (table === notificationLogs) state.logs.filter((log) => c.value.includes(log.id)).forEach((log) => Object.assign(log, patch))
    } }) }),
  }
  const condition = (column: unknown, value: unknown) => ({ column, value })
  return { state, db, users, wishlists, notificationPreferences, bookCache, notificationLogs, pushSubscriptions,
    eq: condition, inArray: condition, and: (...all: unknown[]) => all, sql: () => ({}) }
})
const { state } = jest.requireMock('@nearbook/db')

beforeEach(() => {
  Object.assign(state, { readers: [], deleted: new Set(), mailOff: new Set(), bounced: new Set(), subscriptions: [], removedSubscriptions: 0, insertError: new Map(), logs: [], callsToday: 0 })
  jest.useFakeTimers({ now: new Date('2026-12-26T19:00:00Z') }) // Sunday 04:00 KST: daily only
  jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
  jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
  jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
})
afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks() })

const answer = (loanAvailable: 'Y' | 'N') => ({ response: { result: { hasBook: 'Y', loanAvailable } } })

/** Real JeongbonaruService over a fake transport, so priority, cache and answer checks are the shipped ones. */
function setup(provider: (isbn: string) => unknown = () => answer('Y'), pushService?: PushService) {
  const stored = new Map<string, unknown>()
  const client = { get: jest.fn<Promise<unknown>, [string, { isbn13: string }, object]>(async (_path, params) => provider(params.isbn13)) }
  const cache = { get: (key: string) => stored.get(key), set: (key: string, v: unknown) => stored.set(key, v) }
  const resend = { send: jest.fn<Promise<{ ok: boolean; messageId: string | null }>, [{ to: string; text: string }]>(
    async () => ({ ok: true, messageId: 'm' })) }
  const push = { sendToUser: jest.fn(async () => ({ sent: 0 })) }
  const notify = { sendDiscord: jest.fn<Promise<unknown>, [{ title: string; description: string }]>(async () => ({ sent: true })) }
  const cron = new WishlistDigestCron(
    new JeongbonaruService(client as never, cache as never),
    { getDefaultLibraryForUser: async () => ({ libraryId: 1, libraryName: '도서관' }) } as never,
    resend as never, notify as never, pushService ?? (push as never), { enabled: false, anyEnabled: false } as never,
  )
  const asked = () => client.get.mock.calls.map(([, params]) => params.isbn13)
  const mailed = () => resend.send.mock.calls.map(([mail]) => mail.to)
  return { cron, client, stored, resend, push, notify, asked, mailed }
}
const readers = (...books: string[][]) => {
  state.readers = books.map((isbns, i) => ({ userId: i + 1, isbns, frequency: 'daily' }))
}
const timeout = () => { throw Object.assign(new Error('https://provider.invalid?authKey=secret'), { code: 'ECONNABORTED' }) }

describe('lookup failures', () => {
  it('keeps going after one failed book, warns, and checks that book again on the next run', async () => {
    readers(['a', 'b'], ['c'])
    let down = true
    const { cron, notify, asked, mailed, resend, stored } = setup((isbn) => (isbn === 'a' && down ? timeout() : answer('Y')))

    expect(await cron.run()).toMatchObject({ failedBooks: 1, uncheckedBooks: 0, daily: { sentUsers: 2 } })
    expect(asked()).toEqual(['a', 'b', 'c'])
    expect(mailed()).toEqual(['reader1@example.com', 'reader2@example.com'])
    expect(notify.sendDiscord).toHaveBeenCalledTimes(1)
    expect(notify.sendDiscord.mock.calls[0][0].description).toContain('조회 실패 1권')
    // The failure is stored nowhere: no log row and no cached "not available".
    expect(state.logs.map((log: { isbn: string }) => log.isbn)).toEqual(['b', 'c'])
    expect([...stored.keys()]).toEqual(['loan:v2:b:1', 'loan:v2:c:1'])

    down = false
    await cron.run()
    expect(asked()).toEqual(['a', 'b', 'c', 'a'])
    expect(mailed()).toHaveLength(3)
    expect(resend.send.mock.calls[2][0].text).toContain('a')
    expect(notify.sendDiscord).toHaveBeenCalledTimes(1)
  })

  it('treats an incomplete answer as a failure, not as "not available"', async () => {
    readers(['a'])
    const { cron, mailed } = setup(() => ({ response: { result: { hasBook: 'Y' } } }))
    expect(await cron.run()).toMatchObject({ failedBooks: 1 })
    expect(mailed()).toEqual([])
  })

  it('never logs the provider message, which can carry the key', async () => {
    readers(['a'])
    const { cron, notify } = setup(timeout)
    await cron.run()
    const output = JSON.stringify([(Logger.prototype.warn as jest.Mock).mock.calls, notify.sendDiscord.mock.calls])
    expect(output).toContain('reason=timeout')
    expect(output).not.toMatch(/secret|authKey|@example/)
  })

  it('asks once per book and library, even when the first try failed', async () => {
    readers(['a', 'b'], ['a', 'b'], ['a'])
    const { cron, asked } = setup((isbn) => (isbn === 'a' ? timeout() : answer('N')))
    expect(await cron.run()).toMatchObject({ failedBooks: 3 })
    expect(asked()).toEqual(['a', 'b'])
  })

  it('stops after five provider failures in a row instead of spending the budget', async () => {
    readers(['1', '2', '3', '4', '5', '6', '7'], ['8'])
    const { cron, asked, notify } = setup(timeout)
    expect(await cron.run()).toMatchObject({ failedBooks: 5, uncheckedBooks: 3, stopped: 'provider' })
    expect(asked()).toHaveLength(5)
    expect(notify.sendDiscord.mock.calls[0][0].description).toContain('확인하지 못한 책 3권')
  })
})

describe('quota', () => {
  it('no longer skips at the old 400 calls while the ledger still has room', async () => {
    readers(['a'])
    state.callsToday = 485 // 2026-12-23, configured limit 1,900
    const { cron, mailed } = setup()
    expect(await cron.run()).toMatchObject({ skipped: false })
    expect(mailed()).toEqual(['reader1@example.com'])
  })

  it('spends the regular refresh share at LOW priority and leaves the limit to the ledger', async () => {
    readers(['a'])
    const { cron, client } = setup()
    await cron.run()
    expect(client.get).toHaveBeenCalledWith('/bookExist', { isbn13: 'a', libCode: 1 }, { timeoutMs: 5000, priority: 'LOW' })
  })

  it.each([
    ['share used up', () => new QuotaBlockedError('QUOTA_BLOCKED_SCOPE')],
    ['ledger unavailable', () => new QuotaAccountingUnavailableError()],
  ])('%s: stops asking, warns, and still mails what was confirmed', async (_name, error) => {
    readers(['a'], ['b', 'c'])
    const { cron, asked, mailed, notify } = setup((isbn) => { if (isbn !== 'a') throw error(); return answer('Y') })
    expect(await cron.run()).toMatchObject({ failedBooks: 0, uncheckedBooks: 2, stopped: 'quota' })
    expect(asked()).toEqual(['a', 'b'])
    expect(mailed()).toEqual(['reader1@example.com'])
    expect(notify.sendDiscord.mock.calls[0][0].description).toContain('확인하지 못한 책 2권')
  })
})

describe('no repeated mail', () => {
  it('does not mail a confirmed book again on the next run', async () => {
    readers(['a'])
    const { cron, mailed, notify } = setup()
    await cron.run()
    await cron.run()
    expect(mailed()).toHaveLength(1)
    expect(state.logs).toMatchObject([{ status: 'sent', resendMessageId: 'm' }])
    expect(notify.sendDiscord).not.toHaveBeenCalled()
  })

  it('retries a mail the sender rejected', async () => {
    readers(['a'])
    const { cron, resend, notify } = setup()
    resend.send.mockResolvedValueOnce({ ok: false, messageId: null })
    await cron.run()
    expect(state.logs).toMatchObject([{ status: 'failed' }])
    expect(notify.sendDiscord.mock.calls[0][0].description).toContain('메일 실패 1명')
    await cron.run()
    expect(resend.send).toHaveBeenCalledTimes(2)
  })

  it('keeps the log when push fails after the mail went out', async () => {
    readers(['a'], ['b'])
    const { cron, push, mailed } = setup()
    push.sendToUser.mockRejectedValueOnce(new Error('push store'))
    await cron.run()
    await cron.run()
    expect(mailed()).toEqual(['reader1@example.com', 'reader2@example.com'])
  })

  it('sends nothing to someone whose log cannot be saved, warns, and stops', async () => {
    readers(['a'], ['b'], ['c'])
    state.insertError.set(2, '53100')
    const { cron, mailed, notify } = setup()
    await expect(cron.run()).rejects.toMatchObject({ code: '53100' })
    expect(mailed()).toEqual(['reader1@example.com'])
    expect(notify.sendDiscord).toHaveBeenCalledWith(expect.objectContaining({ level: 'warn', title: '찜 알림 중단' }))

    state.insertError.clear()
    await cron.run()
    expect(mailed()).toEqual(['reader1@example.com', 'reader2@example.com', 'reader3@example.com'])
  })

  it('refuses to start while another run is going', async () => {
    readers(['a'])
    const { cron, mailed } = setup()
    const [first, second] = await Promise.all([cron.run('scheduled'), cron.run('manual')])
    expect(first).toMatchObject({ skipped: false })
    expect(second).toMatchObject({ skipped: true, reason: 'running' })
    expect(mailed()).toHaveLength(1)
  })
})

it('a push server that never answers costs one subscription its message, not the run', async () => {
  jest.useRealTimers()
  const sockets: Socket[] = []
  const silent = createServer((socket) => { sockets.push(socket) }) // accepts, never replies
  await new Promise<void>((resolve) => silent.listen(0, '127.0.0.1', resolve))
  const endpoint = `https://127.0.0.1:${(silent.address() as AddressInfo).port}/push`
  const [receiver, vapid] = [createECDH('prime256v1'), createECDH('prime256v1')]
  receiver.generateKeys()
  vapid.setPrivateKey(Buffer.alloc(32, 1)) // fixture, not a real key
  const keys = { p256dh: receiver.getPublicKey('base64url'), auth: randomBytes(16).toString('base64url') }
  const push = new PushService(new ConfigService({
    NEXT_PUBLIC_VAPID_PUBLIC_KEY: vapid.getPublicKey('base64url'), VAPID_PRIVATE_KEY: vapid.getPrivateKey('base64url'),
  }))
  expect(push).toMatchObject({ timeoutMs: 10_000 })
  Object.assign(push, { timeoutMs: 100 })
  try {
    readers(['a'], ['b'])
    state.subscriptions = [1, 1, 2].map((userId, id) => ({ id, userId, endpoint, ...keys }))
    const { cron, mailed } = setup(undefined, push)
    expect(await cron.run()).toMatchObject({ skipped: false, daily: { sentUsers: 2 } })
    expect(sockets).toHaveLength(3)
    expect(mailed()).toEqual(['reader1@example.com', 'reader2@example.com'])
    expect(state.removedSubscriptions).toBe(0) // slow is not gone
    expect(await cron.run()).toMatchObject({ skipped: false }) // the next day still starts
  } finally {
    sockets.forEach((socket) => socket.destroy())
    silent.close()
  }
})

it('does not mail or push someone who turned mail off, or bounced, while books were being checked', async () => {
  readers(['a'], ['b'], ['c'])
  const { cron, mailed, push } = setup((isbn) => {
    if (isbn === 'c') { state.mailOff.add(1); state.bounced.add(2) } // the last lookup, before the first mail
    return answer('Y')
  })
  await cron.run()
  expect(mailed()).toEqual(['reader3@example.com'])
  expect(push.sendToUser).toHaveBeenCalledTimes(1)
  expect(state.logs).toHaveLength(1)
})

it('skips accounts deleted during the run and still notifies everyone after them', async () => {
  readers(['a'], ['b'], ['c'], ['d'])
  state.insertError.set(3, '23503') // left between the check and the log
  const { cron, mailed, push } = setup((isbn) => {
    if (isbn === 'd') state.deleted.add(2) // left before their turn
    return answer('Y')
  })
  expect(await cron.run()).toMatchObject({ daily: { sentUsers: 2, failedUsers: 1 } })
  expect(mailed()).toEqual(['reader1@example.com', 'reader4@example.com'])
  expect(push.sendToUser).toHaveBeenCalledTimes(2)
})
