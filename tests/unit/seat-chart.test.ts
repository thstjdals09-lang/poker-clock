// 좌석 배치 화면용 계산
import { describe, expect, it } from 'vitest'
import { freeSeats, imbalance, matchesName, parseNames, seatLabel, tableViews } from '../../src/data/seat-chart.ts'

describe('좌석표 계산', () => {
  const chart = { tables: 3, size: 4, closed: [3] }
  const players = [
    { name: '알파', table: 1, seat: 2 },
    { name: '브라보', table: 1, seat: 4 },
    { name: '찰리', table: 2, seat: 1 },
    { name: '대기', table: null, seat: null },
    { name: '범위 밖 테이블', table: 9, seat: 1 },
    { name: '범위 밖 자리', table: 2, seat: 7 },
  ]

  it('테이블마다 자리 차례로 늘어놓고, 자리가 없는 사람과 범위 밖은 뺀다', () => {
    const views = tableViews(chart, players)
    expect(views.map((v) => [v.no, v.closed, v.count])).toEqual([[1, false, 2], [2, false, 1], [3, true, 0]])
    expect(views[0].seats.map((p) => p?.name ?? null)).toEqual([null, '알파', null, '브라보'])
    expect(views[1].seats.map((p) => p?.name ?? null)).toEqual(['찰리', null, null, null])
  })

  it('테이블이 없으면 빈 목록', () => {
    expect(tableViews({ tables: 0, size: 9, closed: [] }, players)).toEqual([])
  })

  it('인원 차이와 빈 자리는 열린 테이블만 센다', () => {
    const views = tableViews(chart, players)
    expect(imbalance(views)).toBe(1)
    expect(freeSeats(views, chart.size)).toBe(5)
    expect(imbalance([{ closed: false, count: 7 }, { closed: true, count: 0 }])).toBe(0)
    expect(imbalance([{ closed: false, count: 7 }, { closed: false, count: 3 }, { closed: false, count: 5 }])).toBe(4)
    expect(imbalance([])).toBe(0)
    expect(freeSeats([], 9)).toBe(0)
  })
})

describe('명단 붙여 넣기', () => {
  it('줄바꿈·쉼표로 나누고 앞의 번호와 공백을 다듬는다', () => {
    expect(parseNames('1. 알파\n2) 브라보\n  찰리 ,델타\n\n 3 .  에코   킴 \n,,')).toEqual(['알파', '브라보', '찰리', '델타', '에코 킴'])
  })

  it('숫자로 된 이름은 그대로 둔다. 너무 긴 이름은 30자로 자른다', () => {
    expect(parseNames('777\n7 럭키')).toEqual(['777', '7 럭키'])
    expect(parseNames('가'.repeat(50))).toEqual(['가'.repeat(30)])
    expect(parseNames('   \n\t')).toEqual([])
  })
})

describe('이름으로 찾기', () => {
  it('대소문자와 공백을 무시하고 일부만 적어도 찾는다', () => {
    expect(matchesName('Poker King', 'pokerk')).toBe(true)
    expect(matchesName('포커 왕', '커왕')).toBe(true)
    expect(matchesName('포커왕', '홍길동')).toBe(false)
  })

  it('빈 검색어는 아무도 찾지 않는다', () => {
    expect(matchesName('포커왕', '')).toBe(false)
    expect(matchesName('포커왕', '   ')).toBe(false)
  })

  it('자리 이름', () => {
    expect(seatLabel(3, 5)).toBe('TABLE 3 · 5번')
  })
})
