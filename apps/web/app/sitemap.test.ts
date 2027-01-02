import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SERVER_API_BASE_URL } from '@/lib/server-api'

const mocks = vi.hoisted(() => ({
  collectSitemapBooks: vi.fn(),
  collectSitemapLibraries: vi.fn(),
  defaultFetchJson: vi.fn(),
  getRegionDirectory: vi.fn(),
}))

vi.mock('@/lib/seo/sitemap-source', async () => {
  const actual = await vi.importActual<typeof import('@/lib/seo/sitemap-source')>(
    '@/lib/seo/sitemap-source',
  )
  return {
    ...actual,
    collectSitemapBooks: mocks.collectSitemapBooks,
    collectSitemapLibraries: mocks.collectSitemapLibraries,
    defaultFetchJson: mocks.defaultFetchJson,
  }
})

vi.mock('@/lib/seo/region-directory-server', () => ({ getRegionDirectory: mocks.getRegionDirectory }))

import sitemap from './sitemap'
import { buildRegionDirectory } from '@/lib/seo/region-directory'

function urlsOf(entries: Awaited<ReturnType<typeof sitemap>>) {
  return entries.map((entry) => entry.url)
}

describe('sitemap 메타 라우트', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('APP_ENV', 'production')
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://www.near-book.com')
    vi.spyOn(console, 'error').mockImplementation(() => {})

    mocks.collectSitemapBooks.mockResolvedValue({ books: [{ isbn: '9788936434120' }], stats: null })
    mocks.collectSitemapLibraries.mockResolvedValue([
      { id: 111003, lastModified: '2026-05-07T03:06:01.081Z' },
    ])
    mocks.defaultFetchJson.mockResolvedValue({ data: [] })
    mocks.getRegionDirectory.mockResolvedValue(null)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('운영 배포는 정적·카테고리·책·도서관 URL을 반환한다', async () => {
    const urls = urlsOf(await sitemap())

    expect(urls).toContain('https://www.near-book.com/')
    expect(urls).toContain('https://www.near-book.com/category/novel')
    expect(urls).toContain('https://www.near-book.com/book/9788936434120')
    expect(urls).toContain('https://www.near-book.com/library/111003')
  })

  it('noindex 라우트는 sitemap에 포함하지 않는다', async () => {
    const urls = urlsOf(await sitemap())

    for (const path of ['/search', '/scan', '/events', '/me', '/login', '/offline', '/unsubscribe']) {
      expect(urls).not.toContain(`https://www.near-book.com${path}`)
    }
  })

  it('색인 대상인 목록 페이지를 빠짐없이 포함한다', async () => {
    const urls = urlsOf(await sitemap())

    for (const path of ['/popular', '/rising', '/keywords', '/new-books', '/libraries', '/qna', '/notices']) {
      expect(urls).toContain(`https://www.near-book.com${path}`)
    }
  })

  it('preview 배포에서는 빈 목록을 반환하고 API를 호출하지 않는다', async () => {
    vi.stubEnv('APP_ENV', '')
    vi.stubEnv('VERCEL_ENV', 'preview')

    await expect(sitemap()).resolves.toEqual([])
    expect(mocks.collectSitemapBooks).not.toHaveBeenCalled()
    expect(mocks.collectSitemapLibraries).not.toHaveBeenCalled()
  })

  it('책 수집이 실패해도 정적과 도서관 URL은 유지한다', async () => {
    mocks.collectSitemapBooks.mockRejectedValue(new Error('books down'))

    const urls = urlsOf(await sitemap())

    expect(urls).toContain('https://www.near-book.com/')
    expect(urls).toContain('https://www.near-book.com/library/111003')
    expect(urls.some((url) => url.includes('/book/'))).toBe(false)
  })

  it('도서관 수집이 실패해도 정적과 책 URL은 유지한다', async () => {
    mocks.collectSitemapLibraries.mockRejectedValue(new Error('libraries down'))

    const urls = urlsOf(await sitemap())

    expect(urls).toContain('https://www.near-book.com/book/9788936434120')
    expect(urls.some((url) => url.includes('/library/'))).toBe(false)
  })

  it('모든 동적 수집이 실패해도 정적 URL로 유효한 sitemap을 반환한다', async () => {
    mocks.collectSitemapBooks.mockRejectedValue(new Error('down'))
    mocks.collectSitemapLibraries.mockRejectedValue(new Error('down'))
    mocks.defaultFetchJson.mockRejectedValue(new Error('down'))

    const urls = urlsOf(await sitemap())

    expect(urls.length).toBeGreaterThan(0)
    expect(urls).toContain('https://www.near-book.com/')
  })

  it('변경되지 않는 정적 페이지에 현재 시각을 lastModified로 쓰지 않는다', async () => {
    const entries = await sitemap()
    const home = entries.find((entry) => entry.url === 'https://www.near-book.com/')
    const terms = entries.find((entry) => entry.url === 'https://www.near-book.com/terms')

    expect(home?.lastModified).toBe('2026-11-02')
    expect(terms?.lastModified).toBe('2026-12-27')
    expect(entries.find((entry) => entry.url === 'https://www.near-book.com/privacy')?.lastModified).toBe('2027-01-02')
    expect(entries.find((entry) => entry.url === 'https://www.near-book.com/popular')?.lastModified).toBe('2026-08-10')
  })

  it.each(['terms', 'privacy'])('%s 날짜는 화면에 적힌 시행일보다 이르지 않다', async (page) => {
    const source = readFileSync(resolve(__dirname, page, 'page.tsx'), 'utf8')
    const [, year, month, day] = source.match(/UPDATED_AT = '(\d{4})년 (\d{1,2})월 (\d{1,2})일'/) ?? []
    const effective = [year, month?.padStart(2, '0'), day?.padStart(2, '0')].join('-')
    expect(effective).toMatch(/^\d{4}-\d{2}-\d{2}$/)

    const entry = (await sitemap()).find((item) => item.url === `https://www.near-book.com/${page}`)
    expect(String(entry?.lastModified) >= effective).toBe(true)
  })

  it('publishes the guide hub and both unique guides once with their real revision date', async () => {
    const entries = await sitemap()
    for (const path of ['/guides', '/guides/national-library-search', '/guides/national-digital-library']) {
      const matching = entries.filter((entry) => entry.url === `https://www.near-book.com${path}`)
      expect(matching).toHaveLength(1)
      expect(matching[0]?.lastModified).toBe('2026-11-02')
    }
  })

  it('갱신 시각을 모르는 책 URL에는 lastModified를 넣지 않는다', async () => {
    const entries = await sitemap()
    const book = entries.find((entry) => entry.url.includes('/book/'))

    expect(book?.lastModified).toBeUndefined()
  })

  it('공지 수집도 공통 상수의 절대 URL로 요청한다', async () => {
    await sitemap()

    expect(mocks.defaultFetchJson).toHaveBeenCalledWith(`${SERVER_API_BASE_URL}/notices?pageSize=50`)
  })

  it('도서관 URL은 API가 준 갱신 시각을 그대로 쓴다', async () => {
    const entries = await sitemap()
    const library = entries.find((entry) => entry.url.includes('/library/'))

    expect(library?.lastModified).toBe('2026-05-07T03:06:01.081Z')
  })
})

