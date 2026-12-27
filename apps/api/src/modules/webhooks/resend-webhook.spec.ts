import { Logger } from '@nestjs/common'
import { Webhook } from 'svix'
import { ResendWebhookController } from './resend.controller'
import { ResendWebhookEvent, ResendWebhookService } from './resend-webhook.service'

// Real query builder over a recording transport: no database, mail or Discord call is made.
jest.mock('@nearbook/db', () => {
  process.env.DATABASE_URL ??= 'postgres://127.0.0.1:1/unused'
  const actual = jest.requireActual('@nearbook/db')
  const { drizzle } = jest.requireActual('drizzle-orm/pg-proxy')
  const state = { queries: [] as { sql: string; params: unknown[] }[], known: true, softBounces: 1 }
  const db = drizzle(async (sql: string, params: unknown[]) => {
    state.queries.push({ sql, params })
    if (sql.startsWith('select "id"')) return { rows: state.known ? [[7]] : [] }
    if (sql.includes('returning "soft_bounce_count"')) return { rows: [[state.softBounces]] }
    return { rows: [] }
  })
  db.execute = async () => [{ sent_count: 1000, complained_count: 1 }]
  return { ...actual, db, state }
})
const { state } = jest.requireMock('@nearbook/db')

const notify = { sendDiscord: jest.fn<Promise<unknown>, [{ title: string }]>(async () => ({ sent: true })) }
const service = new ResendWebhookService(notify as never)
const event = (type: ResendWebhookEvent['type'], bounce?: ResendWebhookEvent['data']['bounce']): ResendWebhookEvent =>
  ({ type, data: { email_id: 'mail-1', to: [' Reader@Example.com '], bounce } })
/** Updates to one table, as { sql, params }. */
const updates = (table: string) => state.queries.filter((q: { sql: string }) => q.sql.startsWith(`update "nearbook"."${table}"`))
const preference = () => updates('notification_preferences')

beforeEach(() => {
  Object.assign(state, { queries: [], known: true, softBounces: 1 })
  notify.sendDiscord.mockClear()
  jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
  jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
})
afterEach(() => jest.restoreAllMocks())

it('turns mail off at once after a permanent bounce', async () => {
  await service.handleEvent(event('email.bounced', { type: 'Permanent', message: 'no such mailbox' }))
  expect(updates('notification_logs')[0].params).toEqual(['bounced', expect.any(String), 'mail-1'])
  expect(state.queries.find((q: { sql: string }) => q.sql.startsWith('select')).params).toContain('reader@example.com')
  expect(preference()).toHaveLength(1)
  expect(preference()[0].sql).toContain('where "notification_preferences"."user_id" =')
  expect(preference()[0].params).toEqual(expect.arrayContaining([false, 'bounced', 'no such mailbox', 7]))
})

it('fits a long bounce message into the 256-character column so the address is still turned off', async () => {
  await service.handleEvent(event('email.bounced', { type: 'Permanent', message: '가'.repeat(400) }))
  expect(preference()[0].params).toEqual(expect.arrayContaining([false, 'bounced', '가'.repeat(256)]))
})

it.each([[1, 1], [2, 1], [3, 2]])('counts temporary bounce %i and turns mail off only at three', async (count, statements) => {
  state.softBounces = count
  await service.handleEvent(event('email.bounced', { type: 'Transient' }))
  expect(preference()).toHaveLength(statements)
  expect(preference()[0].params).not.toContain(false)
  if (count === 3) expect(preference()[1].params).toEqual(expect.arrayContaining([false, 'soft_failing', 7]))
})

it('turns mail off after a spam complaint and warns the operator', async () => {
  await service.handleEvent(event('email.complained'))
  expect(preference()[0].params).toEqual(expect.arrayContaining([false, 'complained', 7]))
  expect(notify.sendDiscord.mock.calls.map(([alert]) => alert.title)).toEqual(['Resend complaint 수신'])
  // 1 of 1000 is exactly 0.1%: at the threshold, not over it.
})

it('clears the temporary bounce count on delivery without turning mail back on', async () => {
  await service.handleEvent(event('email.delivered'))
  expect(preference()[0].params).toEqual([0, expect.any(String), 7])
})

it('changes no preference for a delayed mail or an unknown address', async () => {
  await service.handleEvent(event('email.delivery_delayed'))
  state.known = false
  await service.handleEvent(event('email.bounced', { type: 'Permanent' }))
  expect(updates('notification_logs')).toHaveLength(2)
  expect(preference()).toEqual([])
})

describe('signature', () => {
  const secret = `whsec_${Buffer.from('fixture-signing-key-000000000000').toString('base64')}`
  const previous = process.env.RESEND_WEBHOOK_SECRET
  beforeEach(() => { process.env.RESEND_WEBHOOK_SECRET = secret })
  afterAll(() => { if (previous === undefined) delete process.env.RESEND_WEBHOOK_SECRET; else process.env.RESEND_WEBHOOK_SECRET = previous })

  const send = (signedBody: string, sentBody = signedBody) => {
    const now = new Date()
    const signature = new Webhook(secret).sign('msg-1', now, signedBody)
    return new ResendWebhookController(service).handle({ rawBody: Buffer.from(sentBody) } as never,
      'msg-1', String(Math.floor(now.getTime() / 1000)), signature)
  }

  it('accepts a signed event', async () => {
    await expect(send(JSON.stringify(event('email.delivered')))).resolves.toEqual({ received: true })
    expect(updates('notification_logs')).toHaveLength(1)
  })

  it('rejects a changed body without touching anyone', async () => {
    const body = JSON.stringify(event('email.delivered'))
    await expect(send(body, body.replace('delivered', 'complained'))).rejects.toThrow('invalid signature')
    expect(state.queries).toEqual([])
  })
})
