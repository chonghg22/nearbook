import { Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { acquisitionBudgets, dedicatedBudgetTotal, quotaPolicy, REFRESH_FAMILY, scopeLimit } from './quota-policy'
import { QuotaBlockedError } from './quota.errors'
import { QuotaService } from './quota.service'
import { JeongbonaruService } from '../jeongbonaru/jeongbonaru.service'
import { SearchController } from '../search/search.controller'
import { SearchService } from '../search/search.service'
import { isBrowserUserAgent } from '../../common/http/crawler'

jest.mock('@nearbook/db', () => ({ db: { insert: jest.fn(() => ({ values: () => Promise.resolve() })) }, searchLogs: {}, sql: jest.fn() }))

// Example split with every dedicated share on: 450 + 50 + 100 + 1200 = 1800 of LOW 1805.
const split = {
  JEONGBONARU_DAILY_LIMIT: 1900, JEONGBONARU_REFRESH_DAILY_LIMIT: 450, JEONGBONARU_BACKFILL_DAILY_LIMIT: 50,
  JEONGBONARU_NEW_ARRIVALS_DAILY_LIMIT: 100, JEONGBONARU_EXPLICIT_DAILY_LIMIT: 50,
  JEONGBONARU_HOLDINGS_DAILY_LIMIT: 100, JEONGBONARU_LIBRARY_DETAIL_DAILY_LIMIT: 1200,
}
const config = (extra: Record<string, unknown> = {}) => new ConfigService({ ...split, ...extra })
const others = {
  refresh: 450, regularRefresh: 300, curation_new: 100, backfill: 50, explicit: 50, ssr: 0,
  holdings: 100, holdingsConfigured: 100, library_detail: 1200, libraryDetailConfigured: 1200,
}

const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const GOOGLEBOT = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'

describe('search budget policy', () => {
  it.each([undefined, 0, '0'])('set to %s: every other share is unchanged and search has none', (value) => {
    const b = acquisitionBudgets(config({ JEONGBONARU_SEARCH_DAILY_LIMIT: value }))
    expect(b).toEqual({ ...others, search: 0, searchConfigured: 0 })
    expect(dedicatedBudgetTotal(b)).toBe(1800)
  })

  it.each([
    [1960, 50, 1862], // the whole share fits
    [1900, 5, 1805], // only 5 calls are left below LOW
    [1894, 0, 1800], // nothing left: the legacy path stays in use
  ])('account %i gives 50 requested searches %i and never touches the other shares', (account, search, low) => {
    const cfg = config({ JEONGBONARU_DAILY_LIMIT: account, JEONGBONARU_SEARCH_DAILY_LIMIT: 50 })
    const b = acquisitionBudgets(cfg)
    expect(quotaPolicy(cfg).lowPriorityLimit).toBe(low)
    expect(b).toEqual({ ...others, search, searchConfigured: 50 })
    expect(dedicatedBudgetTotal(b)).toBeLessThanOrEqual(low)
    expect(scopeLimit('search', b, account)).toBe(search)
    expect(scopeLimit('refresh', b, account)).toBe(300)
  })

  it('is its own envelope and rejects malformed values like every other budget', () => {
    expect(REFRESH_FAMILY).not.toContain('search')
    for (const value of [-1, 1.5, 'abc', 30_001])
      expect(() => acquisitionBudgets(config({ JEONGBONARU_SEARCH_DAILY_LIMIT: value }))).toThrow('QUOTA_ACCOUNTING_UNAVAILABLE')
  })

  it('warns at startup only when the share had to be cut', () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation()
    new QuotaService(config({ JEONGBONARU_DAILY_LIMIT: 1960, JEONGBONARU_SEARCH_DAILY_LIMIT: 50 }))
    expect(warn).not.toHaveBeenCalled()
    new QuotaService(config({ JEONGBONARU_SEARCH_DAILY_LIMIT: 50 }))
    expect(warn.mock.calls).toEqual([['Search budget exceeds remaining LOW headroom; capped at 5']])
    warn.mockRestore()
  })
})

