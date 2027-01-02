import { ConfigService } from '@nestjs/config'
import {
  acquisitionBudgets, dedicatedBudgetTotal, holdingsReleasedBy, quotaPolicy, REFRESH_FAMILY, scopeLimit,
  visitorRefreshLimit,
} from './quota-policy'
import { JeongbonaruService } from '../jeongbonaru/jeongbonaru.service'
import { LibrariesService } from '../libraries/libraries.service'
import { holdingFailure } from '../libraries/holding-observation'
import { BooksController } from '../books/books.controller'
import { isCrawlerUserAgent } from '../../common/http/crawler'
import { API_ROBOTS_TXT } from '../../app.controller'

jest.mock('@nearbook/db', () => ({}))

// Production split as of 2026-12-18: refresh 300 = backfill 50 + new arrivals 100 + regular 150.
const production = {
  JEONGBONARU_REFRESH_DAILY_LIMIT: 300, JEONGBONARU_BACKFILL_DAILY_LIMIT: 50,
  JEONGBONARU_NEW_ARRIVALS_DAILY_LIMIT: 100, JEONGBONARU_EXPLICIT_DAILY_LIMIT: 50,
}
const config = (extra: Record<string, unknown> = {}) => new ConfigService({ ...production, ...extra })
const kst = (hhmm: string) => new Date(`2026-12-20T${hhmm}:00+09:00`)
const isbn = '9788936434120'

describe('holdings budget policy', () => {
  it('env unset/0: identical legacy budgets and no holdings scope budget', () => {
    for (const cfg of [config(), config({ JEONGBONARU_HOLDINGS_DAILY_LIMIT: 0 })]) {
      const b = acquisitionBudgets(cfg)
      expect(b).toEqual({ refresh: 300, backfill: 50, curation_new: 100, regularRefresh: 150, explicit: 50, ssr: 0,
        holdings: 0, holdingsConfigured: 0, library_detail: 0, libraryDetailConfigured: 0, search: 0, searchConfigured: 0 })
      expect(scopeLimit('refresh', b, 500, kst('12:00'))).toBe(150)
      expect(scopeLimit(undefined, b, 500)).toBe(500)
      expect(scopeLimit('holdings', b, 500, kst('23:59'))).toBe(0)
    }
  })

  it('a dedicated budget leaves refresh 300 (new 100 / regular 150 / backfill 50) and explicit 50 untouched', () => {
    const before = acquisitionBudgets(config())
    const after = acquisitionBudgets(config({ JEONGBONARU_HOLDINGS_DAILY_LIMIT: 120 }))
    expect({ ...after, holdings: 0, holdingsConfigured: 0 }).toEqual(before)
    expect(after.holdings).toBe(120)
    // holdings is its own envelope: it is not part of the refresh family that shares the 300 cap.
    expect(REFRESH_FAMILY).not.toContain('holdings')
    expect(scopeLimit('refresh', after, 500)).toBe(150)
  })

  it.each([
    [{ JEONGBONARU_HOLDINGS_DAILY_LIMIT: 120 }, 120],
    [{ JEONGBONARU_HOLDINGS_DAILY_LIMIT: 125 }, 125],
    [{ JEONGBONARU_HOLDINGS_DAILY_LIMIT: 500 }, 125], // clamped to LOW 475 - (300 + 50)
    [{ JEONGBONARU_HOLDINGS_DAILY_LIMIT: 200, JEONGBONARU_SSR_DAILY_LIMIT: 100 }, 25],
    [{ JEONGBONARU_HOLDINGS_DAILY_LIMIT: 200, JEONGBONARU_DAILY_LIMIT: 380 }, 11], // LOW 361 - 350
    [{ JEONGBONARU_HOLDINGS_DAILY_LIMIT: 200, JEONGBONARU_EXPLICIT_DAILY_LIMIT: 400 }, 0],
  ])('sum of all scope ceilings never exceeds LOW 475 or the account 500 %#', (extra, expected) => {
    const cfg = config(extra)
    const b = acquisitionBudgets(cfg)
    expect(b.holdings).toBe(expected)
    if (b.holdings > 0) expect(dedicatedBudgetTotal(b)).toBeLessThanOrEqual(quotaPolicy(cfg).lowPriorityLimit)
    expect(dedicatedBudgetTotal(b) <= quotaPolicy(cfg).limit || b.holdings === 0).toBe(true)
  })

  it('rejects malformed holdings values like every other budget', () => {
    for (const value of [-1, 1.5, 'abc', 30_001])
      expect(() => acquisitionBudgets(config({ JEONGBONARU_HOLDINGS_DAILY_LIMIT: value }))).toThrow()
  })

  it('a limit of 100 or less is released linearly by KST hour and carries unused budget forward', () => {
    expect(holdingsReleasedBy(100, kst('00:05'))).toBe(5)
    expect(holdingsReleasedBy(100, kst('08:59'))).toBe(38) // at most 37.5% gone before 09:00
    expect(holdingsReleasedBy(100, kst('09:00'))).toBe(42)
    expect(holdingsReleasedBy(100, kst('18:30'))).toBe(80)
    expect(holdingsReleasedBy(100, kst('23:59'))).toBe(100)
    expect(holdingsReleasedBy(7, kst('00:00'))).toBe(1)
    expect(holdingsReleasedBy(0, kst('23:59'))).toBe(0)
    // Uses Asia/Seoul regardless of the process timezone: 15:00Z is 00:00 KST next day.
    expect(holdingsReleasedBy(100, new Date('2026-12-20T15:00:00Z'))).toBe(5)
  })

  it('a larger limit opens up to 100 at midnight and the rest by the hour', () => {
    expect(['00:00', '02:30', '08:59', '12:00', '23:00'].map((time) => holdingsReleasedBy(300, kst(time))))
      .toEqual([109, 125, 175, 209, 300])
    expect(holdingsReleasedBy(101, kst('00:00'))).toBe(6) // no jump just above 100
    expect(holdingsReleasedBy(150, kst('00:00'))).toBe(55)
    expect(holdingsReleasedBy(1000, kst('00:00'))).toBe(138)
    for (const limit of [1, 100, 101, 199, 300, 5000]) {
      const day = Array.from({ length: 24 }, (_, h) => holdingsReleasedBy(limit, kst(`${String(h).padStart(2, '0')}:00`)))
      expect(day).toEqual([...day].sort((x, y) => x - y))
      expect(day[23]).toBe(limit)
    }
  })
})

