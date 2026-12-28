/**
 * 시도·시군구 이름 규칙. 2026-07-01 행정구역 개편의 옛 이름과 새 이름을 모두 읽는다.
 * - 광주광역시 + 전라남도 → 전남광주통합특별시. 시군구는 그대로라서 구면 광주, 시·군이면 전남이다.
 * - 인천 동구 → 제물포구, 중구 → 제물포구·영종구, 서구 → 서해구·검단구
 *
 * `name`은 주소, 저장된 동네, API 요청에 쓰는 고정된 값이다. 화면에는 `label`을 쓴다.
 */
export type Region = {
  slug: string
  name: string
  label: string
  /** 정보나루 지역 코드 */
  code: string
  names: readonly string[]
}
export type RegionRow = {
  region?: string | null
  address?: string | null
  lat?: number | null
  lng?: number | null
}

export const MERGED_PROVINCE = '전남광주통합특별시'

const region = (slug: string, code: string, name: string, others: string[], label = name): Region =>
  ({ slug, code, name, label, names: [name, ...others] })

export const REGIONS: readonly Region[] = [
  region('seoul', '11', '서울특별시', ['서울']),
  region('busan', '21', '부산광역시', ['부산']),
  region('daegu', '22', '대구광역시', ['대구']),
  region('incheon', '23', '인천광역시', ['인천']),
  region('gwangju', '24', '광주광역시', ['광주'], `광주(${MERGED_PROVINCE})`),
  region('daejeon', '25', '대전광역시', ['대전']),
  region('ulsan', '26', '울산광역시', ['울산']),
  region('sejong', '29', '세종특별자치시', ['세종']),
  region('gyeonggi', '31', '경기도', ['경기']),
  region('gangwon', '32', '강원특별자치도', ['강원도', '강원']),
  region('chungbuk', '33', '충청북도', ['충북']),
  region('chungnam', '34', '충청남도', ['충남']),
  region('jeonbuk', '35', '전북특별자치도', ['전라북도', '전북']),
  region('jeonnam', '36', '전라남도', ['전남'], `전남(${MERGED_PROVINCE})`),
  region('gyeongbuk', '37', '경상북도', ['경북']),
  region('gyeongnam', '38', '경상남도', ['경남']),
  region('jeju', '39', '제주특별자치도', ['제주도', '제주']),
]
const bySlug = (slug: string) => REGIONS.find((item) => item.slug === slug)!
const GWANGJU = bySlug('gwangju')
const JEONNAM = bySlug('jeonnam')
const CHANGED: readonly Region[] = [GWANGJU, JEONNAM, bySlug('incheon')]
const words = (text: string | null | undefined) => (text ?? '').trim().split(/\s+/).filter(Boolean)

/** 첫 낱말로 시도를 정한다. "경기도 광주시"는 경기도다. 알 수 없으면 null. */
export function regionOf(text: string | null | undefined): Region | null {
  const [first, second = ''] = words(text)
  if (!first) return null
  if (first === MERGED_PROVINCE) return /구$/.test(second) ? GWANGJU : /[시군]$/.test(second) ? JEONNAM : null
  return REGIONS.find((item) => item.names.includes(first)) ?? null
}

/** 도서관의 시도. region 칸이 비었거나 깨졌으면 주소로 정한다. */
export const regionOfRow = (row: RegionRow): Region | null => regionOf(row.region) ?? regionOf(row.address)

const hasDistricts = (item: Region) => item.slug !== 'sejong'

/**
 * 도서관의 시군구. region 칸에 없으면 주소에서 찾는다.
 * 세종은 시군구가 없어 그 자리에 도로 이름("다솜3로")이 온다. 도로를 시군구로 읽지 않는다.
 */
export function districtOfRow(row: RegionRow): string | null {
  for (const text of [row.region, row.address]) {
    const item = regionOf(text)
    const second = words(text)[1]
    if (item && hasDistricts(item) && second && /^[가-힣]{2,}$/.test(second)) return second
  }
  return null
}

