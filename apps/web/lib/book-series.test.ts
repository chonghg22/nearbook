import { describe, expect, it } from 'vitest'
import { describeVolumes, groupBookVolumes, volumeInfo } from './book-series'

describe('volumeInfo', () => {
  it.each([
    ['엉덩이 탐정. 4, 엉덩이 탐정과 수수께끼의 이웃집 사람', '엉덩이탐정', 4],
    ['엉덩이 탐정. 10', '엉덩이탐정', 10],
    ['흔한남매 :흔한남매 코믹 시리즈. 12', '흔한남매', 12],
    ['그리스 로마 신화 = Greek Roman mythology. 20', '그리스로마신화', 20],
    ['검정고무신 3권', '검정고무신', 3],
    ['해리 포터와 마법사의 돌 1', '해리포터와마법사의돌', 1],
  ])('splits the volume from %s', (title, key, volume) => {
    expect(volumeInfo(title)).toEqual({ key, volume })
  })

  it.each(['82년생 김지영', '1984', '수학 1등급의 비밀', '어린이 과학동아 2026.12', '아몬드'])(
    'leaves titles without a clear volume marker alone: %s',
    (title) => {
      expect(volumeInfo(title).volume).toBeNull()
    },
  )
})

describe('groupBookVolumes', () => {
  const book = (isbn: string, title: string) => ({ isbn, title })

  it('keeps the highest-ranked volume and counts the rest, preserving order', () => {
    const grouped = groupBookVolumes([
      book('a', '엉덩이 탐정. 4, 수수께끼'),
      book('b', '흔한남매. 12'),
      book('c', '엉덩이 탐정. 1, 뿡뿡'),
      book('d', '아몬드'),
      book('e', '엉덩이 탐정. 3'),
      book('f', '흔한남매. 11'),
      book('g', '엉덩이 탐정. 2'),
    ])
    expect(grouped.map((item) => [item.isbn, item.volumeCount, item.volumes])).toEqual([
      ['a', 4, [1, 2, 3, 4]],
      ['b', 2, [11, 12]],
      ['d', 1, []],
    ])
  })

  it('merges editions with the same main title even without volume markers', () => {
    const grouped = groupBookVolumes([
      book('1', '나미야 잡화점의 기적 :히가시노 게이고 장편소설'),
      book('2', '나미야 잡화점의 기적'),
    ])
    expect(grouped).toHaveLength(1)
    expect(grouped[0]?.volumeCount).toBe(2)
  })

  it('does not merge different books or drop untitled rows', () => {
    const grouped = groupBookVolumes([book('1', '82년생 김지영'), book('2', '1984'), { isbn: '3', title: null }])
    expect(grouped.map((item) => item.isbn)).toEqual(['1', '2', '3'])
  })
})

describe('describeVolumes', () => {
  it('describes grouped volumes briefly', () => {
    expect(describeVolumes({ volumeCount: 1, volumes: [4] })).toBeNull()
    expect(describeVolumes({ volumeCount: 3, volumes: [1, 3, 4] })).toBe('1·3·4권 함께 인기')
    expect(describeVolumes({ volumeCount: 6, volumes: [1, 2, 3, 4, 5, 6] })).toBe('같은 시리즈 6권 함께 인기')
    expect(describeVolumes({ volumeCount: 2, volumes: [] })).toBe('같은 시리즈 2권 함께 인기')
  })
})
