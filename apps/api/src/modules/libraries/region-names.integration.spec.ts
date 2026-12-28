// No application env files. Works in its own nearbook_region_test database, created next to the isolated
// localhost nearbook_account_test one, so it can run at the same time as the account suite.
jest.mock('@nearbook/db', () => {
  const url = process.env.NEARBOOK_ACCOUNT_TEST_DATABASE_URL
  if (!url) return { db: {} }
  const target = new URL(url)
  if (!['127.0.0.1', 'localhost'].includes(target.hostname) || target.pathname !== '/nearbook_account_test')
    throw new Error('Use isolated localhost nearbook_account_test only')
  target.pathname = '/nearbook_region_test'
  target.searchParams.set('client_min_messages', 'warning')
  process.env.DATABASE_URL = target.href
  return jest.requireActual('@nearbook/db')
})
import { createRequire } from 'module'
import { db } from '@nearbook/db'
import { ConfigService } from '@nestjs/config'
import { NotificationsService } from '../notifications/notifications.service'
import { LibrariesService } from './libraries.service'

const suite = process.env.NEARBOOK_ACCOUNT_TEST_DATABASE_URL ? describe : describe.skip
type Row = { id: number; name: string; address: string; lat: number; lng: number }

const JEONNAM = ['강진군','고흥군','곡성군','광양시','구례군','나주시','담양군','목포시','무안군','보성군','순천시',
  '신안군','여수시','영광군','영암군','완도군','장성군','장흥군','진도군','함평군','해남군','화순군']
const many = (count: number, district: (index: number) => string) => Array.from({ length: count }, (_, i) => district(i))
/** [옛 주소, 새 주소, 옛 이름, 새 이름, 위도, 경도]. 이름과 번지는 만든 값이다. */
type Pair = [string, string, string?, string?, number?, number?]
const pairs: Pair[] = [
  ...many(29, (i) => ['광산구', '남구', '동구', '북구', '서구'][i % 5]!)
    .map((d): Pair => [`광주광역시 ${d}`, `전남광주통합특별시 ${d}`, `광주 ${d} 마을도서관`, `전남광주통합특별시 ${d} 마을도서관`]),
  ...many(57, (i) => JEONNAM[i % 22]!)
    .map((d): Pair => [`전라남도 ${d}`, `전남광주통합특별시 ${d}`, `전라남도교육청${d}도서관`, `전남광주통합특별시교육청 ${d}도서관`]),
  ['인천광역시 동구', '인천광역시 제물포구', '화도 도서관', undefined, 37.48, 126.63],
  ['인천광역시 중구', '인천광역시 제물포구', '인천 중구 언덕도서관', '인천 제물포구 언덕도서관', 37.47, 126.63],
  ['인천광역시 중구', '인천광역시 영종구', '섬마을 도서관', undefined, 37.49, 126.56],
  ['인천광역시 서구', '인천광역시 서해구', '인천 서구 석남도서관', '석남도서관', 37.51, 126.68],
  ['인천광역시 서구', '인천광역시 서해구', '검암도서관', undefined, 37.566, 126.683],
  ['인천광역시 서구', '인천광역시 검단구', '인천 서구 검단도서관', '검단도서관', 37.6, 126.67],
  ['인천광역시 남동구', '인천광역시 남동구', '남동 도서관'],
  ...many(11, () => '경기도 광주시').map((d): Pair => [d, d, '경기 광주시 마을도서관']),
  ['대구광역시 서구', '대구광역시 서구', '대구 서구 도서관'],
  // 다른 이름 안에 들어 있는 시군구와 두 낱말 시군구
  ...['대구광역시 달서구', '대구광역시 달서구', '부산광역시 서구', '부산광역시 강서구', '경기도 양주시', '경기도 남양주시',
    '경기도 남양주시', '경기도 수원시 장안구', '경기도 수원시 팔달구', '경상북도 포항시 북구', '경상북도 포항시 남구',
    '서울특별시 중구', '서울특별시 강북구', '서울특별시 강남구'].map((d): Pair => [d, d, '낱말 도서관']),
]
const stored = (pick: (index: number) => 0 | 1): Row[] => pairs.map((pair, i) => ({
  id: 1000 + i, name: (pick(i) ? pair[3] : undefined) ?? pair[2]!, address: `${pair[pick(i)]} 시험로 ${i}`,
  lat: pair[4] ?? 35, lng: pair[5] ?? 127,
}))

