import { describe, expect, it } from 'vitest'
import { REGIONS, regionDisplay, regionOf, regionSpellings } from '@nearbook/shared-types'
import { REGION_MAP, librariesInDistrict } from './region-districts'
import { districtLocation, regionLocation, restoreChoice } from './location-state'
import { buildRegionDirectory, regionDescription } from './seo/region-directory'
import { splitRegion } from './seo/region'

const GWANGJU = '광주(전남광주통합특별시)'
const JEONNAM = '전남(전남광주통합특별시)'
type Pair = [before: string, after: string, lat?: number, lng?: number]
const pairs: Pair[] = [
  ...Array.from({ length: 29 }, (_, i): Pair => {
    const gu = REGION_MAP['광주광역시']![i % 5]
    return [`광주광역시 ${gu}`, `전남광주통합특별시 ${gu}`]
  }),
  ...Array.from({ length: 57 }, (_, i): Pair => {
    const city = REGION_MAP['전라남도']![i % 22]
    return [`전라남도 ${city}`, `전남광주통합특별시 ${city}`]
  }),
  ['인천광역시 동구', '인천광역시 제물포구', 37.48, 126.63],
  ['인천광역시 중구', '인천광역시 제물포구', 37.47, 126.63],
  ['인천광역시 중구', '인천광역시 영종구', 37.49, 126.56],
  ['인천광역시 서구', '인천광역시 서해구', 37.566, 126.683],
  ['인천광역시 서구', '인천광역시 검단구', 37.585, 126.709],
  ...Array.from({ length: 11 }, (): Pair => ['경기도 광주시', '경기도 광주시']),
]
const stored = (pick: (index: number) => 0 | 1) =>
  pairs.map((pair, i) => ({
    id: i + 1,
    name: `도서관 ${i}`,
    region: pair[pick(i)],
    address: `${pair[pick(i)]} 시험로 ${i}`,
    lat: pair[2] ?? 35,
    lng: pair[3] ?? 127,
  }))

describe.each([
  ['old names', () => 0],
  ['new names', () => 1],
  ['a mix of both', (i: number) => i % 2],
] as [string, (index: number) => 0 | 1][])('regions from %s', (_, pick) => {
  const rows = stored(pick)
  const directory = buildRegionDirectory(rows)
  const page = (slug: string) => directory.find((entry) => entry.slug === slug)

  it('keeps both landing pages, their counts and the approved names', () => {
    expect(directory.map((entry) => [entry.slug, entry.name, entry.libraries.length])).toEqual([
      ['incheon', '인천광역시', 5],
      ['gwangju', GWANGJU, 29],
      ['gyeonggi', '경기도', 11],
      ['jeonnam', JEONNAM, 57],
    ])
    expect(page('gwangju')!.districts).toEqual(['광산구', '남구', '동구', '북구', '서구'])
    expect(page('jeonnam')!.districts).toHaveLength(22)
    expect(page('incheon')!.districts).toEqual(['검단구', '서해구', '영종구', '제물포구'])
    expect(regionDescription(page('gwangju')!)).toBe(
      `${GWANGJU} 광산구·남구·동구·북구 등의 공공도서관 29곳을 찾아보세요. 도서관별 주소와 이용 정보를 확인할 수 있습니다.`
    )
  })
  it.each([
    ['광주광역시', '북구', 6],
    ['전라남도', '목포시', 3],
    ['인천광역시', '제물포구', 2],
    ['인천광역시', '영종구', 1],
    ['인천광역시', '서해구', 1],
    ['인천광역시', '검단구', 1],
  ])('the picker finds %s %s', (sido, sigungu, expected) => {
    expect(librariesInDistrict(rows, sigungu, sido)).toHaveLength(expected)
  })
  it('every district in the picker list is a current one', () => {
    for (const row of rows) {
      const region = splitRegion(row.region, row)!
      expect(REGION_MAP[region.sido]).toContain(region.sigungu)
    }
  })
})