describe('regular share kept for the scheduled night jobs', () => {
  // Production: refresh 450 = backfill 50 + new arrivals 100 + regular 300.
  const live = config({ JEONGBONARU_DAILY_LIMIT: 1960, JEONGBONARU_REFRESH_DAILY_LIMIT: 450 })

  it('lets visitors use 210 of 300 before 05:00 KST and everything left from 05:00', () => {
    const b = acquisitionBudgets(live)
    for (const time of ['00:00', '03:20', '04:59']) {
      expect(scopeLimit('refresh', b, 1960, kst(time), true)).toBe(210)
      expect(scopeLimit('refresh', b, 1960, kst(time))).toBe(300) // scheduled jobs
    }
    for (const time of ['05:00', '12:00', '23:59']) expect(scopeLimit('refresh', b, 1960, kst(time), true)).toBe(300)
    expect(visitorRefreshLimit(b, new Date('2026-12-20T19:59:00Z'))).toBe(210) // 04:59 KST in any process timezone
  })

  it('touches no other scope and no total', () => {
    const b = acquisitionBudgets(config({ JEONGBONARU_HOLDINGS_DAILY_LIMIT: 120 }))
    for (const scope of ['backfill', 'curation_new', 'explicit', 'ssr', 'holdings', 'library_detail', 'search'] as const)
      expect(scopeLimit(scope, b, 500, kst('02:00'), true)).toBe(scopeLimit(scope, b, 500, kst('02:00')))
    expect(dedicatedBudgetTotal(acquisitionBudgets(live))).toBe(500)
  })

  it.each([[0, 0], [1, 1], [3, 3], [4, 3], [10, 7], [150, 105], [250, 175]])(
    'a regular share of %i leaves visitors %i at night', (regularRefresh, visitors) =>
      expect(visitorRefreshLimit({ regularRefresh }, kst('02:00'))).toBe(visitors))

  it('marks page views, never the scheduled jobs', async () => {
    const get = jest.fn().mockResolvedValue({ response: { docs: [], libs: [], result: { hasBook: 'Y', loanAvailable: 'Y' } } })
    const service = new JeongbonaruService({ get } as never, { get: jest.fn(), set: jest.fn() } as never, live)
    await service.getBookUsageAnalysis(isbn)
    await service.getLibrariesByBook(isbn, 11)
    await service.getBookOwnership(isbn, 1, 'HIGH', { userRequest: true })
    await service.searchAndCacheBooks('제목', 1, 40, 'title', { userRequest: true })
    expect(get.mock.calls.map(([endpoint, , options]) => [endpoint, options.visitor])).toEqual([
      ['/usageAnalysisList', true], ['/libSrchByBook', true], ['/bookExist', true], ['/srchBooks', true]])
    get.mockClear()
    await service.getBookOwnershipAsCron(isbn, 1)
    await service.getLoanItemBooks(20, { priority: 'LOW' })
    get.mockResolvedValueOnce({ response: { results: [] } })
    await service.getHotTrendBooks(20, '2026-12-19', 'LOW')
    get.mockResolvedValueOnce({ response: { keywords: [] } })
    await service.getMonthlyKeywords(10, '2026-11', 'LOW')
    expect(get).toHaveBeenCalledTimes(4)
    for (const [, , options] of get.mock.calls) expect(options.visitor).toBeUndefined()
  })
})

