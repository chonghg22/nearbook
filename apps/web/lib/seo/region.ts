import { currentDistricts, districtOfRow, regionOf } from '@nearbook/shared-types'

/**
 * 도서관 지역 문자열 파싱.
 *
 * `libraries.region`은 "서울특별시 노원구"처럼 시도와 시군구가 한 문자열로 붙어 있고,
 * `"-"`나 `"경상북도 "`(시군구 없음) 같은 오염 값도 섞여 있다.
 * 옛 행정구역 이름과 새 이름은 같은 지역으로 읽는다. sido는 조회에, label은 화면에 쓴다.
 * 지역 기반 화면과 링크는 반드시 이 함수를 거쳐 오염 값을 걸러낸다.
 */

export type SplitRegion = {
  sido: string
  label: string
  sigungu?: string
}

/** 좌표가 없으면 둘로 나뉜 구(인천 서구·중구)는 옛 이름으로 남는다. 세종은 sigungu가 없다. */
export function splitRegion(
  region: unknown,
  row?: { address?: string | null; lat?: number | null; lng?: number | null },
): SplitRegion | null {
  if (typeof region !== 'string') return null

  const parts = region.trim().split(/\s+/).filter(Boolean)
  const sido = parts[0]

  // "-" 처럼 행정구역으로 볼 수 없는 값은 버린다.
  if (!sido || !/^[가-힣]{2,}$/.test(sido)) return null

  const known = regionOf(region)
  // 통합 이름만 광주·전남으로 나누고, 나머지는 저장된 이름 그대로 조회한다.
  const names = {
    sido: known && !known.names.includes(sido) ? known.name : sido,
    label: known?.label ?? sido,
  }
  const sigungu = known ? districtOfRow({ region, address: row?.address ?? null }) : parts[1]
  if (!sigungu || !/^[가-힣]{2,}$/.test(sigungu)) return names

  const current = known ? currentDistricts(known, sigungu, row) : [sigungu]
  return { ...names, sigungu: current.length === 1 ? current[0]! : sigungu }
}
