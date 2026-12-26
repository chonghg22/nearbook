import { spawnSync } from 'child_process'
import { randomBytes } from 'crypto'
import { resolve } from 'path'
import { Logger, ValidationPipe, type INestApplication } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { SessionService } from '../session.service'
import { REVIEW_FAILURES_PER_CLIENT, REVIEW_FAILURES_TOTAL, REVIEW_WINDOW_MS, ReviewAttemptLimiter, clientKey } from './review-attempt-limiter'
import { parseReviewCredentials } from './review-credentials'
import { ReviewLoginController } from './review-login.controller'
import { ReviewLoginService } from './review-login.service'
import { addReviewSamples } from './review-samples'

jest.mock('@nearbook/db', () => ({}))
jest.mock('./review-samples', () => ({ addReviewSamples: jest.fn() }))

const script = resolve(__dirname, '../../../../scripts/review-login-hash.cjs')
const makeHash = (password: string) => spawnSync(process.execPath, [script], { input: `${password}\n`, encoding: 'utf8' })

const ID = 'store-reviewer'
const PASSWORD = randomBytes(18).toString('base64url')
const HASH = makeHash(PASSWORD).stdout.trim().replace('REVIEW_LOGIN_PASSWORD_HASH=', '')
const ENV = { AUTH_JWT_SECRET: 's'.repeat(32), REVIEW_LOGIN_ID: ID, REVIEW_LOGIN_PASSWORD_HASH: HASH }

describe('review login', () => {
  let app: INestApplication | undefined
  let logged: string[]
  const sessions = { signIn: jest.fn(), revokeProvider: jest.fn() }

  async function start(env: Record<string, string | undefined>) {
    const module = await Test.createTestingModule({
      controllers: [ReviewLoginController],
      providers: [
        ReviewLoginService,
        { provide: ConfigService, useValue: { get: (key: string) => env[key] } },
        { provide: SessionService, useValue: sessions },
      ],
    }).compile()
    app = module.createNestApplication()
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))
    await app.init()
    return app.getHttpServer()
  }
  const attempt = (server: unknown, body: object, ip = '203.0.113.7') =>
    request(server as never).post('/auth/review/session').set('CF-Connecting-IP', ip).send(body)

  beforeEach(() => {
    logged = []
    for (const level of ['log', 'warn', 'error'] as const)
      jest.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => void logged.push(args.map(String).join(' ')))
    sessions.signIn.mockReset().mockResolvedValue({ accessToken: 't', user: { id: 'review-user' } })
    sessions.revokeProvider.mockReset().mockResolvedValue(undefined)
    jest.mocked(addReviewSamples).mockReset().mockResolvedValue(undefined)
  })
  afterEach(async () => {
    await app?.close()
    app = undefined
    jest.restoreAllMocks()
  })

  it('opens only the fixed review identity, whatever else is sent', async () => {
    const server = await start(ENV)
    await request(server).get('/auth/review').expect(200, { enabled: true })
    expect(sessions.revokeProvider).not.toHaveBeenCalled()
    await attempt(server, { username: ID, password: PASSWORD }).expect(200)
    expect(sessions.signIn).toHaveBeenCalledWith('review', 'app-review', '심사용 계정 (Reviewer)', undefined)
    expect(addReviewSamples).toHaveBeenCalledWith('review-user')
    await attempt(server, { username: ID, password: PASSWORD, userId: '1', provider: 'kakao' }).expect(400)
    expect(sessions.signIn).toHaveBeenCalledTimes(1)
  })

  it('rejects wrong values and never logs what was typed', async () => {
    const server = await start(ENV)
    for (const body of [
      { username: ID, password: `${PASSWORD}x` },
      { username: 'someone', password: PASSWORD },
      { username: ID.toUpperCase(), password: PASSWORD },
      { username: ID, password: HASH },
    ]) await attempt(server, body).expect(401)
    for (const body of [{}, { username: ID }, { username: ID, password: '' }, { username: [ID], password: { a: 1 } }, { username: ID, password: 'x'.repeat(129) }])
      await attempt(server, body).expect(400)
    expect(sessions.signIn).not.toHaveBeenCalled()
    for (const secret of [PASSWORD, HASH, ID, 'someone']) expect(logged.join('\n')).not.toContain(secret)
  })

  it('still signs in when the examples cannot be added', async () => {
    jest.mocked(addReviewSamples).mockRejectedValue(new Error('db'))
    await attempt(await start(ENV), { username: ID, password: PASSWORD }).expect(200)
  })

  it.each<[string, Record<string, string | undefined>]>([
    ['nothing set', { REVIEW_LOGIN_ID: undefined, REVIEW_LOGIN_PASSWORD_HASH: undefined }],
    ['an empty id', { REVIEW_LOGIN_ID: '' }],
    ['an empty hash', { REVIEW_LOGIN_PASSWORD_HASH: '' }],
    ['a plain password', { REVIEW_LOGIN_PASSWORD_HASH: PASSWORD }],
    ['a quoted hash', { REVIEW_LOGIN_PASSWORD_HASH: `"${HASH}"` }],
    ['a cut hash', { REVIEW_LOGIN_PASSWORD_HASH: HASH.slice(0, -1) }],
    ['a weaker cost', { REVIEW_LOGIN_PASSWORD_HASH: HASH.replace('16384', '2') }],
    ['no signing secret', { AUTH_JWT_SECRET: undefined }],
  ])('answers like a missing route with %s', async (_case, change) => {
    const server = await start({ ...ENV, ...change })
    expect(sessions.revokeProvider).toHaveBeenCalledWith('review')
    const missing = (await request(server).get('/auth/nothing-here').expect(404)).body
    expect((await request(server).get('/auth/review').expect(404)).body).toEqual({ ...missing, message: 'Cannot GET /auth/review' })
    await attempt(server, { username: ID, password: PASSWORD }).expect(404)
    await attempt(server, {}).expect(404)
    expect(sessions.signIn).not.toHaveBeenCalled()
    for (const secret of [PASSWORD, HASH]) expect(logged.join('\n')).not.toContain(secret)
  })

  it('starts even when old sessions cannot be ended', async () => {
    sessions.revokeProvider.mockRejectedValue(new Error('db'))
    await request(await start({})).get('/auth/review').expect(404)
  })

  it('stops one visitor after repeated failures, even in parallel, without stopping others', async () => {
    const server = await start(ENV)
    const wrong = { username: ID, password: 'wrong' }
    const statuses = await Promise.all(Array.from({ length: REVIEW_FAILURES_PER_CLIENT + 3 }, async () => (await attempt(server, wrong)).status))
    expect(statuses.filter((status) => status === 401)).toHaveLength(REVIEW_FAILURES_PER_CLIENT)
    expect(statuses.filter((status) => status === 429)).toHaveLength(3)
    await attempt(server, { username: ID, password: PASSWORD }).expect(429)
    await attempt(server, { username: ID, password: PASSWORD }, '203.0.113.8').expect(200)
  })

  it('never counts successful sign-ins', async () => {
    const server = await start(ENV)
    for (let i = 0; i < REVIEW_FAILURES_PER_CLIENT + 2; i++) await attempt(server, { username: ID, password: PASSWORD }).expect(200)
  })
})