describe('library detail budget policy', () => {
  const holdings = { JEONGBONARU_HOLDINGS_DAILY_LIMIT: 100 }

  it.each([undefined, 0])('keeps the existing split when detail is set to %s', (value) => {
    const b = acquisitionBudgets(config({ ...holdings, JEONGBONARU_LIBRARY_DETAIL_DAILY_LIMIT: value }))
    expect(b).toMatchObject({
      refresh: 300, regularRefresh: 150, curation_new: 100, backfill: 50, holdings: 100,
      library_detail: 0, libraryDetailConfigured: 0,
    })
    expect(dedicatedBudgetTotal(b)).toBe(450)
  })

  it.each([
    [500, 100, 25],
    [380, 100, 0],
    [500, 125, 0],
    [400, 0, 30],
  ])('caps detail at %i account limit with %i requested holdings', (account, holdings, detail) => {
    const cfg = config({
      JEONGBONARU_DAILY_LIMIT: account, JEONGBONARU_HOLDINGS_DAILY_LIMIT: holdings,
      JEONGBONARU_LIBRARY_DETAIL_DAILY_LIMIT: 100,
    })
    const b = acquisitionBudgets(cfg)
    expect(b).toMatchObject({ regularRefresh: 150, library_detail: detail, libraryDetailConfigured: 100 })
    expect(b.holdings).toBe(acquisitionBudgets(config({
      JEONGBONARU_DAILY_LIMIT: account, JEONGBONARU_HOLDINGS_DAILY_LIMIT: holdings,
    })).holdings)
    expect(dedicatedBudgetTotal(b)).toBe(quotaPolicy(cfg).lowPriorityLimit)
    expect(REFRESH_FAMILY).not.toContain('library_detail')
  })

  it('accepts the full 100 when refresh and new arrivals are reduced by 75 together', () => {
    const b = acquisitionBudgets(config({
      ...holdings, JEONGBONARU_REFRESH_DAILY_LIMIT: 225, JEONGBONARU_NEW_ARRIVALS_DAILY_LIMIT: 25,
      JEONGBONARU_LIBRARY_DETAIL_DAILY_LIMIT: 100,
    }))
    expect(b).toMatchObject({ regularRefresh: 150, holdings: 100, curation_new: 25, library_detail: 100 })
    expect(dedicatedBudgetTotal(b)).toBe(475)
  })

  it('rejects invalid values and base allocations already above LOW when enabling detail', () => {
    for (const value of [-1, 1.5, 'abc', 30_001])
      expect(() => acquisitionBudgets(config({ JEONGBONARU_LIBRARY_DETAIL_DAILY_LIMIT: value }))).toThrow()
    expect(() => acquisitionBudgets(config({
      JEONGBONARU_EXPLICIT_DAILY_LIMIT: 200, JEONGBONARU_LIBRARY_DETAIL_DAILY_LIMIT: 1,
    }))).toThrow('QUOTA_ACCOUNTING_UNAVAILABLE')
  })

  describe('expanded day limit', () => {
    const expanded = {
      ...holdings, JEONGBONARU_DAILY_LIMIT: 1900, JEONGBONARU_REFRESH_DAILY_LIMIT: 450,
    }

    it.each([[600, 600], [1200, 1200], [1400, 1205]])(
      'assigns configured detail %i an effective share of %i after the other budgets',
      (configured, effective) => {
        const cfg = config({ ...expanded, JEONGBONARU_LIBRARY_DETAIL_DAILY_LIMIT: configured })
        const budgets = acquisitionBudgets(cfg)
        expect(budgets).toMatchObject({
          refresh: 450, regularRefresh: 300, curation_new: 100, backfill: 50, explicit: 50, ssr: 0,
          holdings: 100, library_detail: effective, libraryDetailConfigured: configured,
        })
        expect(dedicatedBudgetTotal(budgets)).toBe(600 + effective)
        expect(dedicatedBudgetTotal(budgets)).toBeLessThanOrEqual(quotaPolicy(cfg).lowPriorityLimit)
      }
    )

    it('rejects base budgets already above LOW with an expanded account limit', () => {
      const settings = { ...expanded, JEONGBONARU_REFRESH_DAILY_LIMIT: 1756 }
      expect(() => acquisitionBudgets(config(settings))).toThrow('QUOTA_ACCOUNTING_UNAVAILABLE')
      expect(acquisitionBudgets(config({
        ...settings, JEONGBONARU_REFRESH_DAILY_LIMIT: 1755,
      })).holdings).toBe(0)
    })
  })
})

