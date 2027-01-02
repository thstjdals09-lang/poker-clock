// 디자인 설정의 정보 배치: 저장된 값 검증, 예전 스위치에서 옮기기, 정보 옮기기
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_INFO_LEFT, DEFAULT_INFO_RIGHT, INFO_IDS, TEMPLATE_IDS, infoHidden, infoSlot, moveInfo, sanitizeDesign, templateConfig,
  type InfoPlacement,
} from '../../src/design/config.ts'
import { placeSides, type SideItem } from '../../src/engine/info-layout.ts'

const base = (): InfoPlacement => ({ left: ['pool', 'prizes'], right: ['players', 'total', 'avg', 'break', 'reg'] })   // 오버레이는 숨겨 둔 배치

describe('정보 배치 기본값', () => {
  it('오른쪽 칸 위에서부터 인원 · 토탈 칩스 · 에버 칩스 · 다음 브레이크 · 레지 마감, 왼쪽 칸에 프라이즈 풀 · 오버레이 · 상금 목록', () => {
    expect(DEFAULT_INFO_RIGHT).toEqual(['players', 'total', 'avg', 'break', 'reg'])
    expect(DEFAULT_INFO_LEFT).toEqual(['pool', 'overlay', 'prizes'])
    expect([...DEFAULT_INFO_LEFT, ...DEFAULT_INFO_RIGHT].sort()).toEqual([...INFO_IDS].sort())
  })

  it('모든 템플릿이 같은 기본 자리를 쓰고, 템플릿 설정을 고쳐도 원본이 바뀌지 않는다', () => {
    for (const id of TEMPLATE_IDS) {
      const config = templateConfig(id)
      expect(config.infoLeft, id).toEqual(DEFAULT_INFO_LEFT)
      expect(config.infoRight, id).toEqual(DEFAULT_INFO_RIGHT)
      config.infoLeft.push('reg')
      config.infoRight.length = 0
      expect(templateConfig(id).infoLeft, id).toEqual(DEFAULT_INFO_LEFT)
      expect(templateConfig(id).infoRight, id).toEqual(DEFAULT_INFO_RIGHT)
    }
  })
})

describe('sanitizeDesign 의 정보 배치', () => {
  it('값이 없으면 기본 자리', () => {
    const d = sanitizeDesign({})
    expect(d.infoLeft).toEqual(DEFAULT_INFO_LEFT)
    expect(d.infoRight).toEqual(DEFAULT_INFO_RIGHT)
    expect(sanitizeDesign(null).infoRight).toEqual(DEFAULT_INFO_RIGHT)
  })

  it('저장된 목록을 그대로 쓰되, 모르는 이름·겹친 이름은 버린다 (같은 정보가 두 칸에 있으면 왼쪽 칸)', () => {
    const d = sanitizeDesign({ infoLeft: ['bogus', 'players', 'players', 7, null], infoRight: ['players', 'reg', 'reg', '<b>'] })
    expect(d.infoLeft).toEqual(['players'])
    expect(d.infoRight).toEqual(['reg'])
  })

  it('빈 목록은 비워 둔 것이다 (기본 자리로 되돌리지 않는다)', () => {
    expect(sanitizeDesign({ infoLeft: [], infoRight: [] })).toMatchObject({ infoLeft: [], infoRight: [] })
    expect(sanitizeDesign({ infoLeft: [], infoRight: ['pool'] })).toMatchObject({ infoLeft: [], infoRight: ['pool'] })
    // 한쪽만 있는 깨진 값: 없는 쪽은 빈 칸
    expect(sanitizeDesign({ infoRight: ['pool'] })).toMatchObject({ infoLeft: [], infoRight: ['pool'] })
    expect(sanitizeDesign({ infoLeft: 'players', infoRight: ['pool'] })).toMatchObject({ infoLeft: [], infoRight: ['pool'] })
  })

  it('적혀 있던 이름을 하나도 알아보지 못하면 비워 둔 것이 아니라 기본 자리로 둔다', () => {
    expect(sanitizeDesign({ infoLeft: ['bogus'], infoRight: [] })).toMatchObject({ infoLeft: DEFAULT_INFO_LEFT, infoRight: DEFAULT_INFO_RIGHT })
    expect(sanitizeDesign({ infoLeft: [1, null], infoRight: ['future-item'] })).toMatchObject({ infoLeft: DEFAULT_INFO_LEFT, infoRight: DEFAULT_INFO_RIGHT })
    // 하나라도 알아보면 그대로 쓴다
    expect(sanitizeDesign({ infoLeft: ['bogus'], infoRight: ['reg'] })).toMatchObject({ infoLeft: [], infoRight: ['reg'] })
  })

  it('예전 표시 항목 스위치로 저장된 디자인: 꺼 두었던 정보만 빠진다', () => {
    expect(sanitizeDesign({ showPrize: false })).toMatchObject({ infoLeft: [], infoRight: DEFAULT_INFO_RIGHT })
    expect(sanitizeDesign({ showInfo: false })).toMatchObject({ infoLeft: DEFAULT_INFO_LEFT, infoRight: ['break', 'reg'] })
    expect(sanitizeDesign({ showNextBreak: false, showReg: false })).toMatchObject({ infoLeft: DEFAULT_INFO_LEFT, infoRight: ['players', 'total', 'avg'] })
    expect(sanitizeDesign({ showNextBreak: true, showReg: true, showInfo: true, showPrize: true })).toMatchObject({ infoLeft: DEFAULT_INFO_LEFT, infoRight: DEFAULT_INFO_RIGHT })
    // 목록이 있으면 예전 스위치는 보지 않는다
    expect(sanitizeDesign({ showPrize: false, infoLeft: ['prizes'], infoRight: [] })).toMatchObject({ infoLeft: ['prizes'], infoRight: [] })
  })

  it('검증을 거친 값에는 예전 스위치가 남지 않고, 다시 검증해도 같다', () => {
    const d = sanitizeDesign({ showPrize: false, showInfo: false })
    expect(Object.keys(d)).not.toContain('showPrize')
    expect(Object.keys(d)).not.toContain('showInfo')
    expect(sanitizeDesign(JSON.parse(JSON.stringify(d)))).toEqual(d)
  })
})