/** 주소가 그 시군구인지 낱말로 맞춘다. "서구"는 강서구·달서구가 아니고, "수원시 장안구"나 "장안구"로도 찾는다. */
export function addressInDistrict(address: string | null | undefined, sigungu: string): boolean {
  const wanted = words(sigungu)
  const found = words(address)
  return [1, 2].some((start) => wanted.every((word, i) => found[start + i] === word))
}

/** 인천의 없어진 구 → 이어받은 구. 둘이면 남쪽·동쪽이 먼저다. */
const INCHEON_SUCCESSORS: ReadonlyMap<string, readonly string[]> = new Map([
  ['동구', ['제물포구']],
  ['중구', ['제물포구', '영종구']],
  ['서구', ['서해구', '검단구']],
])
// 영종구는 바다 건너 섬들이고, 검단구는 경인아라뱃길 북쪽이다.
const YEONGJONG_EAST_LNG = 126.59
const ARA_WATERWAY_LAT = 37.574

/** 지금의 시군구 이름. 둘로 나뉜 구인데 좌표가 없으면 후보를 모두 돌려준다. */
export function currentDistricts(
  item: Region, district: string, point?: { lat?: number | null; lng?: number | null },
): readonly string[] {
  const next = item.slug === 'incheon' ? INCHEON_SUCCESSORS.get(district) : undefined
  if (!next) return [district]
  if (next.length === 1) return next
  if (typeof point?.lat !== 'number' || typeof point.lng !== 'number') return next
  const second = district === '중구' ? point.lng < YEONGJONG_EAST_LNG : point.lat > ARA_WATERWAY_LAT
  return [next[second ? 1 : 0]!]
}

/**
 * 이름이 바뀐 시도(광주·전남·인천)만 해당한다. 그 밖의 지역은 null이고 예전 조회를 그대로 쓴다.
 * prefixes는 DB에서 넉넉히 읽을 region 앞부분, includes는 그중 실제로 그 지역인 행을 고르는 규칙이다.
 */
export function changedRegionScope(sido: string, sigungu = ''): {
  prefixes: string[]
  includes: (row: RegionRow) => boolean
} | null {
  const [first = '', ...rest] = words(sido)
  const district = sigungu.trim() || rest.join(' ')
  const targets = first === MERGED_PROVINCE ? [GWANGJU, JEONNAM]
    : CHANGED.filter((item) => item.names.includes(first))
  if (!targets.length) return null
  return {
    prefixes: [...targets.map((item) => item.name), ...(targets.includes(GWANGJU) || targets.includes(JEONNAM) ? [MERGED_PROVINCE] : [])],
    includes: (row) => {
      const item = regionOfRow(row)
      if (!item || !targets.includes(item)) return false
      if (!district) return true
      const wanted = currentDistricts(item, district)
      return words(row.address || row.region)
        .some((word) => currentDistricts(item, word, row).some((name) => wanted.includes(name)))
    },
  }
}

/** 화면에 보일 지역 이름. 이름이 바뀐 시도만 고치고 나머지는 받은 그대로 둔다. */
export function regionDisplay(text: string, point?: { lat?: number | null; lng?: number | null }): string {
  const item = regionOf(text)
  if (!item || !CHANGED.includes(item)) return text
  const [, district, ...rest] = words(text)
  if (!district) return item.label
  const current = currentDistricts(item, district, point)
  return [item.label, current.length === 1 ? current[0] : district, ...rest].join(' ')
}

/** "광주광역시 북구"처럼 저장된 지역과 같은 곳을 가리키는 region 값들. */
export function regionSpellings(text: string): string[] {
  const item = regionOf(text)
  const [, district] = words(text)
  if (!item || !district) return [text]
  const wanted = currentDistricts(item, district)
  const districts = [district, ...wanted, ...(item.slug === 'incheon'
    ? [...INCHEON_SUCCESSORS].filter(([, next]) => next.includes(district)).map(([old]) => old) : [])]
  const provinces = [item.name, ...(item === GWANGJU || item === JEONNAM ? [MERGED_PROVINCE] : [])]
  return [...new Set([text, ...provinces.flatMap((name) => districts.map((d) => `${name} ${d}`))])]
}