describe('who may spend the search share', () => {
  const get = jest.fn()
  const enabled = { JEONGBONARU_DAILY_LIMIT: 1960, JEONGBONARU_SEARCH_DAILY_LIMIT: 50 }
  const naru = (extra: Record<string, unknown> = enabled) => new JeongbonaruService({ get } as never, {} as never, config(extra))
  beforeEach(() => {
    get.mockReset().mockResolvedValue({ response: { docs: [], numFound: 0 } })
    jest.spyOn(Logger.prototype, 'log').mockImplementation()
    jest.spyOn(Logger.prototype, 'error').mockImplementation()
  })
  afterEach(() => jest.restoreAllMocks())

  it.each([
    ['a visitor with the share on', enabled, true, { priority: 'LOW', scope: 'search', visitor: true }],
    ['a visitor with the share off', {}, true, { priority: 'LOW', visitor: true }],
    ['a visitor when no headroom is left', { ...enabled, JEONGBONARU_DAILY_LIMIT: 1894 }, true, { priority: 'LOW', visitor: true }],
    ['anyone else with the share on', enabled, false, { priority: 'LOW' }],
  ])('%s', async (_name, extra, userRequest, options) => {
    await naru(extra).searchAndCacheBooks('제목', 1, 60, 'all', { userRequest })
    expect(get.mock.calls).toEqual([['/srchBooks', { pageNo: 1, pageSize: 60, keyword: '제목' }, options]])
  })

  it('does not fall back to the regular share once the search share is spent', async () => {
    get.mockRejectedValue(new QuotaBlockedError('QUOTA_BLOCKED_SCOPE'))
    await expect(naru().searchAndCacheBooks('제목', 1, 60, 'all', { userRequest: true })).rejects.toThrow()
    expect(get).toHaveBeenCalledTimes(1)
  })

  // Only the web app's mark AND a browser together count; nothing else reaches the provider.
  it.each([
    [CHROME, '1', true],
    [CHROME, undefined, false], // a link, a typed address, or a web build from before the mark
    [CHROME, 'true', false],
    ['Mozilla/5.0 (Linux; Android 14; SM-S921N; wv) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 KAKAOTALK/10.9.0 (INAPP)', '1', true],
    [GOOGLEBOT, '1', false],
    ['node', '1', false], // server rendering
    ['curl/8.7.1', '1', false],
    ['', '1', false],
    [undefined, '1', false],
  ])('user agent %s with mark %s is a direct search: %s', async (ua, mark, expected) => {
    if (mark === '1') expect(isBrowserUserAgent(ua)).toBe(expected)
    const search = jest.fn().mockResolvedValue({})
    await new SearchController({ search } as never, {} as never).search({ q: '제목' }, ua, mark)
    expect(search).toHaveBeenCalledWith({ q: '제목' }, { direct: expected })
  })

  const setup = (extra?: Record<string, unknown>) => {
    const orama = { query: jest.fn().mockResolvedValue({ hits: [], total: 0 }), upsertMany: jest.fn(), revision: 0 }
    const jeongbonaru = naru(extra)
    const isbnLookup = jest.spyOn(jeongbonaru, 'getBookByIsbn').mockResolvedValue(null)
    const storedLookup = jest.spyOn(jeongbonaru, 'getStoredBookByIsbn').mockResolvedValue(null)
    const service = new SearchService(orama as never, jeongbonaru)
    const settle = () => Promise.all((service as unknown as { enrichmentInFlight: Map<string, Promise<void>> }).enrichmentInFlight.values())
    return { service, settle, orama, isbnLookup, storedLookup }
  }

  const indexed = { hits: [{ isbn: '9788936434120', title: '색인된 책' }], total: 1 }

  it.each([['on', enabled], ['off', {}]])('a linked search spends no share at all with the share %s', async (_name, extra) => {
    const { service, settle, orama } = setup(extra)
    // Nothing indexed: "not checked", which the web shows with its retry button, never "no such book".
    for (let i = 0; i < 3; i++)
      expect(await service.search({ q: '새 저자' })).toMatchObject({ total: 0, enrichmentPending: false, enrichmentFailed: true })
    orama.query.mockResolvedValue(indexed)
    expect(await service.search({ q: '새 저자' })).toMatchObject({ total: 1, enrichmentPending: false, enrichmentFailed: false })
    await settle()
    expect(get).not.toHaveBeenCalled()
  })

  it('a cached linked result does not stop the same search entered by hand, and both then agree', async () => {
    const { service, settle, orama } = setup()
    orama.query.mockResolvedValue(indexed)
    await service.search({ q: '새 저자' })
    await service.search({ q: '새 저자' })
    expect(orama.query).toHaveBeenCalledTimes(1)
    await service.search({ q: '새 저자' }, { direct: true })
    await settle()
    expect(get.mock.calls).toEqual([['/srchBooks', expect.anything(), { priority: 'LOW', scope: 'search', visitor: true }]])
    // The provider has now confirmed zero, so a link may say so too.
    orama.query.mockResolvedValue({ hits: [], total: 0 })
    expect(await service.search({ q: '새 저자' })).toMatchObject({ total: 0, enrichmentPending: false, enrichmentFailed: false })
    expect(get).toHaveBeenCalledTimes(1)
  })

  it('a spent share still returns indexed books and never reaches the regular share', async () => {
    const { service, settle, orama } = setup()
    get.mockRejectedValue(new QuotaBlockedError('QUOTA_BLOCKED_SCOPE'))
    orama.query.mockResolvedValue(indexed)
    for (let i = 0; i < 2; i++) {
      expect(await service.search({ q: '새 저자' }, { direct: true })).toMatchObject({ total: 1, enrichmentFailed: false })
      await settle()
    }
    expect(get.mock.calls.map(([, , options]) => options)).toEqual([{ priority: 'LOW', scope: 'search', visitor: true }])
  })

  it('a linked ISBN reads stored data only and does not throttle a direct one', async () => {
    const { service, settle, isbnLookup, storedLookup } = setup()
    storedLookup.mockRejectedValue(new Error('not stored'))
    await service.search({ q: '9788936434120' })
    await settle()
    expect(await service.search({ q: '9788936434120' })).toMatchObject({ enrichmentPending: false, enrichmentFailed: true })
    expect(isbnLookup).not.toHaveBeenCalled()
    await service.search({ q: '9788936434120' }, { direct: true })
    await settle()
    expect(isbnLookup).toHaveBeenCalledTimes(1)
  })

  it('an ISBN search never reaches the share, even from a visitor', async () => {
    const { service, settle, isbnLookup } = setup()
    await service.search({ q: '9788936434120' }, { direct: true })
    await settle()
    expect(isbnLookup).toHaveBeenCalledWith('9788936434120') // unchanged: the ssr scope, 0 by default
    expect(get).not.toHaveBeenCalled()
  })

  it('automatic refreshes, pages, sorts and repeats of one query spend one call', async () => {
    const { service, settle } = setup()
    let answer!: (value: unknown) => void
    get.mockReturnValue(new Promise((resolve) => { answer = resolve }))
    const user = { direct: true }
    for (let poll = 0; poll < 16; poll++) await service.search({ q: '새 제목' }, user) // the web page polls 15 times
    await Promise.all([service.search({ q: ' 새 제목 ', page: 2 }, user), service.search({ q: '새 제목', sort: 'recent' }, user)])
    answer({ response: { docs: [], numFound: 0 } })
    await settle()
    for (let again = 0; again < 20; again++) await service.search({ q: '새 제목' }, user)
    expect(get).toHaveBeenCalledTimes(1)
  })

  it('a failing provider is asked at most once per 30 seconds for the same query', async () => {
    jest.useFakeTimers({ now: 1_000_000 })
    try {
      const { service, settle } = setup()
      const state = (service as unknown as { enrichmentState: { perf: { now: () => number } } }).enrichmentState
      jest.spyOn(state.perf, 'now').mockImplementation(() => Date.now())
      get.mockRejectedValue(new Error('timeout'))
      for (let second = 0; second < 60; second++) {
        await service.search({ q: '새 제목' }, { direct: true })
        await settle()
        jest.advanceTimersByTime(1000)
      }
      expect(get.mock.calls.length).toBeLessThanOrEqual(2)
    } finally { jest.useRealTimers() }
  })
})
