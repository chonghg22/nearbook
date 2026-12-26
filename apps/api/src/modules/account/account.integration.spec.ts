// No application env files. Only an isolated localhost nearbook_account_test database is accepted;
// its nearbook schema is dropped and rebuilt from the real migrations.
jest.mock('@nearbook/db', () => {
  const url = process.env.NEARBOOK_ACCOUNT_TEST_DATABASE_URL
  if (!url) return { db: {} }
  const target = new URL(url)
  if (!['127.0.0.1', 'localhost'].includes(target.hostname) || target.pathname !== '/nearbook_account_test')
    throw new Error('Use isolated localhost nearbook_account_test only')
  target.searchParams.set('client_min_messages', 'warning')
  process.env.DATABASE_URL = target.href
  return jest.requireActual('@nearbook/db')
})
import { readFileSync, readdirSync } from 'fs'
import { resolve } from 'path'
import type { INestApplication } from '@nestjs/common'
import { ConfigModule } from '@nestjs/config'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { db, eq, users } from '@nearbook/db'
import { AnalyticsModule } from '../analytics/analytics.module'
import { AuthModule } from '../auth/auth.module'
import { AuthService } from '../auth/auth.service'
import { SessionService } from '../auth/session.service'
import { FeedbackModule } from '../feedback/feedback.module'
import { LibraryCardsModule } from '../library-cards/library-cards.module'
import { AccountModule } from './account.module'
import { AccountService } from './account.service'

const migrations = resolve(__dirname, '../../../../..', 'packages/db/src/migrations')
const OWNED = [
  'wishlists', 'library_cards', 'notification_preferences', 'notification_logs', 'push_subscriptions',
  'auth_identities', 'auth_sessions', 'events', 'feedback', 'search_logs',
]
const suite = process.env.NEARBOOK_ACCOUNT_TEST_DATABASE_URL ? describe : describe.skip

