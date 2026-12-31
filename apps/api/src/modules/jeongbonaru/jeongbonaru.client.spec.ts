jest.mock('@nearbook/db', () => ({}))
jest.mock('axios', () => {
  const get = jest.fn()
  return {
    __esModule: true,
    default: { create: jest.fn(() => ({ get })) },
    isAxiosError: (error: any) => error?.isAxiosError === true,
    __get: get,
  }
})
import { Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import axios from 'axios'
import { JeongbonaruClient } from './jeongbonaru.client'
import { QuotaAccountingUnavailableError, QuotaBlockedError } from '../quota/quota.errors'
import { holdingFailure } from '../libraries/holding-observation'

describe('provider dispatch: one durable reservation per actual attempt', () => {
  const get = jest.requireMock('axios').__get as jest.Mock
  let client: JeongbonaruClient
  const quota = {
    acquire: jest.fn(),
    complete: jest.fn(),
    getStatus: jest.fn(),
    getLocalStatus: jest.fn(),
  }
  const lease = { key: 'fixture-key', token: 'fixture-token', seconds: 40 }
  const shared = {
    get: jest.fn((_endpoint: string, _params: unknown, dispatch: (claim: typeof lease) => Promise<unknown>) =>
      dispatch(lease)),
  }
  beforeEach(() => {
    jest.clearAllMocks()
    quota.acquire.mockReset().mockResolvedValue(123)
    quota.complete.mockReset().mockResolvedValue(undefined)
    get.mockReset().mockResolvedValue({ data: { response: { result: 'ok' } } })
    client = new JeongbonaruClient(
      new ConfigService({
        JEONGBONARU_API_KEY: 'test-key-never-log',
        JEONGBONARU_TIMEOUT_MS: '30000',
      }),
      quota as never,
      shared as never
    )
    client.onModuleInit()
  })
  it('reserves before dispatch and completes the same ID once on success', async () => {
    expect(await client.get('/bookExist', { isbn13: '9788954682152' })).toEqual({
      response: { result: 'ok' },
    })
    expect(quota.acquire).toHaveBeenCalledWith('jeongbonaru', 'HIGH', '/bookExist', 'refresh')
    expect(quota.acquire.mock.invocationCallOrder[0]).toBeLessThan(get.mock.invocationCallOrder[0])
    expect(quota.complete).toHaveBeenCalledTimes(1)
    expect(quota.complete).toHaveBeenCalledWith(123, 200, expect.any(Number))
  })
  it.each(['QUOTA_BLOCKED_ALL', 'QUOTA_BLOCKED_LOW'] as const)(
    'does not dispatch, complete or retry when %s',
    async (reason) => {
      quota.acquire.mockRejectedValue(new QuotaBlockedError(reason))
      await expect(client.get('/bookExist')).rejects.toThrow('API_LIMIT_EXCEEDED')
      expect(get).not.toHaveBeenCalled()
      expect(quota.complete).not.toHaveBeenCalled()
      expect(quota.acquire).toHaveBeenCalledTimes(1)
      expect(holdingFailure(new QuotaBlockedError(reason))).toMatchObject({
        status: 'unknown',
        reason: 'quota',
      })
    }
  )
  it('fails closed if the accounting DB cannot reserve; never silently uses a process-local count', async () => {
    quota.acquire.mockRejectedValue(new QuotaAccountingUnavailableError())
    await expect(client.get('/bookExist')).rejects.toThrow('QUOTA_ACCOUNTING_UNAVAILABLE')
    expect(get).not.toHaveBeenCalled()
  })
  it('coalesces concurrent identical requests with differently ordered params into one reservation', async () => {
    let finish!: (value: unknown) => void
    get.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    const first = client.get('/bookExist', { isbn13: '123', libCode: 111314 })
    const second = client.get('/bookExist', { libCode: 111314, isbn13: '123' })
    await Promise.resolve()
    expect(quota.acquire).toHaveBeenCalledTimes(1)
    expect(get).toHaveBeenCalledTimes(1)
    finish({ data: { response: {} } })
    expect(await first).toEqual(await second)
    expect(quota.complete).toHaveBeenCalledTimes(1)
    get.mockResolvedValue({ data: { response: {} } })
    await client.get('/bookExist', { isbn13: '123', libCode: 111314 })
    expect(quota.acquire).toHaveBeenCalledTimes(2)
  })
  it('does not merge different queries, priorities or timeouts', async () => {
    await Promise.all([
      client.get('/bookExist', { isbn13: 'a' }),
      client.get('/bookExist', { isbn13: 'b' }),
      client.get('/bookExist', { isbn13: 'a' }, { priority: 'LOW' }),
      client.get('/bookExist', { isbn13: 'a' }, { timeoutMs: 5000 }),
    ])
    expect(quota.acquire).toHaveBeenCalledTimes(4)
    expect(quota.acquire).toHaveBeenCalledWith('jeongbonaru', 'LOW', '/bookExist', 'refresh')
  })
  it('keeps loan patterns for seven KST days and coalesces identical library detail requests', async () => {
    get.mockResolvedValue({ data: { response: { results: [] } } })
    const params = { libCode: 123, type: 'D' }
    const first = client.getLibraryDetail('/usageTrend', params)
    const second = client.getLibraryDetail('/usageTrend', { type: 'D', libCode: 123 })
    expect(second).toBe(first)
    await Promise.all([first, second])
    expect(shared.get).toHaveBeenCalledWith('/usageTrend', params, expect.any(Function),
      { kstDays: 7, noDataRetryDays: 7 })
    expect(quota.acquire).toHaveBeenCalledTimes(1)
    expect(quota.acquire).toHaveBeenCalledWith('jeongbonaru', 'LOW', '/usageTrend', 'refresh', lease)
    expect(get).toHaveBeenCalledTimes(1)
  })
  it.each([
    {
      error: { isAxiosError: true, response: { status: 429 }, message: 'test-key-never-log' },
      status: 429,
    },
    {
      error: { isAxiosError: true, code: 'ECONNABORTED', message: 'test-key-never-log' },
      status: 500,
    },
    {
      error: { isAxiosError: true, response: { status: 503 }, message: 'test-key-never-log' },
      status: 503,
    },
  ])('records one failed attempt and no automatic retry for $status', async ({ error, status }) => {
    const log = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {})
    try {
      get.mockRejectedValue(error)
      await expect(client.get('/bookExist')).rejects.toBe(error)
      expect(get).toHaveBeenCalledTimes(1)
      expect(quota.complete).toHaveBeenCalledTimes(1)
      expect(quota.complete).toHaveBeenCalledWith(123, status, expect.any(Number))
      expect(JSON.stringify(log.mock.calls)).not.toContain('test-key-never-log')
    } finally {
      log.mockRestore()
    }
  })
  it('does not double count application errors or reveal provider error text', async () => {
    get.mockResolvedValue({
      data: { response: { error: 'secret-provider-url?authKey=test-key-never-log' } },
    })
    await expect(client.get('/bookExist')).rejects.toThrow('JEONGBONARU_APP_ERROR')
    expect(quota.complete).toHaveBeenCalledTimes(1)
    expect(quota.complete).toHaveBeenCalledWith(123, 422, expect.any(Number))
  })
  it.each([
    ['/usageTrend', { results: [null] }],
    ['/usageTrend', { results: [{}] }],
    ['/usageAnalysisList', { book: null, loanHistory: 'invalid' }],
    ['/usageAnalysisList', { book: null, keywords: [null] }],
    ['/loanItemSrch', { docs: [{}] }],
    ['/loanItemSrchByLib', {}],
  ])('rejects malformed shared-cache data from %s before successful caching', async (endpoint, response) => {
    get.mockResolvedValue({ data: { response } })
    await expect(client.get(endpoint as string)).rejects.toThrow('INVALID_PROVIDER_RESPONSE')
    expect(quota.complete).toHaveBeenCalledWith(123, 500, expect.any(Number))
  })
  it('accepts a library ranking only when the provider names a library and repeats the requested code', async () => {
    const params = { libCode: 141029, pageNo: 1, pageSize: 50 }
    const docs = [{ doc: { bookname: 'fixture', isbn13: '9788936434120' } }]
    const request = { libCode: '141029' }
    get.mockResolvedValue({ data: { response: { request, libNm: '이름이 바뀐 도서관', docs } } })
    await expect(client.getLibraryDetail('/loanItemSrchByLib', params)).resolves.toMatchObject({ response: { docs } })
    expect(shared.get).toHaveBeenCalledWith('/loanItemSrchByLib', params, expect.any(Function),
      { kstDays: 7, noDataRetryDays: 7, leaseSeconds: 55, failureBackoffDays: 7, malformedRetryDays: 7 })
    expect(get).toHaveBeenCalledWith('/loanItemSrchByLib', expect.objectContaining({
      params: { ...params, authKey: 'test-key-never-log', format: 'json' },
    }))
    for (const answer of [{ request }, { request, libNm: ' ' }, { libNm: 'x' }, { libNm: 'x', request: null }, { libNm: 'x', request: {} },
      { libNm: 'x', request: { libCode: '124003' } }]) {
      get.mockResolvedValueOnce({ data: { response: { ...answer, docs } } })
      get.mockResolvedValueOnce({ data: { response: { request, libNm: 'x', docs } } })
      await expect(client.getLibraryDetail('/loanItemSrchByLib', params)).rejects.toThrow('INVALID_PROVIDER_RESPONSE')
      await client.getLibraryDetail('/loanItemSrchByLib', params)
    }
  })
  it('gives only the slow ranking 45 seconds, inside its longer lease, and stores it under the given key', async () => {
    const params = { libCode: 1, startDt: '2026-09-28' }
    const cacheParams = { libCode: 1, months: 3 }
    get.mockResolvedValue({ data: { response: { request: { libCode: 1 }, libNm: 'x', docs: [], results: [] } } })
    await client.getLibraryDetail('/loanItemSrchByLib', params, cacheParams)
    expect(shared.get).toHaveBeenLastCalledWith('/loanItemSrchByLib', cacheParams, expect.any(Function), expect.objectContaining({ leaseSeconds: 55 }))
    expect(get).toHaveBeenLastCalledWith('/loanItemSrchByLib', expect.objectContaining({ timeout: 45000,
      params: expect.objectContaining({ startDt: '2026-09-28' }) }))
    await client.getLibraryDetail('/usageTrend', { libCode: 1 })
    expect(get).toHaveBeenLastCalledWith('/usageTrend', expect.objectContaining({ timeout: 30000 }))
    await client.get('/loanItemSrchByLib', { libCode: 1 }, { timeoutMs: 120000 })
    expect(get).toHaveBeenLastCalledWith('/loanItemSrchByLib', expect.objectContaining({ timeout: 30000 }))
  })
  it('stops spending quota on the slow ranking after three failures in a row, and resumes carefully', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000)
    const ranking = (libCode: number) => client.getLibraryDetail('/loanItemSrchByLib', { libCode })
    const ok = (libCode: number) => ({ data: { response: { request: { libCode }, libNm: 'x', docs: [] } } })
    const timeout = Object.assign(new Error('timeout'), { isAxiosError: true, code: 'ECONNABORTED' })
    const noData = { data: { response: { error: 'fixture' } } }
    const fail = async (libCode: number) => { get.mockRejectedValueOnce(timeout); await expect(ranking(libCode)).rejects.toThrow('timeout') }
    try {
      await fail(1); await fail(2)
      get.mockResolvedValueOnce(ok(3)); await ranking(3) // a success starts the count again
      await fail(4)
      get.mockResolvedValueOnce(noData); await expect(ranking(5)).rejects.toThrow('JEONGBONARU_APP_ERROR')
      await fail(6); await fail(7)
      const spent = quota.acquire.mock.calls.length
      await expect(ranking(8)).rejects.toThrow('PROVIDER_PAUSED')
      expect(quota.acquire).toHaveBeenCalledTimes(spent)
      get.mockResolvedValueOnce({ data: { response: { results: [] } } })
      await client.getLibraryDetail('/usageTrend', { libCode: 8 }) // other endpoints go on

      now.mockReturnValue(1_000_000 + 30 * 60 * 1000)
      await fail(9) // still down: one call, then the next pause
      await expect(ranking(10)).rejects.toThrow('PROVIDER_PAUSED')
      now.mockReturnValue(1_000_000 + 60 * 60 * 1000)
      get.mockResolvedValueOnce(ok(11)); await ranking(11)
      await fail(12); await fail(13)
      get.mockResolvedValueOnce(ok(14)); await expect(ranking(14)).resolves.toBeDefined()
    } finally {
      now.mockRestore()
    }
  })
  describe('tells a malformed library ranking from a server failure', () => {
    const ranking = (libCode = 1) => client.getLibraryDetail('/loanItemSrchByLib', { libCode })
    const answer = (response: unknown) => ({ data: { response } })
    const good = { request: { libCode: '1' }, libNm: 'secret-name', docs: [{ doc: { bookname: 'secret-title' } }] }
    let log: jest.SpyInstance
    beforeEach(() => { log = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {}) })
    afterEach(() => log.mockRestore())

    it.each([
      ['libNm', { ...good, libNm: undefined }],
      ['libNm', { ...good, libNm: ' ' }],
      ['docs', { ...good, docs: undefined }],
      ['docs', { ...good, docs: 'secret-title' }],
      ['docs.doc.bookname', { ...good, docs: [{ doc: { bookname: ' ' } }, null] }],
      ['request.libCode', { ...good, request: undefined }],
      ['request.libCode(mismatch)', { ...good, request: { libCode: 'secret-code' } }],
      ['libNm,request.libCode,docs', {}],
    ])('records 490 and names only the unusable fields: %s', async (fields, response) => {
      get.mockResolvedValue(answer(response))
      await expect(ranking()).rejects.toThrow('INVALID_PROVIDER_RESPONSE')
      expect(quota.complete).toHaveBeenCalledWith(123, 490, expect.any(Number))
      expect(log.mock.calls).toEqual([[`provider request failed: /loanItemSrchByLib status=490 fields=${fields}`]])
    })

    it.each([
      ['timeout', { isAxiosError: true, code: 'ECONNABORTED' }, 500],
      ['500', { isAxiosError: true, response: { status: 500 } }, 500],
      ['503', { isAxiosError: true, response: { status: 503 } }, 503],
      ['429', { isAxiosError: true, response: { status: 429 } }, 429],
      ['a page instead of JSON', undefined, 500],
    ])('still pauses after three times %s, malformed answers in between or not', async (_name, error, status) => {
      for (const libCode of [1, 2, 3]) {
        if (error) get.mockRejectedValueOnce(error)
        else get.mockResolvedValueOnce({ data: '<html>maintenance</html>' })
        await expect(ranking(libCode)).rejects.toBeDefined()
        expect(quota.complete).toHaveBeenLastCalledWith(123, status, expect.any(Number))
        if (libCode === 3) break
        get.mockResolvedValueOnce(answer({}))
        await expect(ranking(libCode)).rejects.toThrow('INVALID_PROVIDER_RESPONSE')
      }
      expect(JSON.stringify(log.mock.calls)).toContain('endpoint paused')
      await expect(ranking(4)).rejects.toThrow('PROVIDER_PAUSED')
    })

    it('never pauses for malformed answers alone, and records a good one as 200', async () => {
      get.mockResolvedValue(answer({ ...good, libNm: undefined }))
      for (let i = 0; i < 5; i++) await expect(ranking()).rejects.toThrow('INVALID_PROVIDER_RESPONSE')
      get.mockResolvedValue(answer(good))
      await expect(ranking()).resolves.toEqual({ response: good })
      expect(quota.complete).toHaveBeenLastCalledWith(123, 200, expect.any(Number))
      expect(JSON.stringify(log.mock.calls)).not.toContain('paused')
    })

    it('keeps 500 for a malformed answer of any other endpoint', async () => {
      get.mockResolvedValue(answer({}))
      await expect(client.getLibraryDetail('/usageTrend', { libCode: 1 })).rejects.toThrow('INVALID_PROVIDER_RESPONSE')
      expect(quota.complete).toHaveBeenLastCalledWith(123, 500, expect.any(Number))
      expect(log).toHaveBeenCalledWith('provider request failed: /usageTrend status=500')
    })
  })
  it('never treats a structured provider error with an empty docs array as genuine absence', async () => {
    get.mockResolvedValue({ data: { response: { docs: [], error: { message: 'provider unavailable' } } } })
    await expect(client.get('/srchBooks')).rejects.toThrow('JEONGBONARU_APP_ERROR')
    expect(quota.complete).toHaveBeenCalledWith(123, 422, expect.any(Number))
  })
  it('retries only on a later explicit request after a failed single-flight is removed', async () => {
    get.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ data: { response: {} } })
    await expect(client.get('/bookExist')).rejects.toThrow('offline')
    await client.get('/bookExist')
    expect(get).toHaveBeenCalledTimes(2)
    expect(quota.acquire).toHaveBeenCalledTimes(2)
  })
  it('does not permit proxy callers to replace the configured authKey/format or raise the timeout', async () => {
    await client.get(
      '/bookExist',
      { authKey: 'attacker-key', format: 'xml', libCode: 1 },
      { timeoutMs: 99999 }
    )
    expect(get).toHaveBeenCalledWith('/bookExist', {
      params: { libCode: 1, authKey: 'test-key-never-log', format: 'json' },
      timeout: 30000,
    })
  })
  it('rejects unsafe endpoint/configuration before reserving anything', async () => {
    await expect(client.get('https://evil.example')).rejects.toThrow('INVALID_PROVIDER_ENDPOINT')
    expect(quota.acquire).not.toHaveBeenCalled()
    expect(() =>
      new JeongbonaruClient(
        new ConfigService({ JEONGBONARU_TIMEOUT_MS: 'NaN' }),
        quota as never,
        shared as never
      ).onModuleInit()
    ).toThrow('Invalid provider numeric configuration')
    expect(axios.create).toHaveBeenCalled()
  })
  it('does not spend quota when the API key is missing', async () => {
    const missing = new JeongbonaruClient(new ConfigService(), quota as never, shared as never)
    missing.onModuleInit()
    await expect(missing.get('/bookExist')).rejects.toThrow('PROVIDER_NOT_CONFIGURED')
    expect(quota.acquire).not.toHaveBeenCalled()
  })
  it('can read shared success data without a configured provider key', async () => {
    const payload = { response: { results: [] }, cacheInfo: { stale: true } }
    const missing = new JeongbonaruClient(new ConfigService(), quota as never,
      { get: jest.fn().mockResolvedValue(payload) } as never)
    missing.onModuleInit()
    await expect(missing.get('/usageTrend')).resolves.toEqual(payload)
    expect(quota.acquire).not.toHaveBeenCalled()
    expect(get).not.toHaveBeenCalled()
  })
  it('keeps a library ranking with odd rows but rejects one without a single title', async () => {
    const answer = (docs: unknown[]) => {
      get.mockResolvedValue({ data: { response: { request: { libCode: '141029' }, libNm: '이천시립도서관', docs } } })
      return client.get('/loanItemSrchByLib', { libCode: 141029 })
    }
    await expect(answer([{ doc: { bookname: 1984, isbn13: 9788936434120 } }, { doc: null }, null, {}])).resolves.toBeDefined()
    await expect(answer([])).resolves.toBeDefined()
    await expect(answer([{ doc: { bookname: ' ' } }, null, {}])).rejects.toThrow('INVALID_PROVIDER_RESPONSE')
  })
  it('caps shared-cache transport below its cross-process lease even with a longer configured timeout', async () => {
    const longer = new JeongbonaruClient(new ConfigService({
      JEONGBONARU_API_KEY: 'test-key-never-log', JEONGBONARU_TIMEOUT_MS: '120000',
    }), quota as never, shared as never)
    longer.onModuleInit()
    get.mockResolvedValue({ data: { response: { results: [] } } })
    await longer.get('/usageTrend', {}, { timeoutMs: 120000 })
    expect(get).toHaveBeenCalledWith('/usageTrend', expect.objectContaining({ timeout: 30000 }))
  })
  it('exposes status outages honestly as 503 instead of zero usage', async () => {
    quota.getStatus.mockRejectedValue(new Error('db-secret'))
    await expect(client.getStatus()).rejects.toMatchObject({
      status: 503,
      message: 'Provider usage status is temporarily unavailable',
    })
  })
  it('does not stall a successful response on delayed outcome persistence after durable reservation', async () => {
    quota.complete.mockImplementation(() => new Promise(() => {}))
    await expect(client.get('/bookExist')).resolves.toMatchObject({ response: { result: 'ok' } })
    expect(quota.acquire).toHaveBeenCalledTimes(1)
    expect(quota.complete).toHaveBeenCalledTimes(1)
  })
})
