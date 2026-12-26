import { spawn } from 'child_process'
import { randomBytes } from 'crypto'
import { Logger, ValidationPipe, type INestApplication } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { hashScript, makeReviewHash } from '../../../../test/review-login-hash'
import { SessionService } from '../session.service'
import { REVIEW_FAILURES_PER_CLIENT, REVIEW_FAILURES_TOTAL, REVIEW_WINDOW_MS, ReviewAttemptLimiter, clientKey } from './review-attempt-limiter'
import { matchesReviewCredentials, parseReviewCredentials } from './review-credentials'
import { REVIEW_HASH_WAITING, ReviewHashQueue } from './review-hash-queue'
import { ReviewLoginController } from './review-login.controller'
import { ReviewLoginService } from './review-login.service'
import { addReviewSamples } from './review-samples'

jest.mock('@nearbook/db', () => ({}))
jest.mock('./review-samples', () => ({ addReviewSamples: jest.fn() }))

// Password checks run one at a time and are slow on purpose; a busy machine passes Jest's default 5 seconds.
jest.setTimeout(30_000)

const ID = 'store-reviewer'
const PASSWORD = randomBytes(18).toString('base64url')
const HASH = makeReviewHash(PASSWORD)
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
    // One server on a port of our own: supertest would otherwise open a random port per request, and on macOS
    // that can be one another program already answers on 127.0.0.1.
    await app.listen(0, '127.0.0.1')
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
    expect(sessions.revokeProvider).toHaveBeenCalledWith('review', 3000)
    const missing = (await request(server).get('/auth/nothing-here').expect(404)).body
    expect((await request(server).get('/auth/review').expect(404)).body).toEqual({ ...missing, message: 'Cannot GET /auth/review' })
    await attempt(server, { username: ID, password: PASSWORD }).expect(404)
    await attempt(server, {}).expect(404)
    expect(sessions.signIn).not.toHaveBeenCalled()
    for (const secret of [PASSWORD, HASH]) expect(logged.join('\n')).not.toContain(secret)
  })

  it.each<[string, () => Promise<void>]>([
    ['fails', () => Promise.reject(new Error('postgres://user:secret@db'))],
    ['never answers', () => new Promise(() => {})],
  ])('starts with a warning when ending old sessions %s', async (_case, revoke) => {
    sessions.revokeProvider.mockImplementation(revoke)
    const began = Date.now()
    await request(await start({})).get('/auth/review').expect(404)
    expect(Date.now() - began).toBeLessThan(4500)
    expect(logged.join('\n')).toContain('review sessions could not be ended')
    expect(logged.join('\n')).not.toContain('secret')
  })

  it('stops one visitor after repeated failures without stopping others', async () => {
    const server = await start(ENV)
    const wrong = { username: ID, password: 'wrong' }
    for (let i = 0; i < REVIEW_FAILURES_PER_CLIENT; i++) await attempt(server, wrong).expect(401)
    await attempt(server, { username: ID, password: PASSWORD }).expect(429)
    await attempt(server, { username: ID, password: PASSWORD }, '203.0.113.8').expect(200)
  })

  it('turns a burst away unchecked, whatever the id, without using up attempts', async () => {
    const server = await start(ENV)
    const burst = async (username: string) => {
      const statuses = await Promise.all(
        Array.from({ length: 30 }, async () => (await attempt(server, { username, password: 'wrong' })).status)
      )
      return statuses.filter((status) => status === 401).length
    }
    // More than one visitor's allowance is refused here; only the checked ones may count.
    const checked = (await burst(ID)) + (await burst('someone'))
    expect(checked).toBeGreaterThanOrEqual(2)
    expect(checked).toBeLessThanOrEqual(REVIEW_FAILURES_PER_CLIENT)
    let left = 0
    while ((await attempt(server, { username: ID, password: 'wrong' })).status === 401) left++
    expect(checked + left).toBe(REVIEW_FAILURES_PER_CLIENT)
    await attempt(server, { username: ID, password: PASSWORD }, '203.0.113.8').expect(200)
  })

  it('never counts successful sign-ins', async () => {
    const server = await start(ENV)
    for (let i = 0; i < REVIEW_FAILURES_PER_CLIENT + 2; i++) await attempt(server, { username: ID, password: PASSWORD }).expect(200)
  })
})

describe('review hash queue', () => {
  it('runs one at a time, refuses beyond the waiting room, and recovers after a failure', async () => {
    const queue = new ReviewHashQueue()
    let running = 0
    let most = 0
    const task = async () => {
      most = Math.max(most, ++running)
      await new Promise((resolve) => setTimeout(resolve, 2))
      running--
    }
    const accepted = Array.from({ length: REVIEW_HASH_WAITING + 3 }, () => queue.run(task))
    expect(accepted.filter((result) => result === null)).toHaveLength(2)
    await Promise.all(accepted)
    expect(most).toBe(1)
    await expect(queue.run(() => Promise.reject(new Error('hash')))).rejects.toThrow('hash')
    await expect(queue.run(async () => 'ok')).resolves.toBe('ok')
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
  /** Writes each piece to the script's piped input after a pause, then closes it. */
  async function run(pieces: string[], pauseMs = 0) {
    const child = spawn(process.execPath, [hashScript])
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (data) => (stdout += data))
    child.stderr.on('data', (data) => (stderr += data))
    child.stdin.on('error', () => {}) // The script may already have given up; its exit code tells.
    const closed = new Promise<number | null>((resolve) => child.on('close', resolve))
    for (const piece of [...pieces, null]) {
      if (pauseMs) await new Promise((resolve) => setTimeout(resolve, pauseMs))
      if (piece === null) child.stdin.end()
      else child.stdin.write(piece)
    }
    return { status: await closed, stdout, stderr }
  }

  it.each<[string, string[], number]>([
    ['at once', [`${PASSWORD}\n`], 0],
    ['late', [`${PASSWORD}\n`], 600],
    ['late and in pieces', [PASSWORD.slice(0, 5), PASSWORD.slice(5), '\r\n'], 400],
  ])('reads a password that arrives %s and never prints it', async (_case, pieces, pauseMs) => {
    const made = await run(pieces, pauseMs)
    expect(made).toMatchObject({ status: 0, stderr: '' })
    expect(made.stdout).not.toContain(PASSWORD)
    const credentials = parseReviewCredentials(ID, made.stdout.trim().split('=')[1])
    expect(await matchesReviewCredentials(credentials!, ID, PASSWORD)).toBe(true)
  })

  it('salts every hash', () => {
    expect(makeReviewHash(PASSWORD)).not.toBe(HASH)
  })

  it.each<[string, string[], number]>([
    ['nothing', [], 0],
    ['nothing, closed late', [], 600],
    ['only a line break', ['\n'], 0],
    ['a short value', ['short\n'], 0],
    ['Korean', ['한글비밀번호한글비밀번호한글비밀번호\n'], 0],
    ['spaces', ['has a space in the middle\n'], 0],
  ])('prints no hash and fails for %s', async (_case, pieces, pauseMs) => {
    const made = await run(pieces, pauseMs)
    expect(made.status).toBe(1)
    expect(made.stdout).toBe('')
    expect(made.stderr).not.toBe('')
    for (const piece of pieces) if (String(piece).trim()) expect(made.stderr).not.toContain(String(piece).trim())
  })

  it('makes a failed test hash name its reason', () => {
    expect(() => makeReviewHash('short')).toThrow(/exit 1.*16~128자/)
  })
})
