// No application env files. Only an isolated localhost nearbook_review_test database is accepted; its nearbook
// schema is dropped and rebuilt. The app connects as a role shaped like production's: not the owner,
// BYPASSRLS, and only SELECT/INSERT on book_acquisition_attempts.
const APP_ROLE = 'nearbook_review_test_app'
jest.mock('@nearbook/db', () => {
  const url = process.env.NEARBOOK_REVIEW_TEST_DATABASE_URL
  if (!url) return { db: {} }
  const target = new URL(url)
  if (!['127.0.0.1', 'localhost'].includes(target.hostname) || target.pathname !== '/nearbook_review_test')
    throw new Error('Use isolated localhost nearbook_review_test only')
  target.username = target.password = 'nearbook_review_test_app'
  process.env.DATABASE_URL = target.href
  return jest.requireActual('@nearbook/db')
})
import { spawnSync } from 'child_process'
import { randomBytes } from 'crypto'
import { createRequire } from 'module'
import { resolve } from 'path'
import type { INestApplication } from '@nestjs/common'
import { ConfigModule } from '@nestjs/config'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { db } from '@nearbook/db'
import { rebuildSchema } from '../../../../test/rebuild-schema'
import { AccountModule } from '../../account/account.module'
import { LibraryCardsModule } from '../../library-cards/library-cards.module'
import { JeongbonaruService } from '../../jeongbonaru/jeongbonaru.service'
import { NotificationsService } from '../../notifications/notifications.service'
import { WishlistDigestCron } from '../../notifications/wishlist-digest.cron'
import { WishlistsService } from '../../wishlists/wishlists.service'
import { AuthModule } from '../auth.module'
import { SessionService } from '../session.service'

const root = resolve(__dirname, '../../../../../..')
const ID = 'store-reviewer'
const PASSWORD = randomBytes(18).toString('base64url')
const suite = process.env.NEARBOOK_REVIEW_TEST_DATABASE_URL ? describe : describe.skip