suite('libraries before, during and after the 2026-07 administrative renames', () => {
  const rows = (query: string) => (db as unknown as { session: { client: { unsafe(q: string): Promise<any[]> } } }).session.client.unsafe(query)
  const upstream = { getLibrariesByBook: jest.fn(), getBookOwnership: jest.fn() }
  const service = new LibrariesService(upstream as never, {} as never)
  const count = async (sido: string, sigungu?: string) => (await service.findByRegionWithSigungu(sido, sigungu)).data.length
  const found = async (q: string) => (await service.search(q, 100)).data.map((row) => row.id).sort()

  beforeAll(async () => {
    const admin = createRequire(require.resolve('@nearbook/db'))('postgres')(process.env.NEARBOOK_ACCOUNT_TEST_DATABASE_URL)
    await admin.unsafe('DROP DATABASE IF EXISTS nearbook_region_test')
    await admin.unsafe('CREATE DATABASE nearbook_region_test')
    await admin.end()
    await rows(`CREATE SCHEMA nearbook;
      CREATE TABLE nearbook.libraries (id integer PRIMARY KEY, name text NOT NULL, address text NOT NULL, region text NOT NULL,
        lat double precision NOT NULL, lng double precision NOT NULL);
      CREATE TABLE nearbook.library_cards (user_id integer, library_id integer, is_default boolean)`)
  })
  afterAll(() => (db as unknown as { session: { client: { end(o: object): Promise<void> } } }).session.client.end({ timeout: 1 }))

  describe.each([
    ['old names', () => 0],
    ['new names', () => 1],
    ['a mix of both', (i: number) => i % 2],
  ] as [string, (index: number) => 0 | 1][])('%s', (_, pick) => {
    const data = stored(pick)
    beforeAll(async () => {
      const values = data.map((row) => `(${row.id}, '${row.name}', '${row.address}', '${row.address.split(' ').slice(0, 2).join(' ')}', ${row.lat}, ${row.lng})`)
      await rows(`TRUNCATE nearbook.libraries; INSERT INTO nearbook.libraries VALUES ${values.join(',')}`)
    })

    it.each([
      ['광주광역시', undefined, 29], ['전라남도', undefined, 57], ['전남광주통합특별시', undefined, 86],
      ['광주광역시', '북구', 6], ['전남광주통합특별시', '북구', 6], ['전라남도', '목포시', 3], ['전남광주통합특별시', '목포시', 3],
      ['광주광역시', '목포시', 0], ['인천광역시', undefined, 7],
      ['인천광역시', '제물포구', 2], ['인천광역시', '영종구', 1], ['인천광역시', '서해구', 2], ['인천광역시', '검단구', 1],
      ['인천광역시', '동구', 1 + 1], ['인천광역시', '중구', 3], ['인천광역시', '서구', 3], ['인천광역시', '남동구', 1],
      ['경기도', '광주시', 11], ['대구광역시', '서구', 1], ['대구광역시', '달서구', 2], ['대구광역시', undefined, 3],
      ['부산광역시', '서구', 1], ['부산광역시', '강서구', 1], ['경기도', '양주시', 1], ['경기도', '남양주시', 2],
      ['경기도', '수원시', 2], ['경기도', '수원시 장안구', 1], ['경기도', '장안구', 1], ['경기도', '수원시 권선구', 0],
      ['경상북도', '포항시 북구', 1], ['경상북도', '북구', 1], ['서울특별시', '중구', 1], ['서울특별시', '북구', 0], ['서울특별시', '남구', 0],
    ])('%s %s has %i libraries', async (sido, sigungu, expected) => {
      // 동구 is now part of 제물포구, which also holds a library that used to be in 중구.
      expect(await count(sido, sigungu)).toBe(expected)
    })
    it('lists by a full region name too', async () => {
      expect((await service.list(1, 100, '광주광역시')).data).toHaveLength(29)
      expect((await service.list(1, 100, '전라남도 목포시')).data).toHaveLength(3)
    })
    it.each([
      ['광주광역시 북구', '24'], ['전남광주통합특별시 북구', '24'], ['전라남도 목포시', '36'], ['전남광주통합특별시 목포시', '36'],
      ['경기도 광주시', '31'], ['인천광역시 서구', '23'], ['인천광역시 검단구', '23'],
    ])('asks the provider about %s with code %s', async (region, code) => {
      upstream.getLibrariesByBook.mockReset().mockResolvedValue([])
      upstream.getBookOwnership.mockResolvedValue({})
      jest.spyOn(service, 'findNear').mockResolvedValue([{ id: 1, region }] as never)
      await service.getNearbyHoldings(35, 127, '9788936434120')
      expect(upstream.getLibrariesByBook.mock.calls[0]?.[1]).toBe(code)
    })
    it.each([
      ['광주 북구 마을도서관', 6], ['전남광주통합특별시 북구 마을도서관', 6], ['광주광역시', 29], ['전라남도', 57], ['광주 북구', 6],
      ['전라남도교육청목포시도서관', 3], ['전남광주통합특별시교육청 목포시도서관', 3], ['목포시도서관', 3],
      ['인천 서구 검단도서관', 1], ['인천 중구 언덕도서관', 1],
      // 새 이름에는 "광주"가 들어 있지만 전남 도서관이 섞이면 안 된다. 경기도 광주시는 이름에 광주가 있다.
      ['광주', 29 + 11], ['전남', 57],
    ])('finds "%s" by name', async (q, expected) => {
      expect(await found(q)).toHaveLength(expected)
    })
    it('keeps a default library for a member stored with either name', async () => {
      const members = new NotificationsService({} as never, new ConfigService({}))
      for (const region of ['광주광역시 북구', '전남광주통합특별시 북구', '인천광역시 동구', '인천광역시 검단구'])
        expect(await members.getDefaultLibraryForUser(1, region)).toMatchObject({ libraryId: expect.any(Number) })
    })
  })
})
