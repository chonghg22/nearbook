import type { LibraryOperatingHours } from '@nearbook/shared-types'

export type LibraryMetaInput = {
  name: string
  address?: string | null
  operatingHours?: LibraryOperatingHours | null
  /** 신착도서 목록이 실제로 1권 이상 있는지. 불러오지 못했으면 false. */
  hasNewArrivals: boolean
}

const MAX_DESCRIPTION = 155

function clip(text: string, max: number) {
  const value = text.replace(/\s+/g, ' ').trim()
  return value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value
}

/**
 * 도서관 상세 title/description.
 * 화면에 실제로 있는 내용만 약속한다: 운영시간·휴관일·위치처럼 검색 의도와 맞는 정보를 앞에 두고
 * "신착도서"는 목록이 있을 때만 넣는다. 도서관별 인기 순위는 없으므로 약속하지 않는다.
 */
export function buildLibraryMeta(input: LibraryMetaInput): { title: string; description: string } {
  const hoursText = input.operatingHours?.text?.trim() || ''
  const closed = input.operatingHours?.closed?.trim() || ''

  const topics: string[] = []
  if (hoursText || closed) topics.push(hoursText && closed ? '운영시간·휴관일' : hoursText ? '운영시간' : '휴관일')
  else topics.push('위치·전화번호')
  if (input.hasNewArrivals) topics.push('신착도서')

  const facts = [
    hoursText ? `운영시간 ${clip(hoursText, 40)}` : '',
    closed ? `휴관일 ${clip(closed, 40)}` : '',
    input.address ? `위치 ${clip(input.address, 50)}` : '',
  ].filter(Boolean)

  const action = input.hasNewArrivals
    ? '새로 들어온 책을 확인하세요.'
    : '읽고 싶은 책을 검색해 소장 여부를 확인하세요.'

  const lead = `${input.name} ${facts.length ? `${facts.join(', ')}.` : '정보.'}`
  return {
    title: `${input.name} ${topics.join('·')}`,
    description: clip(`${lead} ${action}`, MAX_DESCRIPTION),
  }
}
