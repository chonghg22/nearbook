import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ directory: vi.fn() }))
vi.mock('@/lib/seo/region-directory-server', () => ({ getRegionDirectory: mocks.directory }))
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NOT_FOUND')
  },
}))
import { buildRegionDirectory } from '@/lib/seo/region-directory'
import RegionsPage, { generateMetadata as indexMetadata } from './page'
import RegionPage, { generateMetadata } from '../region/[sido]/page'
const entry = {
  slug: 'seoul',
  name: '서울특별시',
  districts: ['중구'],
  libraries: [1, 2, 3].map((id) => ({
    id,
    name: `실제 도서관 ${id}`,
    address: '서울 중구',
    region: '서울특별시 중구',
  })),
}

beforeEach(() => {
  vi.stubEnv('APP_ENV', 'production')
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://www.near-book.com')
  mocks.directory.mockResolvedValue([entry])
})
afterEach(() => vi.unstubAllEnvs())
const props = (sido: string) => ({ params: Promise.resolve({ sido }) })

describe('regional SSR and SEO agree', () => {
  it('renders real library anchors, self canonical, OG, and exactly matching JSON-LD', async () => {
    const html = renderToStaticMarkup(await RegionPage(props('seoul')))
    expect(html).toContain('href="/library/1"')
    expect(html).toContain('href="/regions"')
    const json = JSON.parse(
      html.match(/<script[^>]+type="application\/ld\+json"[^>]*>(.*?)<\/script>/)![1]!
    )
    const list = json['@graph'].find((node: any) => node['@type'] === 'ItemList')
    expect(list.numberOfItems).toBe(3)
    expect(list.itemListElement.map((node: any) => node.url)).toEqual(
      entry.libraries.map((row) => `https://www.near-book.com/library/${row.id}`)
    )
    const metadata = await generateMetadata(props('seoul'))
    expect(metadata.alternates?.canonical).toBe('https://www.near-book.com/region/seoul')
    expect(metadata.openGraph?.url).toBe(metadata.alternates?.canonical)
    expect(metadata.robots).toMatchObject({ index: true })
    expect(renderToStaticMarkup(await RegionsPage())).toContain('href="/region/seoul"')
  })
  it('noindexes unavailable data and renders recovery, without a synthetic list', async () => {
    mocks.directory.mockResolvedValue(null)
    expect(await generateMetadata(props('seoul'))).toMatchObject({ robots: { index: false } })
    expect(await indexMetadata()).toMatchObject({ robots: { index: false } })
    const html = renderToStaticMarkup(await RegionPage(props('seoul')))
    expect(html).toContain('도서관이 없다는 뜻은 아닙니다')
    expect(html).not.toContain('application/ld+json')
    expect(html).not.toContain('href="/library/')
  })
  it('does not generate nonexistent or underpopulated landings', async () => {
    await expect(RegionPage(props('invented'))).rejects.toThrow('NOT_FOUND')
    await expect(RegionPage(props('busan'))).rejects.toThrow('NOT_FOUND')
    expect(await generateMetadata(props('busan'))).toMatchObject({ robots: { index: false } })
    mocks.directory.mockResolvedValue([])
    expect(await indexMetadata()).toMatchObject({ robots: { index: false } })
  })
  it('keeps preview noindex even if APP_ENV was copied from production', async () => {
    vi.stubEnv('VERCEL_ENV', 'preview')
    expect(await generateMetadata(props('seoul'))).toMatchObject({
      robots: { index: false, follow: false },
    })
  })
  it.each([
    ['gwangju', '광주광역시 북구', '전남광주통합특별시 북구', '광주(전남광주통합특별시)'],
    ['jeonnam', '전라남도 목포시', '전남광주통합특별시 목포시', '전남(전남광주통합특별시)'],
  ])('keeps /region/%s for libraries stored under either name', async (slug, before, after, name) => {
    for (const regions of [[before, before, before], [after, after, after], [before, after, after]]) {
      mocks.directory.mockResolvedValue(
        buildRegionDirectory(
          regions.map((region, i) => ({ id: i + 1, name: `도서관 ${i}`, address: region, region }))
        )
      )
      const metadata = await generateMetadata(props(slug))
      expect(metadata.title).toBe(`${name} 공공도서관`)
      expect(metadata.alternates?.canonical).toBe(`https://www.near-book.com/region/${slug}`)
      expect(metadata.description).toContain(`${name} ${after.split(' ')[1]} 등의 공공도서관 3곳`)
      const html = renderToStaticMarkup(await RegionPage(props(slug)))
      expect(html).toContain(`${name} 공공도서관</h1>`)
      expect(html).toContain(`"name":"${name} 공공도서관"`)
      expect(renderToStaticMarkup(await RegionsPage())).toContain(`href="/region/${slug}"`)
    }
  })
})