describe('review attempt limiter', () => {
  it('caps everyone together and starts over after the window', () => {
    const limiter = new ReviewAttemptLimiter()
    for (let i = 0; i < REVIEW_FAILURES_TOTAL; i++) expect(limiter.take(`10.0.${i >> 8}.${i & 255}`, 1)).not.toBeNull()
    expect(limiter.take('192.0.2.1', 2)).toBeNull()
    expect(limiter.take(null, 2)).toBeNull()
    expect(limiter.take('192.0.2.1', 1 + REVIEW_WINDOW_MS)).not.toBeNull()
  })

  it('ignores an attempt given back after its window ended', () => {
    const limiter = new ReviewAttemptLimiter()
    const giveBack = limiter.take('192.0.2.1', 1)!
    const later = 1 + REVIEW_WINDOW_MS
    for (let i = 0; i < REVIEW_FAILURES_PER_CLIENT; i++) limiter.take('192.0.2.1', later)
    giveBack()
    expect(limiter.take('192.0.2.1', later)).toBeNull()
  })

  it('counts an IPv6 network as one visitor', () => {
    expect(clientKey('2001:db8:1:2:aaaa::1')).toBe(clientKey('2001:0DB8:1:ffff:1:2:3:4'))
    expect(clientKey('2001:db8:2::1')).not.toBe(clientKey('2001:db8:1::1'))
    expect(clientKey('2001:db8::1')).toBe('2001:db8:0')
    expect(clientKey('::ffff:192.0.2.1')).toBe('192.0.2.1')
  })
})

describe('review-login-hash script', () => {
  it('prints a value the API accepts and never the password', () => {
    const made = makeHash(PASSWORD)
    expect(made.status).toBe(0)
    expect(made.stdout + made.stderr).not.toContain(PASSWORD)
    expect(parseReviewCredentials(ID, made.stdout.trim().split('=')[1])).not.toBeNull()
    expect(made.stdout).not.toBe(makeHash(PASSWORD).stdout)
  })

  it.each(['short', '한글비밀번호한글비밀번호한글비밀번호', 'has a space in the middle'])('refuses %s', (password) => {
    const made = makeHash(password)
    expect(made.status).toBe(1)
    expect(made.stdout).toBe('')
  })
})
