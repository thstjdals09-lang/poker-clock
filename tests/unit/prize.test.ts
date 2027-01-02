import { describe, expect, it } from 'vitest'
import { PRIZE_LABEL_MAX, awardsLeft, cleanLabel, derivePrize, formatPrize, formatPrizeShort, labelLength, payLayout, payoutAmounts, payoutPreset, placeLabel, rankOverlays, sanitizeLabels, sanitizePayouts, trimLabel, type Award, type PrizeInput } from '../../src/engine/prize.ts'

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

describe('등수별 상금', () => {
  it('비율로 계산한 금액이 상금 목록이 된다 (전체 표기에는 단위, 좁은 칸에는 줄인 숫자)', () => {
    const v = prize({ entries: 20, buy_in: 50_000, prize_unit: 'P', payouts: [50, 30, 20] })
    expect(v.written).toBe(false)
    expect(v.awards).toEqual([
      { place: 1, text: '500,000P', short: '500K' },
      { place: 2, text: '300,000P', short: '300K' },
      { place: 3, text: '200,000P', short: '200K' },
    ])
  })
  it('직접 적은 상금이 있으면 그 글자를 그대로 쓰고 비율 계산은 쓰지 않는다 (프라이즈 풀이 없어도 나온다)', () => {
    const v = prize({ prize_labels: ['300만', '150만', '티켓 10장'], payouts: [60, 40] })
    expect(v.written).toBe(true)
    expect(v.pool).toBeNull()
    expect(v.places).toEqual([])
    expect(v.awards).toEqual([
      { place: 1, text: '300만', short: '300만' },
      { place: 2, text: '150만', short: '150만' },
      { place: 3, text: '티켓 10장', short: '티켓 10장' },
    ])
    expect(prize({ entries: 10, buy_in: 100, prize_labels: ['A'], payouts: [100] }).awards.map((a) => a.text)).toEqual(['A'])
  })
  it('상금도 비율도 없으면 빈 목록', () => {
    expect(prize({ entries: 10, buy_in: 100 }).awards).toEqual([])
    expect(prize({}).written).toBe(false)
  })
  it('상금 글자: 앞뒤 빈칸을 떼고 12자까지, 글자가 아니거나 빈 칸이 나오면 그 앞까지만', () => {
    expect(PRIZE_LABEL_MAX).toBe(12)
    expect(sanitizeLabels([' 1등 ', '2등'])).toEqual(['1등', '2등'])
    expect(sanitizeLabels(['a', '', 'c'])).toEqual(['a'])
    expect(sanitizeLabels(['a', 5, 'c'])).toEqual(['a'])
    expect(sanitizeLabels(['가'.repeat(30)])).toEqual(['가'.repeat(12)])
    // 전각 빈칸·폭 없는 빈칸만 있는 칸도 빈 칸이다 (서버도 같은 글자를 뗀다)
    expect(sanitizeLabels(['a', '\u3000\u200B\u00A0', 'c'])).toEqual(['a'])
    expect(trimLabel('\u3000 상금\t\u200B')).toBe('상금')
    // 붙여 넣은 글의 탭·줄바꿈은 빈칸으로 (서버는 제어 문자를 받지 않는다)
    expect(cleanLabel('300만\t원\n')).toBe('300만 원 ')
    // 이모지는 한 글자로 세고 중간에서 쪼개지 않는다
    expect(labelLength('🏆🏆')).toBe(2)
    expect(sanitizeLabels(['🏆'.repeat(14)])).toEqual(['🏆'.repeat(12)])
    expect(sanitizeLabels(Array(60).fill('x')).length).toBe(50)
    expect(sanitizeLabels('x')).toEqual([])
    expect(sanitizeLabels(null)).toEqual([])
  })
})

