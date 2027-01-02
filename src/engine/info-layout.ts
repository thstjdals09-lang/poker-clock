// 클락의 양옆 칸에 무엇을 놓을지 정한다 (가운데 배치 · 시간 집중 · 블라인드 집중).
// 디자인이 정한 자리(infoLeft · infoRight)에서 이 게임에 보여 줄 것만 남긴 목록을 받아, 빈 칸을 어떻게 할지 정한다.

/** 옆 칸에 놓이는 것: 정보 한 칸(T) 또는 상금 목록('pay') */
export type SideItem<T> = T | 'pay'

export interface SidePlan<T> {
  left: SideItem<T>[]
  right: SideItem<T>[]
  /** 한쪽 칸만 쓰는 경우 그 칸 (다른 쪽 칸 없이 가운데가 넓어진다) */
  only: 'l' | 'r' | null
  /** 그리는 차례 (세로 화면에서 이 차례로 쌓인다): 상금 목록을 두는 칸이 뒤 */
  order: ('l' | 'r')[]
}

export interface SideOptions {
  /** 디자인에서 왼쪽 칸을 비워 두었는가 (아무 정보도 놓지 않았다) */
  leftChosenEmpty: boolean
  rightChosenEmpty: boolean
  /** 디자인에서 상금 목록을 왼쪽 칸에 두었는가 (이 게임에 상금 목록이 없어도) */
  prizesLeft: boolean
}

/**
 * - 양쪽에 놓을 것이 있으면 그대로.
 * - 한쪽이 비었는데 디자인에서 일부러 비운 칸이면 그 칸 없이 한쪽만 쓴다.
 * - 이 게임에 보여 줄 값이 없어서 빈 칸이면 다른 칸의 것으로 채운다:
 *   상금 목록이 있으면 같은 칸의 정보를 모두 빈 칸으로 옮겨 상금 목록과 마주 보게 하고,
 *   상금 목록이 없으면 정보의 앞쪽 절반을 왼쪽, 나머지를 오른쪽에 놓는다 (이때는 왼쪽부터 그린다).
 *   옮길 것이 없으면(상금 목록뿐이거나 정보 하나뿐) 한쪽만 쓴다.
 */
export function placeSides<T>(left: SideItem<T>[], right: SideItem<T>[], opts: SideOptions): SidePlan<T> {
  const byPrizes: ('l' | 'r')[] = opts.prizesLeft ? ['r', 'l'] : ['l', 'r']
  if (left.length > 0 && right.length > 0) return { left, right, only: null, order: byPrizes }
  if (left.length === 0 && right.length === 0) return { left, right, only: null, order: [] }

  const leftEmpty = left.length === 0
  const full = leftEmpty ? right : left
  const one = (): SidePlan<T> => ({ left, right, only: leftEmpty ? 'r' : 'l', order: [leftEmpty ? 'r' : 'l'] })
  if (leftEmpty ? opts.leftChosenEmpty : opts.rightChosenEmpty) return one()

  const cells = full.filter((item): item is T => item !== 'pay')
  const hasPay = cells.length < full.length
  if (hasPay && cells.length > 0) {
    // 상금 목록은 제자리에, 정보는 빈 칸으로
    return leftEmpty
      ? { left: cells, right: ['pay'], only: null, order: ['l', 'r'] }
      : { left: ['pay'], right: cells, only: null, order: ['r', 'l'] }
  }
  if (!hasPay && cells.length > 1) {
    const half = Math.ceil(cells.length / 2)
    return { left: cells.slice(0, half), right: cells.slice(half), only: null, order: ['l', 'r'] }
  }
  return one()
}