describe('getBookOwnership scope routing', () => {
  const get = jest.fn()
  const cache = { get: jest.fn(), set: jest.fn() }
  const found = { response: { result: { hasBook: 'Y', loanAvailable: 'Y' } } }
  beforeEach(() => {
    jest.resetAllMocks()
    get.mockResolvedValue(found)
  })

  it('env 0: user lookups keep the legacy call (default refresh scope)', async () => {
    await new JeongbonaruService({ get } as never, cache as never, config())
      .getBookOwnership(isbn, 1, 'HIGH', { userRequest: true })
    expect(get).toHaveBeenCalledWith('/bookExist', { isbn13: isbn, libCode: 1 }, { timeoutMs: 5000, visitor: true })
  })

  it('env > 0: user lookups spend the dedicated holdings scope', async () => {
    const service = new JeongbonaruService({ get } as never, cache as never,
      config({ JEONGBONARU_HOLDINGS_DAILY_LIMIT: 120 }))
    await service.getBookOwnership(isbn, 1, 'HIGH', { userRequest: true })
    expect(get).toHaveBeenCalledWith('/bookExist', { isbn13: isbn, libCode: 1 }, { timeoutMs: 5000, scope: 'holdings', visitor: true })
  })

  it('non-user callers (wishlist digest cron) stay on refresh even when holdings is enabled', async () => {
    const service = new JeongbonaruService({ get } as never, cache as never,
      config({ JEONGBONARU_HOLDINGS_DAILY_LIMIT: 120 }))
    await service.getBookOwnership(isbn, 1)
    expect(get).toHaveBeenCalledWith('/bookExist', { isbn13: isbn, libCode: 1 }, { timeoutMs: 5000 })
  })

  it('batch (LOW) lookups stay on the refresh path even when holdings is enabled', async () => {
    const service = new JeongbonaruService({ get } as never, cache as never,
      config({ JEONGBONARU_HOLDINGS_DAILY_LIMIT: 120 }))
    await service.getBookOwnershipAsCron(isbn, 1)
    expect(get).toHaveBeenCalledWith('/bookExist', { isbn13: isbn, libCode: 1 }, { timeoutMs: 5000, priority: 'LOW' })
  })

  it('cache-only (crawler) lookups return cached data and never dispatch on a miss', async () => {
    const service = new JeongbonaruService({ get } as never, cache as never,
      config({ JEONGBONARU_HOLDINGS_DAILY_LIMIT: 120 }))
    const snapshot = { availability: { status: 'available' } }
    cache.get.mockReturnValueOnce(snapshot)
    expect(await service.getBookOwnership(isbn, 1, 'HIGH', { cacheOnly: true })).toBe(snapshot)
    await expect(service.getBookOwnership(isbn, 2, 'HIGH', { cacheOnly: true })).rejects.toThrow('CACHE_ONLY_MISS')
    await expect(service.getLibrariesByBook(isbn, 11, 200, { cacheOnly: true })).rejects.toThrow('CACHE_ONLY_MISS')
    expect(get).not.toHaveBeenCalled()
    expect(holdingFailure(new Error('CACHE_ONLY_MISS'))).toMatchObject({ status: 'unknown', reason: 'quota' })
  })
})