describe('현황판에 남기는 등수', () => {
  const seven = [1, 2, 3, 4, 5, 6, 7]
  const on = { tracking: true, regOpen: false }
  it('7등이 나오면 1~6등, 5등까지 나오면 1~4등만 남는다', () => {
    expect(awardsLeft(seven, 6, on)).toEqual([1, 2, 3, 4, 5, 6])
    expect(awardsLeft(seven, 4, on)).toEqual([1, 2, 3, 4])
    expect(awardsLeft(seven, 1, on)).toEqual([1])
  })
  it('남은 인원이 입상 자리보다 많거나 같으면 전부 보여 준다', () => {
    expect(awardsLeft(seven, 7, on)).toEqual(seven)
    expect(awardsLeft(seven, 30, on)).toEqual(seven)
  })
  it('탈락을 세지 않거나 엔트리를 세지 않는 게임은 전부 보여 준다', () => {
    expect(awardsLeft(seven, 3, { tracking: false, regOpen: false })).toEqual(seven)
    expect(awardsLeft(seven, null, on)).toEqual(seven)
  })
  it('레지가 열려 있는 동안은 줄이지 않는다 (리엔트리로 인원이 다시 늘 수 있다)', () => {
    expect(awardsLeft(seven, 3, { tracking: true, regOpen: true })).toEqual(seven)
  })
  it('모두 탈락으로 입력돼도 1등 칸은 남는다', () => {
    expect(awardsLeft(seven, 0, on)).toEqual([1])
    expect(awardsLeft([], 0, on)).toEqual([])
  })
})

