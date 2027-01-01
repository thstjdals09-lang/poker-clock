import { describe, expect, it } from 'vitest'
import { regionList, regionOf } from '../../src/engine/region.ts'

describe('regionOf', () => {
  it('시·도 이름을 짧게 맞추고 시·군·구를 함께 돌려준다', () => {
    expect(regionOf('서울특별시 강남구 테헤란로 1')).toEqual({ sido: '서울', sigungu: '강남구' })
    expect(regionOf('서울 강남구 테헤란로 1, 3층')).toEqual({ sido: '서울', sigungu: '강남구' })
    expect(regionOf('경기도 안산시 단원구 고잔로 1')).toEqual({ sido: '경기', sigungu: '안산시' })
    expect(regionOf('  충청북도 청주시 ')).toEqual({ sido: '충북', sigungu: '청주시' })
    expect(regionOf('전북특별자치도 전주시')).toEqual({ sido: '전북', sigungu: '전주시' })
    expect(regionOf('제주 애월읍')).toEqual({ sido: '제주', sigungu: '' })
  })
  it('시·도로 시작하지 않으면 알 수 없다', () => {
    expect(regionOf('')).toBeNull()
    expect(regionOf('테헤란로 1')).toBeNull()
    expect(regionOf('강남구 테헤란로')).toBeNull()
  })
})

describe('regionList', () => {
  it('매장이 많은 지역부터, 같으면 가나다순', () => {
    expect(regionList(['서울 강남구', '경기도 안산시', '서울특별시 마포구', '부산 해운대구', '주소 없음', ''])).toEqual([
      { sido: '서울', count: 2 }, { sido: '경기', count: 1 }, { sido: '부산', count: 1 },
    ])
  })
})