describe('only people spend the holdings share, end to end', () => {
  const googlebot = 'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) ' +
    'Chrome/131.0.6778.204 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) ' +
    'Version/18.1 Mobile/15E148 Safari/604.1'

  it.each([
    googlebot,
    'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)',
    'Mozilla/5.0 (compatible; Yeti/1.1; +https://naver.me/spd)',
    'Mozilla/5.0 (compatible; Daum/4.1; +http://cs.daum.net/faq/15/4118.html?faqId=28966) Daumoa',
    'Mozilla/5.0 (compatible; AhrefsBot/7.0; +http://ahrefs.com/robot/)',
    'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)',
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36',
    'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
    'python-requests/2.32.3', 'curl/8.7.1',
  ])('detects crawler %#', (ua) => expect(isCrawlerUserAgent(ua)).toBe(true))

  it.each([
    iphone,
    'Mozilla/5.0 (Linux; Android 14; SM-S921N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
    'Mozilla/5.0 (Linux; Android 10; CUBOT X30) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36',
    'Mozilla/5.0 (Linux; Android 14; SM-S921N; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 ' +
      'Chrome/131.0 Mobile Safari/537.36 KAKAOTALK/10.9.0 (INAPP)',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0',
    '', undefined,
  ])('keeps real browsers (and a missing UA) on the normal path %#', (ua) => expect(isCrawlerUserAgent(ua)).toBe(false))

  it.each([
    ['a browser with the mark', iphone, '1', false],
    ['a browser without it (a page opened from outside)', iphone, undefined, true],
    ['another mark value', iphone, 'true', true],
    ['the iOS app without the mark', `${iphone} NearBookiOS/1.0.0`, undefined, false],
    ['a made-up name ending like the app', `${iphone} FakeNearBookiOS/1`, undefined, true],
    ['the app name without a browser', 'NearBookiOS/1.0.0', undefined, true],
    ['a crawler with the mark', googlebot, '1', true],
    ['a script with the mark', 'python-requests/2.32.3', '1', true],
    ['no user agent', undefined, '1', true],
  ])('%s', (_name, userAgent, mark, cacheOnly) => {
    const service = { getHoldings: jest.fn(), getWithLibraries: jest.fn() }
    const controller = new BooksController(service as never)
    controller.getHoldings(isbn, '37.5', '127', 5, userAgent, '111314', mark)
    controller.getWithLibraries(isbn, '37.5', '127', 5, userAgent, mark)
    expect(service.getHoldings).toHaveBeenCalledWith(isbn, 37.5, 127, 5, { cacheOnly, preferredLibraryId: 111314 })
    expect(service.getWithLibraries).toHaveBeenCalledWith(isbn, 37.5, 127, 5, { cacheOnly })
  })

  it('nearby holdings pass cacheOnly to every provider lookup and report unknown, not not_held', async () => {
    const upstream = {
      getLibrariesByBook: jest.fn().mockRejectedValue(new Error('CACHE_ONLY_MISS')),
      getBookOwnership: jest.fn().mockRejectedValue(new Error('CACHE_ONLY_MISS')),
    }
    const service = new LibrariesService(upstream as never, {} as never)
    jest.spyOn(service, 'findNear').mockResolvedValue(
      Array.from({ length: 3 }, (_, i) => ({ id: 111000 + i, name: `도서관${i}`, region: '서울특별시', distanceKm: i })))
    const result = await service.getNearbyHoldings(37, 127, isbn, 5, { cacheOnly: true })
    expect(upstream.getLibrariesByBook).toHaveBeenCalledWith(isbn, expect.anything(), 200, { cacheOnly: true })
    for (const call of upstream.getBookOwnership.mock.calls)
      expect(call).toEqual([isbn, expect.any(String), 'HIGH', { cacheOnly: true, userRequest: true }])
    expect(result.holdings).toMatchObject({ checkedCount: 0, unknownCount: 3, notHeldCount: 0 })
  })

  it('api robots.txt disallows provider-spending holdings paths', () => {
    expect(API_ROBOTS_TXT).toContain('User-agent: *')
    expect(API_ROBOTS_TXT).toContain('Disallow: /books/*/holdings')
    expect(API_ROBOTS_TXT).toContain('Disallow: /books/*/with-libraries')
  })
})