describe('regional sitemap eligibility', () => {
  afterEach(() => vi.unstubAllEnvs())
  it('only includes actual eligible regional landings and omits invented timestamps', async () => {
    vi.stubEnv('APP_ENV', 'production')
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://www.near-book.com')
    mocks.getRegionDirectory.mockResolvedValue([{ slug: 'seoul' }])
    const entries = await sitemap()
    expect(urlsOf(entries)).toContain('https://www.near-book.com/regions')
    expect(urlsOf(entries)).toContain('https://www.near-book.com/region/seoul')
    expect(urlsOf(entries)).not.toContain('https://www.near-book.com/region/busan')
    expect(entries.find((x) => x.url.endsWith('/region/seoul'))).not.toHaveProperty('lastModified')
    mocks.getRegionDirectory.mockResolvedValue([])
    expect(urlsOf(await sitemap()).some((url) => url.includes('/region'))).toBe(false)
  })
  it('keeps the Gwangju and Jeonnam landings under the merged province name', async () => {
    vi.stubEnv('APP_ENV', 'production')
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://www.near-book.com')
    const rows = ['북구', '서구', '남구', '목포시', '여수시', '담양군'].map((district, i) => ({
      id: i + 1, name: `도서관 ${i}`, address: '', region: `전남광주통합특별시 ${district}`,
    }))
    mocks.getRegionDirectory.mockResolvedValue(buildRegionDirectory(rows))
    expect(urlsOf(await sitemap()).filter((url) => url.includes('/region/'))).toEqual([
      'https://www.near-book.com/region/gwangju',
      'https://www.near-book.com/region/jeonnam',
    ])
  })
})