describe('moveInfo', () => {
  it('같은 칸 안에서 위·아래로', () => {
    // 위로: 바로 앞 항목의 자리에
    expect(moveInfo(base(), 'total', 'right', 0).right).toEqual(['total', 'players', 'avg', 'break', 'reg'])
    // 아래로: 다음 항목의 뒤(옮기기 전 목록의 index + 2 앞)
    expect(moveInfo(base(), 'total', 'right', 3).right).toEqual(['players', 'avg', 'total', 'break', 'reg'])
    expect(moveInfo(base(), 'players', 'right', 5).right).toEqual(['total', 'avg', 'break', 'reg', 'players'])
    // 제자리
    expect(moveInfo(base(), 'total', 'right', 1)).toEqual(base())
    expect(moveInfo(base(), 'total', 'right', 2)).toEqual(base())
  })

  it('다른 칸으로: 자리를 주지 않으면 맨 끝, 주면 그 자리 앞', () => {
    expect(moveInfo(base(), 'pool', 'right')).toEqual({ left: ['prizes'], right: ['players', 'total', 'avg', 'break', 'reg', 'pool'] })
    expect(moveInfo(base(), 'reg', 'left', 0)).toEqual({ left: ['reg', 'pool', 'prizes'], right: ['players', 'total', 'avg', 'break'] })
    expect(moveInfo(base(), 'reg', 'left', 1).left).toEqual(['pool', 'reg', 'prizes'])
    // 범위를 벗어난 자리는 끝으로 맞춘다
    expect(moveInfo(base(), 'reg', 'left', 99).left).toEqual(['pool', 'prizes', 'reg'])
    expect(moveInfo(base(), 'reg', 'left', -5).left).toEqual(['reg', 'pool', 'prizes'])
    expect(moveInfo(base(), 'reg', 'left', Number.NaN).left).toEqual(['pool', 'prizes', 'reg'])
  })

  it('숨기고 다시 꺼내기', () => {
    const hidden = moveInfo(base(), 'total', 'off')
    expect(hidden.right).toEqual(['players', 'avg', 'break', 'reg'])
    expect(infoHidden(hidden)).toEqual(['total', 'overlay'])
    expect(infoSlot(hidden, 'total')).toBe('off')
    const back = moveInfo(hidden, 'total', 'left', 0)
    expect(back.left).toEqual(['total', 'pool', 'prizes'])
    expect(infoHidden(back)).toEqual(['overlay'])
    expect(infoSlot(back, 'total')).toBe('left')
  })

  it('원래 값을 바꾸지 않고, 어떤 정보도 두 번 놓이지 않는다', () => {
    const start = base()
    let now = start
    for (const [id, slot, index] of [['pool', 'right', 2], ['pool', 'right', 0], ['pool', 'left', 0], ['prizes', 'right', 9], ['avg', 'off', 0], ['avg', 'left', 1]] as const) {
      now = moveInfo(now, id, slot, index)
      const all = [...now.left, ...now.right, ...infoHidden(now)]
      expect([...all].sort()).toEqual([...INFO_IDS].sort())
    }
    expect(start).toEqual(base())
    expect(now).toEqual({ left: ['pool', 'avg'], right: ['players', 'total', 'break', 'reg', 'prizes'] })
  })
})