describe('현황판 상금 줄의 칸 나누기', () => {
  const list = (n: number, text = '100') => Array.from({ length: n }, (_, i): Award => ({ place: i + 1, text, short: text }))
  it('여섯 칸까지는 한 줄, 넘으면 두 줄로 고르게 나눈다', () => {
    expect(payLayout([])).toEqual({ cells: [], cols: 0 })
    expect(payLayout(list(1)).cols).toBe(1)
    expect(payLayout(list(6)).cols).toBe(6)
    expect(payLayout(list(7)).cols).toBe(4)
    expect(payLayout(list(12)).cols).toBe(6)
    expect(payLayout(list(3)).cells).toEqual([{ id: '1', cap: '1st', value: '100' }, { id: '2', cap: '2nd', value: '100' }, { id: '3', cap: '3rd', value: '100' }])
  })
  it('열두 칸까지 보여 주고, 더 많으면 마지막 칸에 나머지 자리를 묶는다', () => {
    expect(payLayout(list(12)).cells.map((c) => c.id)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'])
    const thirteen = payLayout(list(13))
    expect(thirteen.cells.length).toBe(12)
    expect(thirteen.cells[10]).toEqual({ id: '11', cap: '11th', value: '100' })
    expect(thirteen.cells[11]).toEqual({ id: 'more', cap: '12th–13th', value: '+2' })
    const fifty = payLayout(list(50))
    expect(fifty.cells.length).toBe(12)
    expect(fifty.cells[11]).toEqual({ id: 'more', cap: '12th–50th', value: '+39' })
    expect(fifty.cols).toBe(6)
  })
  it('긴 글자가 있으면 한 줄에 네 칸까지만 놓는다 (잘리지 않게)', () => {
    const long = '가나다라마바사아자차카타'
    expect(payLayout(list(4, long)).cols).toBe(4)
    expect(payLayout(list(6, long)).cols).toBe(3)
    expect(payLayout(list(12, long)).cols).toBe(4)
    expect(payLayout([...list(5), { place: 6, text: long, short: long }]).cols).toBe(3)
    // 경계: 한글 다섯 자까지는 여섯 칸, 여섯 자부터는 네 칸
    expect(payLayout(list(12, '가나다라마')).cols).toBe(6)
    expect(payLayout(list(12, '가나다라마바')).cols).toBe(4)
    // 숫자·영문은 좁아서 열 글자쯤은 여섯 칸에 들어간다
    expect(payLayout(list(6, '1,000,000P')).cols).toBe(6)
    expect(payLayout(list(6, '티켓 10장')).cols).toBe(6)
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

describe('오버레이: 퍼센트와 순위', () => {
  it('개런티에서 모자라는 비율을 퍼센트로 (화면에는 금액 대신 이 값만 보여 준다)', () => {
    const v = prize({ entries: 12, buy_in: 50000, guarantee: 1_000_000 })
    expect(v.overlay).toBe(400_000)
    expect(v.overlayRatio).toBeCloseTo(0.4)
    expect(v.overlayPercent).toBe(40)
    expect(prize({ entries: 3, buy_in: 30000, guarantee: 500_000 })).toMatchObject({ overlay: 410_000, overlayPercent: 82 })
    expect(prize({ buy_in: 50000, guarantee: 1_000_000 })).toMatchObject({ overlayRatio: 1, overlayPercent: 100 })
  })
  it('조금이라도 모였으면 100% 로, 조금이라도 모자라면 0% 로 보이지 않는다', () => {
    // 1명만 온 큰 게임: 99.9% 모자라도 100% 가 아니라 99%
    expect(prize({ entries: 1, buy_in: 1000, guarantee: 1_000_000 }).overlayPercent).toBe(99)
    // 거의 다 채운 게임: 0.1% 모자라도 0% 가 아니라 1%
    expect(prize({ entries: 999, buy_in: 1000, guarantee: 1_000_000 }).overlayPercent).toBe(1)
    expect(prize({ entries: 1000, buy_in: 1000, guarantee: 1_000_000 }).overlayPercent).toBe(0)
  })
  it('오버레이가 없으면 0', () => {
    expect(prize({ entries: 30, buy_in: 50000, guarantee: 1_000_000 })).toMatchObject({ overlay: 0, overlayRatio: 0, overlayPercent: 0 })
    expect(prize({ entries: 5, guarantee: 1_000_000 })).toMatchObject({ overlay: 0, overlayPercent: 0 })
    expect(prize({ entries: 5, buy_in: 50000 })).toMatchObject({ overlay: 0, overlayPercent: 0 })
  })

  const game = (name: string, over: Partial<PrizeInput>) => ({ name, prize: prize(over) })
  const a = game('A', { entries: 12, buy_in: 50000, guarantee: 1_000_000 })      // 40%
  const b = game('B', { entries: 3, buy_in: 10000, guarantee: 300_000 })         // 90%
  const c = game('C', { entries: 15, buy_in: 100_000, guarantee: 2_000_000 })    // 25%
  const met = game('MET', { entries: 30, buy_in: 50000, guarantee: 1_000_000 })  // 오버레이 없음
  const names = (rows: { name: string; rank: number }[]) => rows.map((r) => `${r.rank}:${r.name}`)

  it('퍼센트가 큰 순서로 세우고, 오버레이가 없는 게임은 빠진다', () => {
    expect(names(rankOverlays([a, met, b, c]))).toEqual(['1:B', '2:A', '3:C'])
    expect(rankOverlays([])).toEqual([])
    expect(rankOverlays([met])).toEqual([])
  })
  it('보이는 퍼센트가 같으면 같은 순위다 (1 · 1 · 3), 같은 순위 안에서는 실제 비율이 큰 쪽이 앞', () => {
    const twin = game('A2', { entries: 12, buy_in: 50000, guarantee: 1_000_000 })
    expect(names(rankOverlays([a, c, twin]))).toEqual(['1:A', '1:A2', '3:C'])
    // 40.4% 와 39.6% 는 둘 다 40% 로 보인다: 같은 순위, 40.4% 가 앞
    const up = game('UP', { entries: 596, buy_in: 1000, guarantee: 1_000_000 })
    const down = game('DOWN', { entries: 604, buy_in: 1000, guarantee: 1_000_000 })
    expect([up.prize.overlayPercent, down.prize.overlayPercent]).toEqual([40, 40])
    expect(names(rankOverlays([down, c, up, b]))).toEqual(['1:B', '2:UP', '2:DOWN', '4:C'])
  })
  it('비율까지 같으면 넘겨준 기준으로 차례를 정한다 (순위는 그대로 공동)', () => {
    const empty = (name: string) => game(name, { entries: 0, buy_in: 50000, guarantee: 1_000_000 })   // 100%
    const [x, y, z] = [empty('X'), empty('Y'), empty('Z')]
    const byName = (p: { name: string }, q: { name: string }) => p.name.localeCompare(q.name)
    expect(names(rankOverlays([z, a, x, y], byName))).toEqual(['1:X', '1:Y', '1:Z', '4:A'])
    // 기준이 없으면 받은 차례 그대로
    expect(names(rankOverlays([z, a, x, y]))).toEqual(['1:Z', '1:X', '1:Y', '4:A'])
    // 퍼센트가 다르면 기준이 끼어들지 않는다
    expect(names(rankOverlays([a, b, c], () => -1))).toEqual(['1:B', '2:A', '3:C'])
  })
  it('받은 목록을 바꾸지 않고, 다른 값은 그대로 들고 나온다', () => {
    const list = [a, b, c]
    const ranked = rankOverlays(list)
    expect(list.map((x) => x.name)).toEqual(['A', 'B', 'C'])
    expect(ranked[0]).toMatchObject({ name: 'B', rank: 1 })
    expect(ranked[0].prize).toBe(b.prize)
  })
})
