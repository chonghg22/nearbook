// No application env files. Works in its own nearbook_notification_test database, created next to the isolated
// localhost nearbook_account_test one, so it can run at the same time as the account suite.
jest.mock('@nearbook/db', () => {
  const url = process.env.NEARBOOK_ACCOUNT_TEST_DATABASE_URL
  if (!url) return { db: {} }
  const target = new URL(url)
  if (!['127.0.0.1', 'localhost'].includes(target.hostname) || target.pathname !== '/nearbook_account_test')
    throw new Error('Use isolated localhost nearbook_account_test only')
  target.pathname = '/nearbook_notification_test'
  target.searchParams.set('client_min_messages', 'warning')
  process.env.DATABASE_URL = target.href
  return jest.requireActual('@nearbook/db')
})
import { readFileSync } from 'fs'
import { createRequire } from 'module'
import { resolve } from 'path'
import { Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { db } from '@nearbook/db'
import { ResendWebhookService } from '../webhooks/resend-webhook.service'
import { NotificationsService } from './notifications.service'
import { WishlistDigestCron } from './wishlist-digest.cron'

const migrations = resolve(__dirname, '../../../../..', 'packages/db/src/migrations')
const suite = process.env.NEARBOOK_ACCOUNT_TEST_DATABASE_URL ? describe : describe.skip

suite('wishlist mail on isolated PostgreSQL', () => {
  const client = () => (db as unknown as { session: { client: { unsafe(q: string): Promise<any[]>; end(o: object): Promise<void> } } }).session.client
  const rows = (query: string) => client().unsafe(query)
  const resend = { send: jest.fn(async (mail: { to: string }) => ({ ok: true, messageId: `m-${mail.to}` })) }
  const push = { sendToUser: jest.fn(async () => ({ sent: 0 })) }
  const notify = { sendDiscord: jest.fn(async () => ({ sent: true })) }
  const failing = new Set<string>()
  const lookup = jest.fn(async (isbn: string) => {
    if (failing.has(isbn)) throw Object.assign(new Error('timeout'), { code: 'ECONNABORTED' })
    return { availability: { status: 'available' } }
  })
  const service = new NotificationsService({} as never, new ConfigService({}))
  const webhook = new ResendWebhookService(notify as never)
  const digest = () => new WishlistDigestCron({ getBookOwnershipAsCron: lookup } as never, service,
    resend as never, notify as never, push as never, { enabled: false } as never).run()
  const mailed = () => resend.send.mock.calls.map(([mail]) => mail.to)
  const preference = async (id: number) => (await rows(`SELECT email_on_available AS on, email_status AS status,
    soft_bounce_count AS soft, length(last_bounce_reason) AS reason FROM nearbook.notification_preferences WHERE user_id = ${id}`))[0]

  beforeAll(async () => {
    const admin = createRequire(require.resolve('@nearbook/db'))('postgres')(process.env.NEARBOOK_ACCOUNT_TEST_DATABASE_URL)
    await admin.unsafe('DROP DATABASE IF EXISTS nearbook_notification_test')
    await admin.unsafe('CREATE DATABASE nearbook_notification_test')
    await admin.end()
    // Only the tables this feature reads; the notification tables come from the real migrations.
    await rows(`CREATE SCHEMA nearbook; CREATE SCHEMA auth; CREATE EXTENSION pgcrypto;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS 'SELECT NULL::uuid';
      CREATE TABLE nearbook.users (id serial PRIMARY KEY, supabase_user_id text, email text, nickname text, region text);
      CREATE TABLE nearbook.libraries (id integer PRIMARY KEY, name text NOT NULL, region text);
      CREATE TABLE nearbook.library_cards (user_id integer, library_id integer, is_default boolean);
      CREATE TABLE nearbook.wishlists (user_id integer, isbn text);
      CREATE TABLE nearbook.book_cache (isbn text, title text, author text, cover_url text);
      INSERT INTO nearbook.libraries VALUES (1, '시험 도서관', '서울')`)
    for (const file of ['0008_notifications.sql', '0009_notification_reputation_and_frequency.sql'])
      await rows(readFileSync(resolve(migrations, file), 'utf8').replaceAll('gen_random_bytes(', 'public.gen_random_bytes('))
  })
  beforeEach(async () => {
    jest.clearAllMocks()
    failing.clear()
    for (const level of ['log', 'warn', 'error'] as const) jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined)
    await rows(`TRUNCATE nearbook.users, nearbook.wishlists RESTART IDENTITY CASCADE;
      INSERT INTO nearbook.users (email, region) VALUES ('one@example.com', '서울'), ('two@example.com', '서울');
      INSERT INTO nearbook.wishlists VALUES (1, 'a'), (1, 'b'), (2, 'c')`)
  })
  afterAll(async () => { await client().end({ timeout: 5 }) })

  it('retries only the failed book and never repeats a mail', async () => {
    failing.add('a')
    expect(await digest()).toMatchObject({ failedBooks: 1 })
    expect(mailed()).toEqual(['one@example.com', 'two@example.com'])
    expect(await rows('SELECT isbn, status, resend_message_id AS id FROM nearbook.notification_logs ORDER BY id'))
      .toEqual([{ isbn: 'b', status: 'sent', id: 'm-one@example.com' }, { isbn: 'c', status: 'sent', id: 'm-two@example.com' }])

    failing.clear()
    lookup.mockClear()
    await digest()
    expect(lookup.mock.calls).toEqual([['a', 1]])
    await digest()
    expect(mailed()).toEqual(['one@example.com', 'two@example.com', 'one@example.com'])
  })

  it('mails again once the seven-day window has passed', async () => {
    await digest()
    await rows(`UPDATE nearbook.notification_logs SET sent_at = now() - interval '8 days' WHERE user_id = 2`)
    await digest()
    expect(mailed()).toEqual(['one@example.com', 'two@example.com', 'two@example.com'])
  })

  it('unsubscribe stops the next mail for that reader only', async () => {
    const [{ token }] = await rows('SELECT unsubscribe_token AS token FROM nearbook.notification_preferences WHERE user_id = 1')
    await service.unsubscribeByToken(token)
    await digest()
    expect(mailed()).toEqual(['two@example.com'])
  })

  it('a permanent bounce stops mail even with a message longer than the column', async () => {
    await webhook.handleEvent({ type: 'email.bounced',
      data: { email_id: 'm', to: ['one@example.com'], bounce: { type: 'Permanent', message: '가'.repeat(400) } } })
    expect(await preference(1)).toEqual({ on: false, status: 'bounced', soft: 0, reason: 256 })
    await digest()
    expect(mailed()).toEqual(['two@example.com'])
  })

  it('three temporary bounces stop mail, but a delivery in between starts the count again', async () => {
    const bounce = () => webhook.handleEvent({ type: 'email.bounced',
      data: { email_id: 'm', to: ['one@example.com'], bounce: { type: 'Transient' } } })
    await bounce()
    await bounce()
    await webhook.handleEvent({ type: 'email.delivered', data: { email_id: 'm', to: ['one@example.com'] } })
    await bounce()
    await bounce()
    expect(await preference(1)).toMatchObject({ on: true, status: 'active', soft: 2 })
    await bounce()
    expect(await preference(1)).toMatchObject({ on: false, status: 'soft_failing', soft: 3 })
    expect(await preference(2)).toMatchObject({ on: true, soft: 0 })
  })

  it('a spam complaint stops mail and marks the sent log', async () => {
    await digest()
    await webhook.handleEvent({ type: 'email.complained', data: { email_id: 'm-one@example.com', to: ['one@example.com'] } })
    expect(await preference(1)).toMatchObject({ on: false, status: 'complained' })
    expect(await rows(`SELECT DISTINCT delivery_status AS d FROM nearbook.notification_logs WHERE user_id = 1`)).toEqual([{ d: 'complained' }])
  })
})
