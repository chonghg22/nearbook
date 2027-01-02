// No application env files. Works in its own nearbook_ios_test database, created next to the isolated localhost
// nearbook_account_test one. Apple, Kakao and APNs are local stand-ins; nothing leaves this machine.
jest.mock('@nearbook/db', () => {
  const url = process.env.NEARBOOK_ACCOUNT_TEST_DATABASE_URL
  if (!url) return { db: {} }
  const target = new URL(url)
  if (!['127.0.0.1', 'localhost'].includes(target.hostname) || target.pathname !== '/nearbook_account_test')
    throw new Error('Use isolated localhost nearbook_account_test only')
  target.pathname = '/nearbook_ios_test'
  target.searchParams.set('client_min_messages', 'warning')
  process.env.DATABASE_URL = target.href
  return jest.requireActual('@nearbook/db')
})
jest.mock('web-push', () => ({ __esModule: true, default: { setVapidDetails: jest.fn(), sendNotification: jest.fn() } }))
import { generateKeyPairSync } from 'crypto'
import { createServer, type Http2Server } from 'http2'
import type { AddressInfo } from 'net'
import { createRequire } from 'module'
import { Logger, ValidationPipe, type INestApplication } from '@nestjs/common'
import { ConfigModule, ConfigService } from '@nestjs/config'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import webpush from 'web-push'
import { db } from '@nearbook/db'
import { apnsSettings, appleSettings, FakeProviders, sha256 } from '../../../test/fake-apple'
import { rebuildSchema } from '../../../test/rebuild-schema'
import { AuthModule } from '../auth/auth.module'
import { AuthService } from '../auth/auth.service'
import { SessionService } from '../auth/session.service'
import { ApnsClient } from '../notifications/apns.client'
import { AppPushService } from '../notifications/app-push.service'
import { IosDeviceController } from '../notifications/ios-device.controller'
import { NotificationsService } from '../notifications/notifications.service'
import { PushService } from '../notifications/push.service'
import { WishlistDigestCron } from '../notifications/wishlist-digest.cron'
import { NotifyModule } from '../notify/notify.module'
import { WebhooksModule } from '../webhooks/webhooks.module'
import { AccountModule } from './account.module'
import { ProviderUnlinkService } from './provider-unlink.service'

const suite = process.env.NEARBOOK_ACCOUNT_TEST_DATABASE_URL ? describe : describe.skip
const TOKEN_A = 'aa'.repeat(32)
const TOKEN_B = 'bb'.repeat(32)

