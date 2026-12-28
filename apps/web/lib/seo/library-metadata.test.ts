import { describe, expect, it } from 'vitest'
import { buildLibraryMeta } from './library-metadata'

const base = {
  name: '이천시립도서관',
  address: '경기도 이천시 설봉로81번길 50',
  operatingHours: { text: '08:00 ~ 23:00', closed: '매주 월요일 / 법정공휴일' },
}

describe('buildLibraryMeta', () => {
  it('does not promise a new-arrival list when it is empty', () => {
    const meta = buildLibraryMeta({ ...base, hasPopular: false, hasNewArrivals: false })
    expect(meta.title).toBe('이천시립도서관 운영시간·휴관일')
    expect(meta.title).not.toMatch(/인기|신착/)
    expect(meta.description).toBe(
      '이천시립도서관 운영시간 08:00 ~ 23:00, 휴관일 매주 월요일 / 법정공휴일, 위치 경기도 이천시 설봉로81번길 50. 읽고 싶은 책을 검색해 소장 여부를 확인하세요.',
    )
    expect(meta.description).not.toMatch(/인기|신착|새로 들어온/)
  })

  it('mentions the popularity ranking only when a verified one exists', () => {
    const popularOnly = buildLibraryMeta({ ...base, hasPopular: true, hasNewArrivals: false })
    expect(popularOnly.title).toBe('이천시립도서관 운영시간·휴관일·인기도서')
    expect(popularOnly.description).toMatch(/많이 빌려 간 인기도서를 확인하세요\.$/)
    const both = buildLibraryMeta({ ...base, hasPopular: true, hasNewArrivals: true })
    expect(both.title).toBe('이천시립도서관 운영시간·휴관일·인기도서·신착도서')
    expect(both.description).toMatch(/인기도서와 새로 들어온 책을 확인하세요\.$/)
  })

  it('mentions new arrivals alone without promising a popularity ranking', () => {
    const meta = buildLibraryMeta({ ...base, hasPopular: false, hasNewArrivals: true })
    expect(meta.title).toBe('이천시립도서관 운영시간·휴관일·신착도서')
    expect(meta.description).toMatch(/새로 들어온 책을 확인하세요\.$/)
    expect(`${meta.title} ${meta.description}`).not.toMatch(/인기|많이 빌려/)
  })

  it('falls back to location wording without hours and keeps descriptions short', () => {
    const meta = buildLibraryMeta({
      name: '작은도서관',
      address: '가'.repeat(200),
      operatingHours: null,
      hasPopular: false, hasNewArrivals: false,
    })
    expect(meta.title).toBe('작은도서관 위치')
    expect(meta.description.length).toBeLessThanOrEqual(155)

    const closedOnly = buildLibraryMeta({ ...base, operatingHours: { text: null, closed: '매주 월요일' }, hasPopular: false, hasNewArrivals: false })
    expect(closedOnly.title).toBe('이천시립도서관 휴관일')
  })

  it('names only the contact details the library really has', () => {
    const title = (address: string | null, phone: string | null) => buildLibraryMeta({
      name: '작은도서관', address, phone, operatingHours: null, hasPopular: false, hasNewArrivals: false,
    }).title
    expect(title('서울특별시 중구', '02-000-0000')).toBe('작은도서관 위치·전화번호')
    expect(title('서울특별시 중구', null)).toBe('작은도서관 위치')
    expect(title('서울특별시 중구', ' ')).toBe('작은도서관 위치')
    expect(title(null, '02-000-0000')).toBe('작은도서관 전화번호')
    expect(title(null, null)).toBe('작은도서관')
  })
})
