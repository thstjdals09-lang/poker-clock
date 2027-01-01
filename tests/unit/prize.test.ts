import { describe, expect, it } from 'vitest'
import { derivePrize, formatPrize, formatPrizeShort, payoutAmounts, payoutPreset, placeLabel, sanitizePayouts, type PrizeInput } from '../../src/engine/prize.ts'

const base: PrizeInput = {
  entries: null, busts: 0, addons: 0, starting_chips: null, addon_chips: null,
  buy_in: null, addon_price: null, guarantee: null, prize_unit: '', payouts: [],
}
const prize = (over: Partial<PrizeInput>) => derivePrize({ ...base, ...over })

describe('derivePrize: 인원과 칩', () => {
  it('엔트리를 세지 않는 게임은 아무것도 계산하지 않는다', () => {
    expect(prize({})).toMatchObject({ left: null, totalChips: null, avgStack: null, collected: null, pool: null, overlay: 0, places: [] })
  })
  it('남은 인원 = 엔트리 − 탈락, 평균 스택 = 전체 칩 ÷ 남은 인원', () => {
    const v = prize({ entries: 40, busts: 15, starting_chips: 30000 })
    expect(v).toMatchObject({ left: 25, tracking: true, totalChips: 1_200_000, avgStack: 48000 })
  })
  it('애드온 칩은 전체 칩에 더한다', () => {
    const v = prize({ entries: 10, starting_chips: 20000, addons: 4, addon_chips: 10000 })
    expect(v.totalChips).toBe(240_000)
    expect(v.avgStack).toBe(24000)
    expect(v.tracking).toBe(false)
  })
  it('모두 탈락했거나 엔트리가 0이면 평균 스택이 없다', () => {
    expect(prize({ entries: 3, busts: 3, starting_chips: 1000 }).avgStack).toBeNull()
    expect(prize({ entries: 0, starting_chips: 1000 }).totalChips).toBeNull()
  })
  it('탈락이 엔트리보다 많게 와도 남은 인원이 음수가 되지 않는다', () => {
    expect(prize({ entries: 5, busts: 9 }).left).toBe(0)
  })
})

describe('derivePrize: 프라이즈와 오버레이', () => {
  it('모인 금액 = 엔트리 × 바이인 + 애드온 × 애드온 금액', () => {
    const v = prize({ entries: 30, buy_in: 50000, addons: 10, addon_price: 20000 })
    expect(v).toMatchObject({ collected: 1_700_000, pool: 1_700_000, overlay: 0, guaranteeMet: false })
  })
  it('개런티에 못 미치면 풀은 개런티이고 모자란 만큼이 오버레이다', () => {
    const v = prize({ entries: 12, buy_in: 50000, guarantee: 1_000_000 })
    expect(v).toMatchObject({ collected: 600_000, pool: 1_000_000, overlay: 400_000, guaranteeMet: false })
  })
  it('개런티를 넘으면 오버레이가 없고 풀은 모인 금액이다', () => {
    const v = prize({ entries: 30, buy_in: 50000, guarantee: 1_000_000 })
    expect(v).toMatchObject({ pool: 1_500_000, overlay: 0, guaranteeMet: true })
  })
  it('엔트리가 아직 없으면 개런티 전부가 오버레이다', () => {
    expect(prize({ buy_in: 50000, guarantee: 1_000_000 })).toMatchObject({ collected: 0, pool: 1_000_000, overlay: 1_000_000 })
  })
  it('바이인을 넣지 않으면 개런티만 보여 주고 오버레이는 계산하지 않는다', () => {
    expect(prize({ entries: 5, guarantee: 1_000_000 })).toMatchObject({ collected: null, pool: 1_000_000, overlay: 0, guaranteeMet: false })
  })
  it('바이인도 개런티도 0이면 풀이 없다', () => {
    expect(prize({ entries: 5, buy_in: 0 }).pool).toBeNull()
  })
  it('단위는 앞뒤 공백을 떼어 그대로 돌려준다', () => {
    expect(prize({ prize_unit: ' P ' }).unit).toBe('P')
  })
})

describe('입상 금액', () => {
  it('비율대로 나누고, 버린 끝수는 1등에게 준다 (합이 풀과 같다)', () => {
    const places = payoutAmounts(1_000_001, [50, 30, 20])
    expect(places.map((p) => p.amount)).toEqual([500_001, 300_000, 200_000])
    expect(places.reduce((a, p) => a + p.amount, 0)).toBe(1_000_001)
  })
  it('비율의 합이 100 이 아니면 끝수를 옮기지 않는다', () => {
    expect(payoutAmounts(1000, [50, 30]).map((p) => p.amount)).toEqual([500, 300])
  })
  it('풀이 없거나 비율이 없으면 빈 목록', () => {
    expect(payoutAmounts(0, [50, 50])).toEqual([])
    expect(payoutAmounts(1000, [])).toEqual([])
    expect(prize({ entries: 10, buy_in: 100, payouts: [60, 40] }).places.map((p) => p.amount)).toEqual([600, 400])
  })
  it('기본 비율은 1~10명 모두 합이 100 이고 뒤로 갈수록 작아진다', () => {
    for (let n = 1; n <= 10; n++) {
      const list = payoutPreset(n)
      expect(list.length).toBe(n)
      expect(list.reduce((a, b) => a + b, 0)).toBeCloseTo(100, 6)
      expect([...list].sort((a, b) => b - a)).toEqual(list)
    }
    expect(payoutPreset(99).length).toBe(10)
  })
  it('잘못된 값은 버린다', () => {
    expect(sanitizePayouts([50, '30', -1, 0, 101, Number.NaN, 20])).toEqual([50, 20])
    expect(sanitizePayouts('x')).toEqual([])
  })
})

describe('표기', () => {
  it('금액과 단위', () => {
    expect(formatPrize(1_500_000, 'P')).toBe('1,500,000P')
    expect(formatPrizeShort(1_500_000)).toBe('1.5M')
    expect(formatPrizeShort(300_000, 'P')).toBe('300K P')
    expect(formatPrizeShort(1_234_567)).toBe('1.23M')
    expect(formatPrizeShort(9_500)).toBe('9,500')
  })
  it('등수', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101].map(placeLabel)).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '101st'])
  })
})