describe('placeSides: 양옆 칸에 놓기', () => {
  const chosen = { leftChosenEmpty: false, rightChosenEmpty: false, prizesLeft: true }
  type Item = SideItem<string>
  const L: Item[] = ['pool', 'overlay', 'pay']
  const R: Item[] = ['players', 'total', 'avg']

  it('양쪽에 놓을 것이 있으면 그대로, 상금 목록을 두는 칸을 뒤에 그린다', () => {
    expect(placeSides(L, R, chosen)).toEqual({ left: L, right: R, only: null, order: ['r', 'l'] })
    expect(placeSides(R, L, { ...chosen, prizesLeft: false })).toEqual({ left: R, right: L, only: null, order: ['l', 'r'] })
  })

  it('디자인에서 비워 둔 칸은 없는 칸이다: 한쪽만 쓴다', () => {
    expect(placeSides([], R, { ...chosen, leftChosenEmpty: true, prizesLeft: false })).toEqual({ left: [], right: R, only: 'r', order: ['r'] })
    expect(placeSides(L, [], { ...chosen, rightChosenEmpty: true })).toEqual({ left: L, right: [], only: 'l', order: ['l'] })
  })

  it('보여 줄 값이 없어서 빈 칸: 상금 목록과 같은 칸의 정보를 빈 칸으로 옮긴다 (종료 화면의 프라이즈 풀)', () => {
    // 게임이 끝나 오른쪽 칸의 정보가 모두 사라진 경우: 상금 목록은 왼쪽 그대로, 프라이즈 풀은 오른쪽으로
    expect(placeSides<string>(['pool', 'pay'], [], chosen)).toEqual({ left: ['pay'], right: ['pool'], only: null, order: ['r', 'l'] })
    expect(placeSides<string>([], ['players', 'pay', 'pool'], { ...chosen, prizesLeft: false })).toEqual({ left: ['players', 'pool'], right: ['pay'], only: null, order: ['l', 'r'] })
  })

  it('보여 줄 값이 없어서 빈 칸: 상금 목록이 없으면 정보의 앞쪽 절반이 왼쪽 (홀수면 왼쪽이 하나 더)', () => {
    expect(placeSides<string>([], ['a', 'b', 'c', 'd'], chosen)).toEqual({ left: ['a', 'b'], right: ['c', 'd'], only: null, order: ['l', 'r'] })
    expect(placeSides<string>([], ['a', 'b', 'c', 'd', 'e'], chosen)).toEqual({ left: ['a', 'b', 'c'], right: ['d', 'e'], only: null, order: ['l', 'r'] })
    // 왼쪽 칸에만 있던 경우도 같은 차례로 나눈다
    expect(placeSides<string>(['a', 'b', 'c'], [], chosen)).toEqual({ left: ['a', 'b'], right: ['c'], only: null, order: ['l', 'r'] })
  })

  it('옮길 것이 없으면 한쪽만 쓴다 (상금 목록뿐이거나 정보 하나뿐)', () => {
    expect(placeSides<string>(['pay'], [], chosen)).toEqual({ left: ['pay'], right: [], only: 'l', order: ['l'] })
    expect(placeSides<string>([], ['pay'], { ...chosen, prizesLeft: false })).toEqual({ left: [], right: ['pay'], only: 'r', order: ['r'] })
    expect(placeSides<string>([], ['a'], chosen)).toEqual({ left: [], right: ['a'], only: 'r', order: ['r'] })
  })

  it('양쪽 다 비면 그릴 칸이 없다', () => {
    expect(placeSides<string>([], [], chosen)).toEqual({ left: [], right: [], only: null, order: [] })
  })

  it('받은 목록을 바꾸지 않는다', () => {
    const left: Item[] = ['pool', 'pay']
    placeSides(left, [], chosen)
    expect(left).toEqual(['pool', 'pay'])
  })
})