suite('iOS app on isolated PostgreSQL', () => {
  const client = () => (db as unknown as { session: { client: { unsafe(q: string): Promise<any[]>; end(o: object): Promise<void> } } }).session.client
  const rows = (query: string) => client().unsafe(query)
  const count = async (table: string, where = 'true') => (await rows(`SELECT count(*)::int AS n FROM nearbook.${table} WHERE ${where}`))[0].n
  const realFetch = global.fetch
  const originalLimit = process.env.WISHLIST_PUSH_DAILY_LOOKUPS
  let providers: FakeProviders
  let app: INestApplication
  let apnsServer: Http2Server
  let pushes: { token: string; headers: Record<string, unknown>; body: any }[]
  let apnsAnswer: (token: string) => { status: number; body?: object } | null
  let logs: string[]

  async function start(settings: Record<string, string>) {
    class LocalApns extends ApnsClient {
      protected host() { return `http://127.0.0.1:${(apnsServer.address() as AddressInfo).port}` }
    }
    const module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, ignoreEnvVars: true, load: [() => settings] }),
        AuthModule, AccountModule, NotifyModule, WebhooksModule,
      ],
      controllers: [IosDeviceController],
      providers: [NotificationsService, AppPushService, PushService, { provide: ApnsClient, useClass: LocalApns }],
    }).compile()
    const started = module.createNestApplication()
    started.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))
    await started.listen(0, '127.0.0.1')
    return started
  }
  const on = () => ({ AUTH_JWT_SECRET: 'isolated-test-secret-0123456789abcdef', KAKAO_ADMIN_KEY: 'test-admin-key', ...appleSettings(), ...apnsSettings() })
  const http = (target = app) => request(target.getHttpServer())
  const bearer = (session: { accessToken: string }) => ['Authorization', `Bearer ${session.accessToken}`] as const
  const appleSession = async (sub: string, extra: object = {}) =>
    (await http().post('/auth/apple/session').send({ ...(await providers.signIn(sub)), ...extra }).expect(200)).body
  const notice = async (type: string, sub: string, at = Date.now() / 1000, wrap: (event: object) => unknown = JSON.stringify) =>
    http().post('/webhooks/apple').send({ payload: await providers.token({ events: wrap({ type, sub, event_time: at }) }) })

  beforeAll(async () => {
    const admin = createRequire(require.resolve('@nearbook/db'))('postgres')(process.env.NEARBOOK_ACCOUNT_TEST_DATABASE_URL)
    await admin.unsafe('DROP DATABASE IF EXISTS nearbook_ios_test')
    await admin.unsafe('CREATE DATABASE nearbook_ios_test')
    await admin.end()
    apnsServer = createServer()
    apnsServer.on('stream', (stream, headers) => {
      let body = ''
      stream.on('data', (chunk) => { body += chunk })
      stream.on('error', () => {})
      stream.on('end', () => {
        const token = String(headers[':path']).split('/').pop()!
        pushes.push({ token, headers, body: JSON.parse(body) })
        const answer = apnsAnswer(token)
        if (!answer) return stream.close()
        stream.respond({ ':status': answer.status })
        stream.end(answer.body ? JSON.stringify(answer.body) : undefined)
      })
    })
    await new Promise<void>((resolve) => apnsServer.listen(0, '127.0.0.1', resolve))
    providers = new FakeProviders()
    global.fetch = providers.fetch as typeof fetch
    app = await start(on())
  })
  beforeEach(async () => {
    await rebuildSchema(rows)
    providers.calls.length = 0
    providers.answers = {}
    pushes = []
    apnsAnswer = () => ({ status: 200 })
    logs = []
    for (const level of ['log', 'warn', 'error'] as const)
      jest.spyOn(Logger.prototype, level).mockImplementation((message: unknown) => { logs.push(String(message)) })
  })
  afterEach(() => jest.restoreAllMocks())
  afterAll(async () => {
    global.fetch = realFetch
    if (originalLimit === undefined) delete process.env.WISHLIST_PUSH_DAILY_LOOKUPS
    await app?.close()
    await new Promise((resolve) => apnsServer.close(resolve))
    await client().end({ timeout: 1 })
  })

  describe('Apple sign-in', () => {
    it('opens a session like Kakao does, keeps the name from the first time and stores only an encrypted token', async () => {
      const first = await appleSession('apple-1', { fullName: ' 홍길동 ' })
      expect(first.user).toMatchObject({ nickname: '홍길동', provider: 'apple' })
      await http().get('/auth/me').set(...bearer(first)).expect(200)
      await http().post('/auth/refresh').send({ refreshToken: first.refreshToken }).expect(200)
      const again = await appleSession('apple-1')
      expect(again.user).toEqual(first.user)
      expect(await count('users')).toBe(1)
      const [{ token_encrypted: sealed }] = await rows('SELECT token_encrypted FROM nearbook.apple_refresh_tokens')
      expect(sealed).not.toContain('refresh')
      const exchange = providers.called('/auth/token')[0].body
      expect(exchange.get('client_id')).toBe('com.near-book.app')
      const [header, claims] = exchange.get('client_secret')!.split('.').slice(0, 2).map((part) => JSON.parse(Buffer.from(part, 'base64url').toString()))
      expect(header).toMatchObject({ alg: 'ES256', kid: 'KEY0000001' })
      expect(claims).toMatchObject({ iss: 'TEAM000001', sub: 'com.near-book.app', aud: 'https://appleid.apple.com' })
    })

    it('refuses a token that is forged, for someone else, expired, stale or made for another nonce', async () => {
      const now = Math.floor(Date.now() / 1000)
      const stranger = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string
      const none = `${Buffer.from('{"alg":"none","kid":"apple-1"}').toString('base64url')}.${Buffer.from('{"sub":"x"}').toString('base64url')}.`
      const bad = {
        signature: await providers.signIn('a', {}, { key: stranger }),
        'unknown key': await providers.signIn('a', {}, { kid: 'other' }),
        issuer: await providers.signIn('a', {}, { issuer: 'https://evil.example' }),
        audience: await providers.signIn('a', {}, { audience: 'com.other.app' }),
        expired: await providers.signIn('a', { iat: now - 500, exp: now - 60 }),
        stale: await providers.signIn('a', { iat: now - 3000 }),
        nonce: await providers.signIn('a', { nonce: sha256('another') }),
        'no nonce': await providers.signIn('a', { nonce: undefined }),
        unsigned: { ...(await providers.signIn('a')), identityToken: none },
      }
      for (const [name, body] of Object.entries(bad)) {
        const { status } = await http().post('/auth/apple/session').send(body)
        expect([name, status]).toEqual([name, 401])
      }
      expect(providers.called('/auth/token')).toHaveLength(0)
      expect(await count('users')).toBe(0)
      expect(await count('auth_used_nonces')).toBe(0)
    })

    it('accepts one token once, even when it arrives twice at the same moment', async () => {
      const body = await providers.signIn('apple-1')
      const answers = await Promise.all([1, 2, 3].map(() => http().post('/auth/apple/session').send(body)))
      expect(answers.map((answer) => answer.status).sort()).toEqual([200, 401, 401])
      // A fresh code does not make a used token usable again.
      providers.codes.set('fresh', 'apple-1')
      await http().post('/auth/apple/session').send({ ...body, authorizationCode: 'fresh' }).expect(401)
      expect(await count('auth_sessions')).toBe(1)
    })

    it('refuses a used code and the code of another Apple account, and says 503 when Apple is down', async () => {
      const mine = await providers.signIn('apple-1')
      providers.codes.clear()
      await http().post('/auth/apple/session').send(mine).expect(401)
      const mixed = await providers.signIn('apple-1')
      providers.codes.set(mixed.authorizationCode, 'apple-2')
      await http().post('/auth/apple/session').send(mixed).expect(401)
      providers.answers.token = () => Response.json({ error: 'invalid_client' }, { status: 400 })
      await http().post('/auth/apple/session').send(await providers.signIn('apple-1')).expect(503)
      providers.answers.token = async () => { throw new TypeError('network') }
      await http().post('/auth/apple/session').send(await providers.signIn('apple-1')).expect(503)
      expect(await count('users')).toBe(0)
      expect(logs.join()).not.toMatch(/apple-1|eyJ/)
    })

    it('never joins the Kakao account of a person with the same email', async () => {
      const kakao = await app.get(SessionService).signIn('kakao', '1', '독자')
      await rows(`UPDATE nearbook.users SET email = 'same@example.com'`)
      const body = await providers.signIn('apple-1', { email: 'same@example.com', email_verified: true })
      const apple = (await http().post('/auth/apple/session').send(body).expect(200)).body
      expect(apple.user.id).not.toBe(kakao.user.id)
      expect(await count('users')).toBe(2)
      expect(await count('users', `email = 'same@example.com'`)).toBe(1)
    })

    it('does not exist without settings, and everything else works as before', async () => {
      const off = await start({ AUTH_JWT_SECRET: 'isolated-test-secret-0123456789abcdef' })
      try {
        // As on the day of the release when the migration has not been applied yet.
        await rows('DROP TABLE nearbook.apple_refresh_tokens, nearbook.auth_used_nonces, nearbook.provider_unlink_jobs, nearbook.ios_devices, nearbook.wishlist_push_checks')
        await http(off).get('/auth/apple').expect(404)
        await http(off).post('/auth/apple/session').send({}).expect(404)
        await http(off).post('/webhooks/apple').send({ payload: 'x' }).expect(404)
        const session = await off.get(SessionService).signIn('kakao', '1', '독자')
        const second = await off.get(SessionService).signIn('kakao', '1', '독자')
        for (const method of ['get', 'put', 'delete'] as const)
          await http(off)[method]('/me/ios-device').set(...bearer(session)).expect(404)
        await http(off).post('/auth/logout').send({ refreshToken: second.refreshToken }).expect(204)
        await http(off).delete('/me').set(...bearer(session)).expect(204)
        await off.get(ProviderUnlinkService).retry()
        expect(await count('users')).toBe(0)
        expect(providers.calls).toEqual([])
        expect(logs.filter((line) => /error|fail/i.test(line))).toEqual([])
      } finally {
        await off.close()
      }
    })
  })

  describe('account deletion', () => {
    const remove = (session: { accessToken: string }) => http().delete('/me').set(...bearer(session))

    it('revokes the Apple token and leaves nothing behind', async () => {
      const mine = await appleSession('apple-1')
      const other = await appleSession('apple-2')
      await http().put('/me/ios-device').set(...bearer(mine)).send({ token: TOKEN_A, environment: 'production' }).expect(204)
      await remove(mine).expect(204)
      const [call, ...more] = providers.called('/auth/revoke')
      expect(more).toEqual([])
      expect(call.body.get('token')).toBe('refresh-apple-1')
      expect(call.body.get('token_type_hint')).toBe('refresh_token')
      expect([await count('provider_unlink_jobs'), await count('ios_devices'), await count('apple_refresh_tokens'), await count('users')]).toEqual([0, 0, 1, 1])
      await http().get('/auth/me').set(...bearer(other)).expect(200)
    })

    it('unlinks Kakao with the admin key, and counts an account that is not connected as done', async () => {
      const mine = await app.get(SessionService).signIn('kakao', '12345', '독자')
      await remove(mine).expect(204)
      const [call] = providers.called('/v1/user/unlink')
      expect(call.authorization).toBe('KakaoAK test-admin-key')
      expect(Object.fromEntries(call.body)).toEqual({ target_id_type: 'user_id', target_id: '12345' })
      providers.answers.unlink = () => Response.json({ code: -101, msg: 'NotRegisteredUserException' }, { status: 400 })
      await remove(await app.get(SessionService).signIn('kakao', '777', '독자')).expect(204)
      expect(await count('provider_unlink_jobs')).toBe(0)
    })

    it('deletes our data even when the provider fails, then finishes later and logs no identifier', async () => {
      providers.answers.unlink = () => Response.json({ code: -9798 }, { status: 503 })
      providers.answers.revoke = async () => { throw new TypeError('network') }
      await remove(await app.get(SessionService).signIn('kakao', '12345', '독자')).expect(204)
      await remove(await appleSession('apple-1')).expect(204)
      expect(await count('users')).toBe(0)
      expect(await count('provider_unlink_jobs')).toBe(2)

      const unlink = app.get(ProviderUnlinkService)
      providers.calls.length = 0
      await unlink.retry()
      expect(providers.calls).toEqual([]) // Not due yet.
      providers.answers = {}
      await rows(`UPDATE nearbook.provider_unlink_jobs SET next_attempt_at = now() - interval '1 minute'`)
      await unlink.retry()
      expect(providers.called('/v1/user/unlink')).toHaveLength(1)
      expect(providers.called('/auth/revoke')[0].body.get('token')).toBe('refresh-apple-1')
      expect(await count('provider_unlink_jobs')).toBe(0)
      expect(logs.join()).not.toMatch(/12345|apple-1/)
    })

    it('leaves a person who signed up again alone, and gives up after seven days', async () => {
      providers.answers.unlink = () => new Response(null, { status: 500 })
      await remove(await app.get(SessionService).signIn('kakao', '1', '독자')).expect(204)
      await remove(await app.get(SessionService).signIn('kakao', '2', '독자')).expect(204)
      await app.get(SessionService).signIn('kakao', '1', '다시')
      providers.calls.length = 0
      await rows(`UPDATE nearbook.provider_unlink_jobs SET next_attempt_at = now() - interval '1 minute', created_at = now() - interval '8 days'`)
      await app.get(ProviderUnlinkService).retry()
      expect(providers.called('/v1/user/unlink').map((call) => call.body.get('target_id'))).toEqual(['2'])
      expect(await count('provider_unlink_jobs')).toBe(0)
    })
  })

  describe('Apple notices', () => {
    it.each(['consent-revoked', 'account-deleted', 'account-delete'])('%s deletes that account only', async (type) => {
      const mine = await appleSession('apple-1')
      const other = await appleSession('apple-2')
      const kakao = await app.get(SessionService).signIn('kakao', 'apple-1', '독자')
      expect((await notice(type, 'apple-1')).status).toBe(200)
      await http().get('/auth/me').set(...bearer(mine)).expect(401)
      for (const session of [other, kakao]) await http().get('/auth/me').set(...bearer(session)).expect(200)
      expect((await notice(type, 'apple-1')).status).toBe(200)
      expect(providers.called('/auth/revoke')).toEqual([])
    })

    it('ignores an event from before the account was opened, in seconds or milliseconds', async () => {
      const mine = await appleSession('apple-1')
      const before = Date.now() / 1000 - 3600
      expect((await notice('consent-revoked', 'apple-1', before)).status).toBe(200)
      expect((await notice('consent-revoked', 'apple-1', before * 1000)).status).toBe(200)
      await http().get('/auth/me').set(...bearer(mine)).expect(200)
      // The same account goes for a current event, also when `events` is an object.
      expect((await notice('consent-revoked', 'apple-1', Date.now(), (event) => event)).status).toBe(200)
      await http().get('/auth/me').set(...bearer(mine)).expect(401)
    })

    it('changes nothing for email notices and refuses anything Apple did not sign for this app', async () => {
      const mine = await appleSession('apple-1')
      expect((await notice('email-disabled', 'apple-1')).status).toBe(200)
      const events = JSON.stringify({ type: 'consent-revoked', sub: 'apple-1', event_time: Date.now() / 1000 })
      await http().post('/webhooks/apple').send({ payload: await providers.token({ events }, { audience: 'com.other.app' }) }).expect(400)
      await http().post('/webhooks/apple').send({ payload: await providers.token({}) }).expect(400)
      await http().post('/webhooks/apple').send({ payload: 'x' }).expect(400)
      await http().post('/webhooks/apple').send({}).expect(400)
      await http().post('/webhooks/apple').send({ payload: { a: 1 } }).expect(400)
      await http().get('/auth/me').set(...bearer(mine)).expect(200)
    })

    it('keeps an account that signed in with Apple again at or after the event, but not one that only stayed signed in', async () => {
      const at = Math.floor(Date.now() / 1000) - 600
      const openedEarlier = () => rows(`UPDATE nearbook.auth_sessions SET created_at = now() - interval '1 hour';
        UPDATE nearbook.auth_identities SET created_at = now() - interval '1 hour'`)
      await appleSession('apple-1')
      const idle = await appleSession('apple-2')
      await openedEarlier()
      const again = await appleSession('apple-1')
      await http().post('/auth/refresh').send({ refreshToken: idle.refreshToken }).expect(200)
      for (const sub of ['apple-1', 'apple-2']) expect((await notice('consent-revoked', sub, at)).status).toBe(200)
      await http().get('/auth/me').set(...bearer(again)).expect(200)
      await http().get('/auth/me').set(...bearer(idle)).expect(401)

      // Signing out afterwards does not undo that sign-in.
      await http().post('/auth/logout').send({ refreshToken: again.refreshToken }).expect(204)
      await notice('consent-revoked', 'apple-1', at)
      expect(await count('users')).toBe(1)
      // The same second counts as later; one second more does not.
      await rows(`UPDATE nearbook.auth_sessions SET created_at = to_timestamp(${at})::timestamp`)
      await notice('consent-revoked', 'apple-1', at)
      expect(await count('users')).toBe(1)
      await notice('consent-revoked', 'apple-1', at + 1)
      expect(await count('users')).toBe(0)
    })

    it('keeps the account when the notice does not say when it happened', async () => {
      await appleSession('apple-1')
      const events = JSON.stringify({ type: 'consent-revoked', sub: 'apple-1' })
      await http().post('/webhooks/apple').send({ payload: await providers.token({ events }) }).expect(200)
      expect(await count('users')).toBe(1)
      expect(logs.join()).toContain('no event time')
      expect(logs.join()).not.toContain('apple-1')
    })

    it('reads a notice that has other fields too, and asks for it again when the signing key is still unknown', async () => {
      await appleSession('apple-1')
      const event = { events: JSON.stringify({ type: 'consent-revoked', sub: 'apple-1', event_time: Date.now() / 1000 }) }
      await http().post('/webhooks/apple').send({ payload: await providers.token(event, { kid: 'brand-new' }) }).expect(503)
      expect(await count('users')).toBe(1)
      await http().post('/webhooks/apple').send({ payload: await providers.token(event), version: 2 }).expect(200)
      expect(await count('users')).toBe(0)
    })
  })

  describe('phones', () => {
    const put = (session: { accessToken: string }, token = TOKEN_A, environment = 'production') =>
      http().put('/me/ios-device').set(...bearer(session)).send({ token, environment })
    const device = async (session: { accessToken: string }) => (await http().get('/me/ios-device').set(...bearer(session)).expect(200)).body
    const signIn = (id: string) => app.get(SessionService).signIn('kakao', id, `독자${id}`)

    it('registers, replaces a changed token and unregisters only this session', async () => {
      const mine = await signIn('1')
      const pad = await signIn('1')
      await put(mine).expect(204)
      await put(mine, TOKEN_B, 'sandbox').expect(204)
      await put(pad).expect(204)
      expect(await rows('SELECT token, environment FROM nearbook.ios_devices ORDER BY token')).toEqual([
        { token: TOKEN_A, environment: 'production' }, { token: TOKEN_B, environment: 'sandbox' }])
      await http().delete('/me/ios-device').set(...bearer(mine)).expect(204)
      await http().delete('/me/ios-device').set(...bearer(mine)).expect(204)
      expect([(await device(mine)).registered, (await device(pad)).registered]).toEqual([false, true])
    })

    it('needs a live session and a real token', async () => {
      const mine = await signIn('1')
      await http().put('/me/ios-device').send({ token: TOKEN_A, environment: 'production' }).expect(401)
      for (const bad of ['', 'AA'.repeat(32), '../../x', 'a'.repeat(63), 'aa'.repeat(300)]) await put(mine, bad).expect(400)
      await put(mine, TOKEN_A, 'other').expect(400)
      await http().post('/auth/logout').send({ refreshToken: mine.refreshToken }).expect(204)
      await put(mine).expect(401)
      expect(await count('ios_devices')).toBe(0)
    })

    it('moves a phone to the account that signed in last, and logout removes it', async () => {
      const first = await signIn('1')
      const second = await signIn('2')
      await put(first).expect(204)
      await put(second).expect(204)
      expect([(await device(first)).registered, (await device(second)).registered]).toEqual([false, true])
      await http().post('/auth/logout').send({ refreshToken: second.refreshToken }).expect(204)
      expect(await count('ios_devices')).toBe(0)
    })

    it('tells how far the wishlist is checked', async () => {
      const mine = await signIn('1')
      expect((await device(mine)).coverage).toBe('no-library')
      await rows(`INSERT INTO nearbook.library_cards (user_id, library_id) SELECT id, 1 FROM nearbook.users`)
      expect((await device(mine)).coverage).toBe('shared')
      await rows(`UPDATE nearbook.users SET email = 'reader@example.com'`)
      expect((await device(mine)).coverage).toBe('full')
      await rows('UPDATE nearbook.notification_preferences SET email_on_available = false')
      expect((await device(mine)).coverage).toBe('shared')
    })
  })

  describe('wishlist alerts', () => {
    const mail = { send: jest.fn() }
    const webPush = { sendToUser: jest.fn(), isConfigured: () => false }
    const discord = { sendDiscord: jest.fn() }
    const lookup = jest.fn()
    let unavailable: Set<string>

    /** `limit` is WISHLIST_PUSH_DAILY_LOOKUPS. Library 1 is everyone's default library. */
    function digest(limit = 0, apns = app.get(ApnsClient), web: PushService = webPush as never) {
      const push = new AppPushService(apns, app.get(AuthService), app.get(NotificationsService), web,
        { get: () => String(limit) } as never)
      return new WishlistDigestCron({ getBookOwnershipAsCron: lookup } as never, app.get(NotificationsService),
        mail as never, discord as never, web, push).run()
    }
    async function reader(id: string, isbns: string[], options: { email?: string; token?: string } = {}) {
      const session = await app.get(SessionService).signIn('kakao', id, `독자${id}`)
      const [{ id: userId }] = await rows(`SELECT id FROM nearbook.users WHERE supabase_user_id = '${session.user.id}'`)
      if (options.email) await rows(`UPDATE nearbook.users SET email = '${options.email}' WHERE id = ${userId}`)
      await rows(`INSERT INTO nearbook.library_cards (user_id, library_id) VALUES (${userId}, 1)`)
      for (const [i, isbn] of isbns.entries())
        await rows(`INSERT INTO nearbook.wishlists (user_id, isbn, added_at) VALUES (${userId}, '${isbn}', now() - interval '10 days' + interval '${i} minutes')`)
      const token = options.token ?? id.padStart(2, '0').repeat(32)
      await http().put('/me/ios-device').set(...bearer(session)).send({ token, environment: 'production' }).expect(204)
      return { session, userId, token }
    }
    /** A day passes for the counter and the order of the checks. */
    const nextDay = () => rows(`UPDATE nearbook.wishlist_push_checks SET checked_at = checked_at - interval '1 day', looked_up_at = looked_up_at - interval '1 day'`)
    const asked = () => lookup.mock.calls.map(([isbn]) => isbn)

    beforeEach(() => {
      jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'performance', 'hrtime'] as never })
      jest.setSystemTime(Date.now())
      unavailable = new Set()
      mail.send.mockReset().mockResolvedValue({ ok: true, messageId: 'm' })
      webPush.sendToUser.mockReset().mockResolvedValue({ sent: 0 })
      discord.sendDiscord.mockReset().mockResolvedValue({ sent: true })
      lookup.mockReset().mockImplementation(async (isbn: string) => ({ availability: { status: unavailable.has(isbn) ? 'unavailable' : 'available' } }))
    })
    afterEach(() => jest.useRealTimers())

    it('sends a quiet alert next to the mail, once per window, with the same lookups as before', async () => {
      const { token } = await reader('1', ['a', 'b'], { email: 'one@example.com' })
      await rows(`INSERT INTO nearbook.book_cache (isbn, title, expires_at) VALUES ('a', '소년이 온다', now() + interval '1 day')`)
      await digest()
      expect(asked().sort()).toEqual(['a', 'b'])
      expect(mail.send).toHaveBeenCalledTimes(1)
      expect(pushes).toHaveLength(1)
      const [{ headers, body, token: target }] = pushes
      expect(target).toBe(token)
      expect(headers).toMatchObject({ 'apns-topic': 'com.near-book.app', 'apns-push-type': 'alert', 'apns-priority': '5' })
      expect(String(headers.authorization)).toMatch(/^bearer eyJ/)
      expect(String(headers['apns-collapse-id']).length).toBeLessThanOrEqual(64)
      expect(body).toEqual({
        aps: { alert: { title: '찜한 책을 빌릴 수 있어요', body: expect.stringMatching(/ 외 1권 · 시험 도서관$/) }, 'interruption-level': 'passive', 'thread-id': 'wishlist' },
        path: '/me/wishlist?source=push',
      })
      await digest()
      expect(pushes).toHaveLength(1)
    })

    it('does not repeat the alert when only the mail failed and is tried again', async () => {
      await reader('1', ['a'], { email: 'one@example.com' })
      mail.send.mockResolvedValueOnce({ ok: false })
      await digest()
      await digest()
      expect(mail.send).toHaveBeenCalledTimes(2)
      expect(pushes).toHaveLength(1)
    })

    it('without extra lookups, tells app-only readers just about books looked up for others', async () => {
      await reader('1', ['a'], { email: 'one@example.com', token: '11'.repeat(32) })
      const app2 = await reader('2', ['a', 'z'])
      expect(await digest(0)).toMatchObject({ push: { waitingBooks: 2, sharedBooks: 1, extraLookups: 0, sentUsers: 1 } })
      expect(asked()).toEqual(['a'])
      expect(pushes.map((push) => push.token)).toEqual(['11'.repeat(32), app2.token])
      expect(pushes[1].body.aps.alert.body).not.toContain('외')
      await digest(0)
      expect(pushes).toHaveLength(2)
    })

    it('looks up a book once for all readers, and what did not fit comes first the next day', async () => {
      await reader('1', ['a', 'b', 'c'])
      await reader('2', ['a', 'c'])
      unavailable = new Set(['a', 'b', 'c', 'new'])
      await digest(2)
      expect(asked()).toEqual(['a', 'c']) // Wished on the same day, so the books two readers wait for go first.
      await rows(`INSERT INTO nearbook.wishlists (user_id, isbn) SELECT id, 'new' FROM nearbook.users`)
      lookup.mockClear()
      await nextDay()
      await digest(2)
      expect(asked()[0]).toBe('b')
      expect(asked()).toHaveLength(2)
      lookup.mockClear()
      await nextDay()
      await digest(300)
      expect(asked()).toHaveLength(4)
      expect(await count('wishlist_push_checks')).toBe(4)
    })

    it('stays inside the daily budget: a refused lookup keeps its place', async () => {
      await reader('1', ['a', 'b'])
      const { QuotaAccountingUnavailableError } = jest.requireActual('../quota/quota.errors')
      lookup.mockRejectedValue(new QuotaAccountingUnavailableError())
      await digest(10)
      expect(asked()).toEqual(['a'])
      expect(await count('wishlist_push_checks')).toBe(0)
      expect(pushes).toEqual([])
    })

    it('removes tokens Apple rejects but keeps a phone that registered again', async () => {
      const gone = await reader('1', ['a'])
      const back = await reader('2', ['a'])
      const wrong = await reader('3', ['a'])
      const fine = await reader('4', ['a'])
      apnsAnswer = (token) => token === gone.token ? { status: 410, body: { reason: 'Unregistered', timestamp: Date.now() + 1000 } }
        : token === back.token ? { status: 410, body: { reason: 'Unregistered', timestamp: Date.now() - 86_400_000 } }
        : token === wrong.token ? { status: 400, body: { reason: 'BadDeviceToken' } } : { status: 200 }
      expect(await digest(5)).toMatchObject({ push: { sentUsers: 1 } })
      expect((await rows('SELECT token FROM nearbook.ios_devices ORDER BY token')).map((row) => row.token)).toEqual([back.token, fine.token])
      // Nobody else was told, so those readers can still hear about it later.
      expect(await count('notification_logs', `status = 'sent'`)).toBe(1)
    })

    it('a key for production only: a sandbox phone is refused, keeps its registration and stops nobody else', async () => {
      const dev = await reader('1', ['a'])
      const store = await reader('2', ['a'])
      const mixed = await reader('3', ['a'])
      const tester = await app.get(SessionService).signIn('kakao', '3', '독자3')
      await http().put('/me/ios-device').set(...bearer(tester)).send({ token: TOKEN_B, environment: 'sandbox' }).expect(204)
      await rows(`UPDATE nearbook.ios_devices SET environment = 'sandbox' WHERE token = '${dev.token}'`)
      const sandbox = [dev.token, TOKEN_B]
      apnsAnswer = (token) => sandbox.includes(token) ? { status: 403, body: { reason: 'BadEnvironmentKeyIdInToken' } } : { status: 200 }
      expect(await digest(5)).toMatchObject({ push: { sentUsers: 2 } })
      expect(pushes.map(({ token }) => token).sort()).toEqual([...sandbox, store.token, mixed.token].sort())
      expect(await count('ios_devices')).toBe(4)
      expect(logs.join()).toContain('reason=BadEnvironmentKeyIdInToken')
      // Only the reader nobody reached is tried again.
      await nextDay()
      await digest(5)
      expect(pushes.slice(4).map(({ token }) => token)).toEqual([dev.token])
    })

    it('tries again the next day after a clear failure, but not when the answer was lost', async () => {
      await reader('1', ['a'])
      apnsAnswer = () => ({ status: 503, body: { reason: 'ServiceUnavailable' } })
      await digest(5)
      await nextDay()
      apnsAnswer = () => null
      await digest(5)
      expect(pushes).toHaveLength(2)
      await nextDay()
      apnsAnswer = () => ({ status: 200 })
      await digest(5)
      expect(pushes).toHaveLength(2)
      expect(logs.join()).not.toMatch(/01010101/)
    })

    describe('another account on the same phone', () => {
      it('gets no alert of the last account once the login ends that session; the last account stays signed in elsewhere', async () => {
        const first = await reader('1', ['a'])
        const pad = await app.get(SessionService).signIn('kakao', '1', '독자1')
        await http().put('/me/ios-device').set(...bearer(pad)).send({ token: TOKEN_B, environment: 'production' }).expect(204)
        const second = await app.get(SessionService).signIn('kakao', '2', '독자2')
        // What every web login route does with the cookie the browser still had.
        await http().post('/auth/logout').send({ refreshToken: first.session.refreshToken }).expect(204)
        await http().delete('/me/ios-device').set(...bearer(second)).expect(204)
        await digest()
        await digest(5)
        expect(pushes.map(({ token }) => token)).toEqual([TOKEN_B])
        await http().post('/auth/refresh').send({ refreshToken: pad.refreshToken }).expect(200)
      })

      it('gets no alert of the last account when its logout never arrived', async () => {
        const first = await reader('1', ['a'])
        const second = await app.get(SessionService).signIn('kakao', '2', '독자2')
        const release = (token: string) => http().post('/me/ios-device/release').set(...bearer(second)).send({ token })
        await http().post('/me/ios-device/release').send({ token: first.token }).expect(401)
        await release('not-a-token').expect(400)
        await release(TOKEN_B).expect(204)
        expect(await count('ios_devices')).toBe(1)
        await release(first.token).expect(204)
        await digest(5)
        expect(pushes).toEqual([])
        // Only the phone was let go. Its own registration is never touched by this.
        await http().post('/auth/refresh').send({ refreshToken: first.session.refreshToken }).expect(200)
        await http().put('/me/ios-device').set(...bearer(second)).send({ token: first.token, environment: 'production' }).expect(204)
        await release(first.token).expect(204)
        expect(await count('ios_devices')).toBe(1)
      })
    })

    describe('web push', () => {
      const send = webpush.sendNotification as jest.Mock
      const configured = new PushService(new ConfigService({ NEXT_PUBLIC_VAPID_PUBLIC_KEY: 'public', VAPID_PRIVATE_KEY: 'private' }))
      const noApns = { enabled: false, close: () => undefined } as never
      const webDigest = (limit = 0) => digest(limit, noApns, configured)
      const both = (limit = 0) => digest(limit, app.get(ApnsClient), configured)
      const browsers = () => send.mock.calls.map(([subscription]) => subscription.endpoint)
      const told = () => send.mock.calls.map(([, body]) => JSON.parse(body))
      const gone = (statusCode: number) => Object.assign(new Error('refused'), { statusCode })

      /** A reader with web push; `phone` also registers the app. */
      async function webReader(id: string, isbns: string[], options: { email?: string; phone?: boolean; browsers?: number } = {}) {
        const made = await reader(id, isbns, options)
        if (!options.phone) await rows(`DELETE FROM nearbook.ios_devices WHERE token = '${made.token}'`)
        for (let i = 1; i <= (options.browsers ?? 1); i += 1)
          await rows(`INSERT INTO nearbook.push_subscriptions (user_id, endpoint, p256dh, auth) VALUES (${made.userId}, 'https://push.invalid/${id}-${i}', 'k', 'a')`)
        return made
      }
      const prefer = (userId: number, set: string) => rows(`UPDATE nearbook.notification_preferences SET ${set} WHERE user_id = ${userId}`)
      beforeEach(() => send.mockReset().mockResolvedValue({ statusCode: 201 }))

      it('tells a reader without an address in the browser, once per window, without mail and without the app', async () => {
        await webReader('1', ['a', 'b'])
        expect(await webDigest(50)).toMatchObject({ daily: { users: 0 }, push: { waitingBooks: 2, extraLookups: 2, sentUsers: 1 } })
        expect(mail.send).not.toHaveBeenCalled()
        expect(browsers()).toEqual(['https://push.invalid/1-1'])
        expect(told()[0]).toMatchObject({ title: '위시한 책 2권이 대출 가능해졌어요', url: expect.stringMatching(/\/me\/wishlist\?source=push$/) })
        expect(await count('notification_logs', `type = 'wishlist_push' AND status = 'sent'`)).toBe(2)
        await nextDay()
        await webDigest(50)
        expect(send).toHaveBeenCalledTimes(1)
        await rows(`UPDATE nearbook.notification_logs SET sent_at = now() - interval '8 days'`)
        await nextDay()
        await webDigest(50)
        expect(send).toHaveBeenCalledTimes(2)
      })

      it('changes nothing for readers with an address: same lookups, one mail and one web push, also with alerts off', async () => {
        await webReader('1', ['a', 'b'], { email: 'one@example.com' })
        const off = await webReader('2', ['c'], { email: 'two@example.com' })
        const bounced = await webReader('3', ['d'], { email: 'three@example.com' })
        await prefer(off.userId, 'email_on_available = false')
        await prefer(bounced.userId, `email_status = 'bounced'`)
        expect(await webDigest(50)).toMatchObject({ daily: { sentUsers: 1 }, push: { waitingBooks: 0, extraLookups: 0 } })
        expect(asked().sort()).toEqual(['a', 'b'])
        expect(mail.send).toHaveBeenCalledTimes(1)
        expect(browsers()).toEqual(['https://push.invalid/1-1'])
        expect(await count('notification_logs', `type = 'wishlist_push'`)).toBe(0)
        await nextDay()
        await webDigest(50)
        expect([mail.send.mock.calls.length, send.mock.calls.length]).toEqual([1, 1])
      })

      it('sends one alert to the phone and the browser of a reader with both, and never repeats it on either', async () => {
        await webReader('1', ['a'], { phone: true })
        await both(50)
        expect([pushes.length, send.mock.calls.length, asked().length]).toEqual([1, 1, 1])
        expect(await count('notification_logs')).toBe(1)
        await nextDay()
        await both(50)
        expect([pushes.length, send.mock.calls.length]).toEqual([1, 1])
      })

      it('counts one delivered channel as told, so the other is not a reason to repeat', async () => {
        await webReader('1', ['a'], { phone: true })
        send.mockRejectedValue(gone(500))
        await both(50)
        await nextDay()
        send.mockResolvedValue({ statusCode: 201 })
        await both(50)
        expect([pushes.length, send.mock.calls.length]).toEqual([1, 1])
      })

      it('shares one daily number between app and web, asks once per book, and a second run that day gets only the rest', async () => {
        await reader('1', ['a', 'b', 'c'])
        await webReader('2', ['a', 'd', 'e'])
        unavailable = new Set(['a', 'b', 'c', 'd', 'e'])
        expect(await both(3)).toMatchObject({ push: { waitingBooks: 5, extraLookups: 3 } })
        expect(asked()[0]).toBe('a') // two readers, one lookup
        expect(new Set(asked()).size).toBe(3)
        expect(await both(3)).toMatchObject({ push: { extraLookups: 0 } })
        expect(await both(4)).toMatchObject({ push: { extraLookups: 1 } })
        expect(asked()).toHaveLength(4)
        await nextDay()
        const before = new Set(asked())
        lookup.mockClear()
        await both(3)
        expect(before.has(asked()[0])).toBe(false)
        expect(asked()).toHaveLength(3)
      })

      it('does not count answers of the mail run, and by default looks nothing up', async () => {
        await reader('1', ['a'], { email: 'one@example.com' })
        await webReader('2', ['a', 'z'])
        expect(await webDigest()).toMatchObject({ push: { waitingBooks: 2, sharedBooks: 1, extraLookups: 0, sentUsers: 1 } })
        expect(asked()).toEqual(['a'])
        expect(await count('wishlist_push_checks', 'looked_up_at IS NOT NULL')).toBe(0)
        expect(browsers()).toEqual(['https://push.invalid/2-1'])
      })

      it('stays inside 300 books a run together with the mail run', async () => {
        await reader('1', Array.from({ length: 298 }, (_, i) => `m${i}`), { email: 'one@example.com' })
        await webReader('2', ['x', 'y', 'z'])
        expect(await webDigest(300)).toMatchObject({ push: { extraLookups: 2 } })
        expect(asked()).toHaveLength(300)
      })

      it('weekly readers hear only on Monday and at most every two weeks; alerts off means nothing', async () => {
        const weekly = await webReader('1', ['a'])
        const off = await webReader('2', ['b'])
        await prefer(weekly.userId, `digest_frequency = 'weekly'`)
        await prefer(off.userId, 'email_on_available = false')
        const at = (day: string) => jest.setSystemTime(new Date(`${day}T19:00:00Z`)) // 04:00 KST the next day
        at('2027-01-02')
        expect(await webDigest(50)).toMatchObject({ push: { waitingBooks: 0 } })
        at('2027-01-03')
        await webDigest(50)
        expect(browsers()).toEqual(['https://push.invalid/1-1'])
        expect(asked()).toEqual(['a'])
        await nextDay()
        await rows(`UPDATE nearbook.notification_logs SET sent_at = now() - interval '8 days'`)
        await webDigest(50)
        expect(send).toHaveBeenCalledTimes(1)
        await rows(`UPDATE nearbook.notification_logs SET sent_at = now() - interval '15 days'`)
        await nextDay()
        await webDigest(50)
        expect(send).toHaveBeenCalledTimes(2)
      })

      it('removes subscriptions the browser ended, keeps the others, and looks nothing up once none is left', async () => {
        await webReader('1', ['a'], { browsers: 2 })
        await webReader('2', ['b'])
        send.mockImplementation(async ({ endpoint }) => {
          if (endpoint.endsWith('1-1')) throw gone(410)
          if (endpoint.endsWith('2-1')) throw gone(404)
          return { statusCode: 201 }
        })
        expect(await webDigest(50)).toMatchObject({ push: { sentUsers: 1 } })
        expect((await rows('SELECT endpoint FROM nearbook.push_subscriptions')).map((row) => row.endpoint)).toEqual(['https://push.invalid/1-2'])
        expect(await count('notification_logs', `status = 'sent'`)).toBe(1)
        await nextDay()
        lookup.mockClear()
        await webDigest(50)
        expect(asked()).toEqual([])
      })

      it('tries again the next day after a clear failure, but not when the answer was lost', async () => {
        await webReader('1', ['a'])
        send.mockRejectedValueOnce(gone(503)).mockRejectedValueOnce(new Error('Socket timeout'))
        for (let i = 0; i < 3; i += 1) {
          await webDigest(50)
          await nextDay()
        }
        expect(send).toHaveBeenCalledTimes(2)
        expect(await count('push_subscriptions')).toBe(1)
      })

      it('checks a book first the next day when nobody could be told, once in a row, and never tells twice', async () => {
        await webReader('1', ['a', 'b', 'c', 'd'])
        send.mockRejectedValueOnce(gone(503))
        await webDigest(1)
        expect(asked()).toEqual(['a'])
        await webDigest(1) // the same day: still one lookup
        await nextDay()
        await webDigest(1)
        expect(asked()).toEqual(['a', 'a'])
        expect(send).toHaveBeenCalledTimes(2)
        await nextDay()
        send.mockRejectedValue(gone(503))
        await webDigest(1)
        await nextDay()
        await webDigest(1)
        await nextDay()
        await webDigest(1)
        expect(asked()).toEqual(['a', 'a', 'b', 'b', 'c']) // refused twice: b waits for its turn again
        expect(await count('notification_logs', `status = 'sent'`)).toBe(1)
      })

      it('checks a book first the next day when the run stopped before its alert', async () => {
        await webReader('1', ['a', 'b', 'c'])
        unavailable = new Set(['b'])
        const stop = jest.spyOn(AppPushService.prototype, 'forgetOldChecks').mockRejectedValueOnce(new Error('stopped'))
        await webDigest(1)
        expect(send).not.toHaveBeenCalled()
        stop.mockRestore()
        for (let i = 0; i < 2; i += 1) {
          await nextDay()
          await webDigest(1)
        }
        expect(asked()).toEqual(['a', 'a', 'b'])
        expect(send).toHaveBeenCalledTimes(1)
      })

      it('says there is no library exactly when the morning run leaves the reader out', async () => {
        const made = await webReader('1', ['a'])
        const hasLibrary = async () => (await app.get(NotificationsService).getPref(made.session.user.id)).data.hasLibrary
        expect(await hasLibrary()).toBe(true)
        await rows('DELETE FROM nearbook.library_cards')
        expect([await hasLibrary(), (await webDigest(50)) as unknown]).toEqual([false, expect.objectContaining({ push: expect.objectContaining({ waitingBooks: 0 }) })])
        await rows(`UPDATE nearbook.users SET region = '서울'`)
        expect([await hasLibrary(), (await webDigest(50)) as unknown]).toEqual([true, expect.objectContaining({ push: expect.objectContaining({ waitingBooks: 1 }) })])
      })

      it('respects what changed while books were being checked', async () => {
        const off = await webReader('1', ['a'])
        const left = await webReader('2', ['b'])
        await webReader('3', ['c'])
        lookup.mockImplementation(async (isbn: string) => {
          if (isbn === 'c') {
            await prefer(off.userId, 'email_on_available = false')
            await rows(`DELETE FROM nearbook.users WHERE id = ${left.userId}`)
          }
          return { availability: { status: 'available' } }
        })
        expect(await webDigest(50)).toMatchObject({ push: { sentUsers: 1 } })
        expect(browsers()).toEqual(['https://push.invalid/3-1'])
      })

      it('keeps mail and its web push as they are while the new tables are missing', async () => {
        await webReader('1', ['a'], { email: 'one@example.com' })
        await webReader('2', ['a'])
        await rows('DROP TABLE nearbook.ios_devices, nearbook.wishlist_push_checks')
        expect(await webDigest(50)).toMatchObject({ ok: true, daily: { sentUsers: 1 } })
        expect(browsers()).toEqual(['https://push.invalid/1-1'])
      })
    })

    it('sends nothing to ended sessions and forgets their phones', async () => {
      const out = await reader('1', ['a'])
      const old = await reader('2', ['a'])
      // An older API ends the session without knowing about phones.
      await rows(`UPDATE nearbook.auth_sessions SET revoked_at = now() WHERE user_id = ${out.userId};
        UPDATE nearbook.auth_sessions SET expires_at = now() - interval '1 day' WHERE user_id = ${old.userId}`)
      await digest(5)
      expect(pushes).toEqual([])
      expect(asked()).toEqual([])
      expect(await count('ios_devices')).toBe(0)
    })

    it('reads and sends nothing without APNs settings', async () => {
      await reader('1', ['a'])
      const result = await digest(5, { enabled: false } as never)
      expect(result).not.toHaveProperty('push')
      expect(asked()).toEqual([])
      expect(pushes).toEqual([])
    })

    it('keeps mail going when an alert cannot be sent', async () => {
      await reader('1', ['a'], { email: 'one@example.com' })
      await reader('2', ['a'], { email: 'two@example.com' })
      await rows('ALTER TABLE nearbook.ios_devices RENAME TO ios_devices_off')
      expect(await digest()).toMatchObject({ ok: true, daily: { sentUsers: 2 } })
      expect(pushes).toEqual([])
    })
  })

  it('gives the API role of production the new tables, and nobody else', async () => {
    await rows(`DO $$ BEGIN CREATE ROLE ios_api_role; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
      DO $$ BEGIN CREATE ROLE ios_reader_role; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
      GRANT SELECT, INSERT, UPDATE, DELETE ON nearbook.auth_sessions TO ios_api_role;
      GRANT SELECT ON nearbook.auth_sessions TO ios_reader_role`)
    const { readFileSync } = jest.requireActual<typeof import('fs')>('fs')
    const { resolve } = jest.requireActual<typeof import('path')>('path')
    const migration = readFileSync(resolve(__dirname, '../../../../..', 'packages/db/src/migrations/0013_ios_app.sql'), 'utf8')
    await rows(migration)
    await rows(migration)
    const [access] = await rows(`SELECT has_table_privilege('ios_api_role', 'nearbook.ios_devices', 'INSERT, DELETE') AS api,
      has_table_privilege('ios_reader_role', 'nearbook.apple_refresh_tokens', 'SELECT') AS reader`)
    expect(access).toEqual({ api: true, reader: false })
    await rows('DROP OWNED BY ios_api_role; DROP OWNED BY ios_reader_role')
  })
})