suite('account deletion on isolated PostgreSQL', () => {
  let app: INestApplication
  let sessions: SessionService
  const client = () => (db as unknown as { session: { client: { unsafe(q: string): Promise<any[]>; end(o: object): Promise<void> } } }).session.client
  const rows = (query: string) => client().unsafe(query)
  const http = () => request(app.getHttpServer())
  const remove = (token: string) => http().delete('/me').set('Authorization', `Bearer ${token}`)

  async function rebuild() {
    // PostGIS and Supabase helpers are not in the plain image; the stand-ins only let the migrations load.
    await rows(`DROP SCHEMA IF EXISTS nearbook CASCADE; DROP SCHEMA IF EXISTS auth CASCADE;
      CREATE SCHEMA nearbook; CREATE SCHEMA auth; CREATE TABLE auth.users (id uuid, email text, raw_user_meta_data jsonb);
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS 'SELECT NULL::uuid';
      DROP EXTENSION IF EXISTS pgcrypto; CREATE EXTENSION pgcrypto SCHEMA nearbook;
      CREATE OR REPLACE FUNCTION public.gen_random_bytes(integer) RETURNS bytea LANGUAGE sql AS 'SELECT nearbook.gen_random_bytes($1)';
      CREATE EXTENSION IF NOT EXISTS pg_trgm;
      DROP DOMAIN IF EXISTS geography; CREATE DOMAIN geography AS point;
      DO $$ BEGIN CREATE ROLE service_role; EXCEPTION WHEN duplicate_object THEN NULL; END $$;`)
    for (const file of readdirSync(migrations).filter((name) => name.endsWith('.sql')).sort())
      await rows(readFileSync(resolve(migrations, file), 'utf8')
        .replace(/CREATE SCHEMA "nearbook";/, '').replaceAll('"geography(Point, 4326)"', 'geography')
        .replace(/USING gin \("title"\)/g, 'USING gin ("title" gin_trgm_ops)'))
    // schema.ts (and Kakao sign-in) allow a missing email; the first migration predates that.
    await rows(`ALTER TABLE nearbook.users ALTER COLUMN email DROP NOT NULL;
      INSERT INTO nearbook.libraries (id, name, address, region, lat, lng, location)
      VALUES (1, '시험 도서관', '주소', '서울', 37, 127, '(127,37)')`)
  }

  async function seed(kakaoId: string) {
    const session = await sessions.signIn('kakao', kakaoId, `독자${kakaoId}`)
    const other = await sessions.signIn('kakao', kakaoId, undefined, 'second-device')
    const [{ id }] = await db.select({ id: users.id }).from(users).where(eq(users.supabaseUserId, session.user.id))
    await rows(`
      INSERT INTO nearbook.wishlists (user_id, isbn, note) VALUES (${id}, '9788936434120', 'memo');
      INSERT INTO nearbook.library_cards (user_id, library_id) VALUES (${id}, 1);
      INSERT INTO nearbook.notification_logs (user_id, type, isbn, library_id, status) VALUES (${id}, 'wishlist_available', '9788936434120', 1, 'sent');
      INSERT INTO nearbook.push_subscriptions (user_id, endpoint, p256dh, auth) VALUES (${id}, 'https://push.invalid/${kakaoId}', 'k', 'a');
      INSERT INTO nearbook.events (user_id, type, payload, session_id) VALUES (${id}, 'visit', '{"anonymousId":"anon_${kakaoId}"}', 's'), (${id}, 'search_submit', '{}', 's');
      INSERT INTO nearbook.search_logs (user_id, query, result_count) VALUES (${id}, 'q', 1);`)
    // Same request the feedback page sends while signed in.
    await http().post('/feedback').set('Authorization', `Bearer ${session.accessToken}`)
      .send({ category: 'bug', title: '제목', body: '본문입니다', contactEmail: 'reader@example.com' }).expect(201)
    return { id, session, other }
  }

  async function owned(user: { id: number }) {
    const counts: Record<string, number> = {}
    for (const table of OWNED)
      counts[table] = (await rows(`SELECT count(*)::int AS n FROM nearbook.${table} WHERE user_id = ${user.id}`))[0].n
    counts.users = (await rows(`SELECT count(*)::int AS n FROM nearbook.users WHERE id = ${user.id}`))[0].n
    return counts
  }
  const FULL = {
    wishlists: 1, library_cards: 1, notification_preferences: 1, notification_logs: 1, push_subscriptions: 1,
    auth_identities: 1, auth_sessions: 2, events: 2, feedback: 1, search_logs: 1, users: 1,
  }
  const NONE = Object.fromEntries(Object.keys(FULL).map((key) => [key, 0]))
  const total = async (table: string) => (await rows(`SELECT count(*)::int AS n FROM nearbook.${table}`))[0].n

  beforeAll(async () => {
    process.env.AUTH_JWT_SECRET = 'isolated-test-secret-0123456789abcdef'
    const module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
        AuthModule, AccountModule, AnalyticsModule, FeedbackModule, LibraryCardsModule,
      ],
    }).compile()
    app = module.createNestApplication()
    await app.init()
    sessions = app.get(SessionService)
  })
  beforeEach(rebuild)
  afterAll(async () => {
    await app?.close()
    await client().end({ timeout: 1 })
  })

  it('covers every table that references a user', async () => {
    const tables = await rows(`SELECT table_name FROM information_schema.columns WHERE table_schema = 'nearbook' AND column_name = 'user_id'`)
    expect(tables.map((row) => row.table_name).sort()).toEqual([...OWNED].sort())
  })

  it.each(['with', 'without'])('deletes only the caller %s foreign keys in the database', async (mode) => {
    if (mode === 'without')
      await rows(`DO $$ DECLARE r record; BEGIN FOR r IN SELECT conrelid::regclass AS t, conname FROM pg_constraint
        WHERE contype = 'f' AND confrelid = 'nearbook.users'::regclass LOOP
        EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', r.t, r.conname); END LOOP; END $$`)
    const mine = await seed('1')
    const theirs = await seed('2')
    await rows(`INSERT INTO nearbook.events (type, payload) VALUES ('visit', '{"anonymousId":"anon_1"}');
      INSERT INTO nearbook.feedback (category, title, body) VALUES ('bug', 'anonymous', 'b')`)
    expect(await owned(mine)).toEqual(FULL)

    await remove(mine.session.accessToken).expect(204)

    expect(await owned(mine)).toEqual(NONE)
    expect(await owned(theirs)).toEqual(FULL)
    // Nothing is left behind with a nulled user id; only rows that never had an account remain.
    expect(await total('events')).toBe(FULL.events + 1)
    expect(await total('feedback')).toBe(FULL.feedback + 1)
    expect(await total('search_logs')).toBe(1)
    expect(await total('libraries')).toBe(1)
  })

  it('rejects anonymous and forged callers and ignores any supplied user id', async () => {
    const mine = await seed('1')
    const theirs = await seed('2')
    await http().delete('/me').expect(401)
    await remove('not-a-token').expect(401)
    expect(await owned(mine)).toEqual(FULL)
    await http().delete(`/me?userId=${theirs.id}`).set('Authorization', `Bearer ${mine.session.accessToken}`)
      .send({ userId: theirs.id, supabaseUserId: theirs.session.user.id }).expect(204)
    expect(await owned(mine)).toEqual(NONE)
    expect(await owned(theirs)).toEqual(FULL)
  })

  it('ends every device: refresh and still-unexpired access tokens stop working without recreating the user', async () => {
    const mine = await seed('1')
    await remove(mine.session.accessToken).expect(204)
    for (const issued of [mine.session, mine.other]) {
      await http().post('/auth/refresh').send({ refreshToken: issued.refreshToken }).expect(401)
      const auth = `Bearer ${issued.accessToken}`
      await http().get('/auth/me').set('Authorization', auth).expect(401)
      await http().post('/library-cards').set('Authorization', auth).send({ libraryId: 1 }).expect(401)
      await http().post('/analytics/event').set('Authorization', auth).send({ type: 'visit' }).expect(202)
    }
    expect(await total('users')).toBe(0)
    expect((await rows('SELECT user_id FROM nearbook.events')).every((row) => row.user_id === null)).toBe(true)
  })

  it('is idempotent for repeated and simultaneous calls', async () => {
    const mine = await seed('1')
    const statuses = await Promise.all(
      [mine.session, mine.other, mine.session, mine.other].map(async (issued) => (await remove(issued.accessToken)).status)
    )
    expect(statuses).toEqual([204, 204, 204, 204])
    await remove(mine.session.accessToken).expect(204)
    expect(await owned(mine)).toEqual(NONE)
  })

  it('refuses the token of a logged-out device while another device can still delete', async () => {
    const mine = await seed('1')
    await http().post('/auth/logout').send({ refreshToken: mine.other.refreshToken }).expect(204)
    await remove(mine.other.accessToken).expect(401)
    expect(await owned(mine)).toEqual(FULL)
    await remove(mine.session.accessToken).expect(204)
    expect(await owned(mine)).toEqual(NONE)
    await remove(mine.other.accessToken).expect(204)
  })

  it('never recreates a deleted user from a token of the previous Supabase login', async () => {
    const mine = await seed('1')
    const auth = app.get(AuthService)
    jest.spyOn(auth, 'verifyAccessToken').mockResolvedValue({ supabaseUserId: mine.session.user.id, email: 'old@example.com', provider: 'kakao' })
    try {
      await remove('supabase-token').expect(401)
      expect(await owned(mine)).toEqual(FULL)
      await app.get(AccountService).deleteAccount(mine.session.user.id, (await sessions.verify(mine.session.accessToken))!.sid)
      await http().get('/me/library-cards').set('Authorization', 'Bearer supabase-token').expect(401)
      await http().post('/analytics/event').set('Authorization', 'Bearer supabase-token').send({ type: 'visit' }).expect(202)
      expect(await total('users')).toBe(0)
    } finally {
      jest.restoreAllMocks()
    }
  })

  it('rolls everything back when a late step fails, then succeeds on retry', async () => {
    const mine = await seed('1')
    await rows(`CREATE FUNCTION nearbook.fail_delete() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected'; END $$;
      CREATE TRIGGER fail_delete BEFORE DELETE ON nearbook.users FOR EACH ROW EXECUTE FUNCTION nearbook.fail_delete()`)
    const sid = (await sessions.verify(mine.session.accessToken))!.sid
    await expect(app.get(AccountService).deleteAccount(mine.session.user.id, sid)).rejects.toThrow('injected')
    expect(await owned(mine)).toEqual(FULL)
    expect(await sessions.refresh(mine.session.refreshToken!)).not.toBeNull()
    await rows('DROP TRIGGER fail_delete ON nearbook.users')
    await remove(mine.session.accessToken).expect(204)
    expect(await owned(mine)).toEqual(NONE)
  })

  it('restores everything instead of claiming success when the user row is silently kept', async () => {
    const mine = await seed('1')
    await rows(`CREATE FUNCTION nearbook.keep_row() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$;
      CREATE TRIGGER keep_row BEFORE DELETE ON nearbook.users FOR EACH ROW EXECUTE FUNCTION nearbook.keep_row()`)
    await remove(mine.session.accessToken).expect(500)
    expect(await owned(mine)).toEqual(FULL)
  })

  it('gives the same Kakao account a new empty account, which an old request cannot delete', async () => {
    const mine = await seed('1')
    await remove(mine.session.accessToken).expect(204)
    const again = await sessions.signIn('kakao', '1', '다시')
    expect(again.user.id).not.toBe(mine.session.user.id)
    const cards = await http().get('/me/library-cards').set('Authorization', `Bearer ${again.accessToken}`).expect(200)
    expect(cards.body.data).toEqual([])
    await remove(mine.session.accessToken).expect(204)
    expect(await total('users')).toBe(1)
    await http().get('/auth/me').set('Authorization', `Bearer ${again.accessToken}`).expect(200)
  })

  it('survives sign-in, saves and deletion racing each other without orphans or deadlocks', async () => {
    for (let round = 0; round < 15; round++) {
      const kakaoId = `race-${round}`
      const mine = await sessions.signIn('kakao', kakaoId, '독자')
      const auth = `Bearer ${mine.accessToken}`
      const [deleted, signedIn] = await Promise.all([
        remove(mine.accessToken),
        sessions.signIn('kakao', kakaoId, '독자'),
        http().post('/library-cards').set('Authorization', auth).send({ libraryId: 1 }),
        http().post('/feedback').set('Authorization', auth).send({ category: 'bug', title: '제목', body: '본문입니다' }),
      ])
      expect(deleted.status).toBe(204)
      expect(signedIn.user.id).toBeDefined()
      expect(await rows(`SELECT 1 FROM nearbook.users WHERE supabase_user_id = '${mine.user.id}'`)).toHaveLength(0)
    }
    // Every surviving user came from a real sign-in, never from a request that outlived its account.
    expect(await rows('SELECT 1 FROM nearbook.users u WHERE NOT EXISTS (SELECT 1 FROM nearbook.auth_identities i WHERE i.user_id = u.id)')).toHaveLength(0)
  })

  it('finds the user rows of every large table by index', async () => {
    const indexes = await rows(`SELECT indexdef FROM pg_indexes WHERE schemaname = 'nearbook' AND tablename IN ('events', 'feedback')`)
    for (const table of ['events', 'feedback'])
      expect(indexes.some((row) => row.indexdef.includes(`nearbook.${table} USING btree (user_id)`))).toBe(true)
  })
})
