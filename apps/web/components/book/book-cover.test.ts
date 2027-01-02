import { describe, expect, it } from 'vitest'
import nextConfig from '../../next.config'
import { secureCoverUrl } from './book-cover'

describe('book covers', () => {
  it('are never copied through our own image optimizer', () => {
    expect(nextConfig.images).toEqual({ unoptimized: true })
  })

  it('loads provider http addresses over https and leaves the rest alone', () => {
    expect(secureCoverUrl('http://image.aladin.co.kr/a.jpg')).toBe('https://image.aladin.co.kr/a.jpg')
    const pstatic = 'https://bookthumb-phinf.pstatic.net/cover/a.jpg?type=m1&udate=20180609'
    expect(secureCoverUrl(pstatic)).toBe(pstatic)
  })
})
