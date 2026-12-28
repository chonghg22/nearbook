/**
 * 인기 목록에서 같은 책의 권차(예: "엉덩이 탐정. 4", "흔한남매 :… . 12")를 하나로 묶는다.
 *
 * 정보나루 도서명은 권차를 "본제. 4, 부제" / "본제 :부제. 12" / "본제 3권"처럼 붙인다.
 * 권차 표시가 분명할 때만 떼어 내고, "82년생 김지영"·"1984"처럼 숫자로 시작하거나
 * 숫자가 단어 일부인 제목은 건드리지 않는다.
 */

const VOLUME_PATTERN =
  /^(.*?[^\s.,:;=\d])\s*(?:[.,:;]\s*|\s+)(?:제\s*)?(\d{1,3})(?:\s*(?:권|부|편|호))?(?=\s*(?:[.,:;=(]|$))/

export type VolumeInfo = { key: string; volume: number | null }

/** 본제만 남긴다: 대등서명(=…)과 부제(:…)를 뗀다. */
function mainTitle(title: string) {
  return title.split(/\s*[=:]/)[0] ?? title
}

function normalizeKey(title: string) {
  return mainTitle(title)
    .toLowerCase()
    .replace(/[\s.,:;·'"!?()[\]{}<>《》〈〉「」『』\-–—~]/g, '')
}

export function volumeInfo(title: string): VolumeInfo {
  const text = title.normalize('NFKC').trim()
  const match = text.match(VOLUME_PATTERN)
  if (match?.[1] && match[2]) {
    const key = normalizeKey(match[1])
    if (key.length >= 2) return { key, volume: Number(match[2]) }
  }
  return { key: normalizeKey(text) || text, volume: null }
}

export type GroupedBook<T> = T & {
  /** 묶인 권 수(자기 자신 포함). 1이면 묶이지 않은 책. */
  volumeCount: number
  /** 묶인 권차 번호(오름차순). 권차 표시가 없는 판은 빠진다. */
  volumes: number[]
}

/**
 * 순서를 유지하면서 같은 본제의 권차를 첫 번째(가장 순위가 높은) 항목으로 합친다.
 * 권차 표시가 없는 같은 제목(다른 판)도 함께 합친다.
 */
export function groupBookVolumes<T extends { title?: string | null }>(books: T[]): GroupedBook<T>[] {
  const groups = new Map<string, GroupedBook<T>>()
  const order: GroupedBook<T>[] = []
  books.forEach((book, index) => {
    const title = typeof book.title === 'string' ? book.title.trim() : ''
    if (!title) {
      order.push({ ...book, volumeCount: 1, volumes: [] })
      return
    }
    const { key, volume } = volumeInfo(title)
    const groupKey = key || `#${index}`
    const current = groups.get(groupKey)
    if (current) {
      current.volumeCount += 1
      if (volume !== null && !current.volumes.includes(volume)) current.volumes.push(volume)
      current.volumes.sort((a, b) => a - b)
      return
    }
    const grouped: GroupedBook<T> = { ...book, volumeCount: 1, volumes: volume === null ? [] : [volume] }
    groups.set(groupKey, grouped)
    order.push(grouped)
  })
  return order
}

/** "4권" 또는 "1·3·4권"처럼 묶인 권차를 짧게 적는다. */
export function describeVolumes(book: { volumeCount: number; volumes: number[] }) {
  if (book.volumeCount <= 1) return null
  if (book.volumes.length >= 2 && book.volumes.length === book.volumeCount && book.volumes.length <= 4) {
    return `${book.volumes.join('·')}권 함께 인기`
  }
  return `같은 시리즈 ${book.volumeCount}권 함께 인기`
}
