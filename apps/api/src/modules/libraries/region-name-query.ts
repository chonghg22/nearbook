import { MERGED_PROVINCE, changedRegionScope, type RegionRow } from '@nearbook/shared-types'

/**
 * "광주광역시립무등도서관"처럼 옛 지역 이름이 붙은 검색어를 지역과 나머지로 나눈다.
 * 도서관 이름이 "전남광주통합특별시 광주도서관 무등도서관"으로 바뀌어도 같은 곳이 나와야 한다.
 * 이름이 바뀐 시도(광주·전남·인천)로 시작하지 않으면 null이고 예전 이름 검색을 그대로 쓴다.
 */
export function regionNameQuery(query: string) {
  const text = query.trim().replace(/\s+/g, ' ')
  const match = new RegExp(`^(?:(${MERGED_PROVINCE}|광주광역시|전라남도|인천광역시)|(광주|전남|인천)(?= |$))(.*)$`).exec(text)
  if (!match) return null
  const area = (match[1] ?? match[2])!
  const [, district = '', tail = ''] = /^ ?(?:([가-힣]+[시군구])(?: |$))?(.*)$/.exec(match[3]!)!
  let rest = tail.trim().replace(/^(?:립|교육청)\s*/, '').replace(/^(?:광주|전남)도서관 (?=.)/, '')
  // 전라남도립도서관 → 전남도서관. "도서관"만 남기면 그 지역 전체가 나온다.
  if (rest === '도서관' && area !== MERGED_PROVINCE && !area.startsWith('인천')) rest = area.startsWith('광주') ? '광주도서관' : '전남도서관'
  const scope = changedRegionScope(area, district)!
  const typed = text.toLowerCase()
  const named = rest.toLowerCase()
  return {
    prefixes: scope.prefixes,
    rest,
    matches(row: RegionRow & { name: string }) {
      const name = row.name.toLowerCase()
      // 새 이름에는 "광주"와 "전남"이 모두 들어 있어서, 짧은 검색어는 그 부분을 빼고 본다.
      const own = typed.includes(MERGED_PROVINCE) ? name : name.split(MERGED_PROVINCE).join(' ')
      return own.includes(typed) || (scope.includes(row) && name.includes(named))
    },
  }
}