suite('review login on isolated PostgreSQL with the production role shape', () => {
  let app: INestApplication
  let owner: { unsafe(query: string): Promise<any[]>; end(options: object): Promise<void> }
  const rows = (query: string) => owner.unsafe(query)
  const count = async (from: string) => (await rows(`SELECT count(*)::int AS n FROM nearbook.${from}`))[0].n
  const http = () => request(app.getHttpServer())
  const signIn = () => http().post('/auth/review/session').send({ username: ID, password: PASSWORD })
  const as = (session: { accessToken: string }) => ['Authorization', `Bearer ${session.accessToken}`] as const
  const outside = { getBookOwnership: jest.fn() }
  const mail = { send: jest.fn() }
  const push = { sendToUser: jest.fn() }

  beforeAll(async () => {
    const postgres = createRequire(resolve(root, 'packages/db/package.json'))('postgres')
    const url = new URL(process.env.NEARBOOK_REVIEW_TEST_DATABASE_URL!)
    url.searchParams.set('client_min_messages', 'warning')
    owner = postgres(url.href, { max: 1 })
    const made = spawnSync(process.execPath, [resolve(root, 'apps/api/scripts/review-login-hash.cjs')], { input: PASSWORD, encoding: 'utf8' })
    // Without a hash the login is off and every test below would only see 404.
    expect(made).toMatchObject({ status: 0, stdout: expect.stringMatching(/^REVIEW_LOGIN_PASSWORD_HASH=scrypt:/) })
    Object.assign(process.env, {
      AUTH_JWT_SECRET: 'isolated-test-secret-0123456789abcdef',
      REVIEW_LOGIN_ID: ID,
      REVIEW_LOGIN_PASSWORD_HASH: made.stdout.trim().split('=')[1],
    })
    const module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }), AuthModule, AccountModule, LibraryCardsModule],
    }).compile()
    app = module.createNestApplication()
    // One server on a port of our own: supertest would otherwise open a random port per request, and on macOS
    // that can be one another program already answers on 127.0.0.1.
    await app.listen(0, '127.0.0.1')
    await http().get('/auth/review').expect(200, { enabled: true })
  })
  beforeEach(async () => {
    jest.resetAllMocks()
    await rebuildSchema(rows)
    await rows(`
      DO $$ BEGIN CREATE ROLE ${APP_ROLE} LOGIN BYPASSRLS PASSWORD '${APP_ROLE}'; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
      GRANT USAGE ON SCHEMA nearbook TO ${APP_ROLE};
      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA nearbook TO ${APP_ROLE};
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA nearbook TO ${APP_ROLE};
      REVOKE UPDATE, DELETE ON nearbook.book_acquisition_attempts FROM ${APP_ROLE};
      INSERT INTO nearbook.libraries (id, name, address, region, lat, lng, location)
        VALUES (2, '서울도서관', '주소', '서울특별시 중구', 37, 127, '(127,37)');
      INSERT INTO nearbook.book_cache (isbn, title, cover_url, expires_at)
        SELECT '97911000000' || lpad(n::text, 2, '0'), '책 ' || n, CASE WHEN n = 2 THEN NULL ELSE 'https://cover.invalid/' || n END, now()
        FROM generate_series(1, 6) n;
      INSERT INTO nearbook.home_curations (section, period_key, rank, isbn)
        SELECT 'loan_item_books', p, n, '97911000000' || lpad(n::text, 2, '0') FROM generate_series(1, 6) n, (VALUES ('a'), ('b')) v(p);`)
  })
  afterAll(async () => {
    await app?.close()
    await (db as unknown as { session: { client: typeof owner } }).session.client.end({ timeout: 1 })
    await owner?.end({ timeout: 1 })
  })

  it('creates one plain user with examples from stored rows and keeps it across sign-ins', async () => {
    const first = (await signIn().expect(200)).body
    const second = (await signIn().expect(200)).body
    expect(second.user).toEqual(first.user)
    expect(first.user.provider).toBe('review')
    expect(await rows(`SELECT email, plan FROM nearbook.users`)).toEqual([{ email: null, plan: 'free' }])
    expect((await rows(`SELECT isbn FROM nearbook.wishlists ORDER BY isbn`)).map((row) => row.isbn))
      .toEqual(['9791100000001', '9791100000003', '9791100000004'])
    const cards = (await http().get('/me/library-cards').set(...as(first)).expect(200)).body
    expect(cards.data).toMatchObject([{ libraryId: 2, isDefault: true, library: { name: '서울도서관' } }])
    const saved = await new WishlistsService(outside as never).listByUser(first.user.id)
    expect(saved.data.every((item) => item.title && item.coverUrl)).toBe(true)
    expect(outside.getBookOwnership).not.toHaveBeenCalled()
  })

  it('leaves the reviewer’s own changes alone and refills only an emptied list', async () => {
    const session = (await signIn().expect(200)).body
    await rows(`DELETE FROM nearbook.wishlists WHERE isbn <> '9791100000004'; DELETE FROM nearbook.library_cards;
      INSERT INTO nearbook.library_cards (user_id, library_id) SELECT id, 1 FROM nearbook.users`)
    await signIn().expect(200)
    expect(await count('wishlists')).toBe(1)
    expect(await rows('SELECT library_id FROM nearbook.library_cards')).toEqual([{ library_id: 1 }])
    await rows('DELETE FROM nearbook.wishlists')
    await signIn().expect(200)
    expect(await count('wishlists')).toBe(3)
    expect(session.user.id).toBeDefined()
  })

  it('comes back as a new account after deletion, while old tokens stay dead', async () => {
    const old = (await signIn().expect(200)).body
    await http().delete('/me').set(...as(old)).expect(204)
    for (const table of ['users', 'auth_identities', 'auth_sessions', 'wishlists', 'library_cards']) expect(await count(table)).toBe(0)
    await http().get('/auth/me').set(...as(old)).expect(401)
    await http().post('/library-cards').set(...as(old)).send({ libraryId: 1 }).expect(401)
    await http().post('/auth/refresh').send({ refreshToken: old.refreshToken }).expect(401)
    expect(await count('users')).toBe(0)

    const again = (await signIn().expect(200)).body
    expect(again.user.id).not.toBe(old.user.id)
    expect([await count('wishlists'), await count('library_cards')]).toEqual([3, 1])
    await http().get('/auth/me').set(...as(old)).expect(401)
    await http().get('/auth/me').set(...as(again)).expect(200)
  })

  it('never touches or opens another account', async () => {
    const sessions = app.get(SessionService)
    // Same provider user id under Kakao must still be a different person.
    const reader = await sessions.signIn('kakao', 'app-review', '독자')
    const session = (await signIn().expect(200)).body
    expect(session.user.id).not.toBe(reader.user.id)
    expect((await http().get('/me/library-cards').set(...as(reader)).expect(200)).body.data).toEqual([])
    expect((await sessions.signIn('kakao', 'app-review', undefined)).user).toEqual(reader.user)
    await http().delete('/me').set(...as(session)).expect(204)
    await http().get('/auth/me').set(...as(reader)).expect(200)
    await http().post('/auth/review/session').send({ username: reader.user.id, password: PASSWORD }).expect(401)
  })

  it('ends every review session, and no other, when it is switched off', async () => {
    const sessions = app.get(SessionService)
    const reader = await sessions.signIn('kakao', '1', '독자')
    const session = (await signIn().expect(200)).body
    await sessions.revokeProvider('review', 3000)
    await http().post('/auth/refresh').send({ refreshToken: session.refreshToken }).expect(401)
    await http().post('/auth/refresh').send({ refreshToken: reader.refreshToken }).expect(200)
  })

  it('gives up ending sessions when the table stays locked', async () => {
    const session = (await signIn().expect(200)).body
    await rows('BEGIN; LOCK TABLE nearbook.auth_sessions IN ACCESS EXCLUSIVE MODE')
    try {
      await expect(app.get(SessionService).revokeProvider('review', 200)).rejects.toThrow(/statement timeout/)
    } finally {
      await rows('ROLLBACK')
    }
    await http().post('/auth/refresh').send({ refreshToken: session.refreshToken }).expect(200)
  })

  it('survives sign-ins and a deletion at the same time', async () => {
    for (let round = 0; round < 10; round++) {
      const session = (await signIn().expect(200)).body
      const [removed, ...opened] = await Promise.all([http().delete('/me').set(...as(session)), signIn(), signIn()])
      expect(removed.status).toBe(204)
      expect(opened.map((response) => response.status)).toEqual([200, 200])
      expect(await count('users')).toBeLessThanOrEqual(1)
    }
    await signIn().expect(200)
    expect([await count('users'), await count('wishlists'), await count('library_cards')]).toEqual([1, 3, 1])
    // 31 password checks run one after another here; on a busy machine that passes Jest's default 5 seconds.
  }, 30_000)

  it('is never picked for notification mail, even with every notification setting on', async () => {
    const session = (await signIn().expect(200)).body
    const notifications = new NotificationsService({ requireUser: async () => (await db.query.users.findFirst())! } as never, { get: () => undefined } as never)
    await notifications.reactivate(session.user.id)
    outside.getBookOwnership.mockResolvedValue({ response: { result: { loanAvailable: 'Y' } } })
    const cron = new WishlistDigestCron(outside as unknown as JeongbonaruService, notifications, mail as never, { sendDiscord: jest.fn() } as never, push as never)
    await expect(cron.run()).resolves.toMatchObject({ ok: true, skipped: false, daily: { users: 0, hits: 0 } })
    expect(outside.getBookOwnership).not.toHaveBeenCalled()
    expect(mail.send).not.toHaveBeenCalled()
    expect(push.sendToUser).not.toHaveBeenCalled()
    // Control: the same run does reach an account that has an address, so the empty result above means something.
    await rows(`UPDATE nearbook.users SET email = 'control@example.invalid'`)
    mail.send.mockResolvedValue({ ok: true, messageId: 'm' })
    await expect(cron.run()).resolves.toMatchObject({ daily: { users: 1 } })
  })
})