describe('districts are matched by whole words', () => {
  const rows = ['대구광역시 서구 1', '대구광역시 달서구 1', '경기도  수원시 장안구 1', '경기도 수원시 팔달구 1', '경기도 양주시 1', '경기도 남양주시 1', '대구광역시 동구 동구청로 1']
    .map((address) => ({ address }))
  it.each([['서구', 1], ['달서구', 1], ['동구', 1], ['양주시', 1], ['수원시', 2], ['수원시 장안구', 1], ['장안구', 1], ['중구', 0]])(
    '%s → %i', (sigungu, expected) => expect(librariesInDistrict(rows, sigungu)).toHaveLength(expected))
  it('never reads a Sejong road as a district', () => {
    for (const road of ['다솜3로', '보람로']) expect(splitRegion(`세종특별자치시 ${road}`)).toEqual({ sido: '세종특별자치시', label: '세종특별자치시' })
    expect(splitRegion('경상북도 ', { address: '경상북도  포항시 북구' })?.sigungu).toBe('포항시')
  })
})

describe('names shown and stored', () => {
  it('decides by the first word, so 광주시 in 경기도 is not 광주', () => {
    expect(regionOf('경기도 광주시')?.code).toBe('31')
    expect(regionOf('전남광주통합특별시 광산구')?.code).toBe('24')
    expect(regionOf('전남광주통합특별시 광양시')?.code).toBe('36')
    for (const text of ['-', '미분류', '', null, '전남광주통합특별시', '전남광주통합특별시 -']) expect(regionOf(text)).toBeNull()
  })
  it('has the seventeen provinces the picker lists', () => {
    expect(REGIONS.map((region) => region.name).sort()).toEqual(Object.keys(REGION_MAP).sort())
  })
  it('shows the approved names and leaves every other region as it is', () => {
    expect(regionDisplay('광주광역시 북구')).toBe(`${GWANGJU} 북구`)
    expect(regionDisplay('전남광주통합특별시 목포시')).toBe(`${JEONNAM} 목포시`)
    expect(regionDisplay('인천광역시 동구')).toBe('인천광역시 제물포구')
    for (const text of ['경기도 광주시', '서울특별시', '강원도 춘천시', '대구광역시 서구', '미분류']) expect(regionDisplay(text)).toBe(text)
  })
  it('treats either spelling as the same area', () => {
    expect(regionSpellings('광주광역시 북구')).toEqual(['광주광역시 북구', '전남광주통합특별시 북구'])
    expect(regionSpellings('인천광역시 서해구')).toEqual(['인천광역시 서해구', '인천광역시 서구'])
    expect(regionSpellings('경기도 광주시')).toEqual(['경기도 광주시'])
  })
})

describe('a neighbourhood saved before the renames', () => {
  const saved = (regionSlug: string, lat: number, lng: number) =>
    restoreChoice(JSON.stringify({ mode: 'region', regionSlug, lat, lng, label: '옛 이름' }))
  it.each([
    ['광주광역시/북구', 35.17, 126.9, '광주광역시/북구', `${GWANGJU} 북구`],
    ['전라남도/목포시', 34.8, 126.4, '전라남도/목포시', `${JEONNAM} 목포시`],
    ['인천광역시/동구', 37.48, 126.63, '인천광역시/제물포구', '인천광역시 제물포구'],
    ['인천광역시/중구', 37.47, 126.63, '인천광역시/제물포구', '인천광역시 제물포구'],
    ['인천광역시/중구', 37.49, 126.56, '인천광역시/영종구', '인천광역시 영종구'],
    ['인천광역시/서구', 37.54, 126.67, '인천광역시/서해구', '인천광역시 서해구'],
    ['인천광역시/서구', 37.6, 126.67, '인천광역시/검단구', '인천광역시 검단구'],
  ])('%s keeps its point (%f, %f)', (slug, lat, lng, regionSlug, label) => {
    const restored = saved(slug, lat, lng)
    expect(restored).toEqual({ mode: 'region', regionSlug, lat, lng, label })
    expect(restoreChoice(JSON.stringify(restored))).toEqual(restored)
  })
  it('keeps the older province slugs', () => {
    expect(regionLocation('gwangju')?.label).toBe(GWANGJU)
    expect(regionLocation('jeonnam')?.label).toBe(JEONNAM)
    expect(districtLocation('광주광역시', '목포시', { lat: 35, lng: 127 })).toBeNull()
  })
})
