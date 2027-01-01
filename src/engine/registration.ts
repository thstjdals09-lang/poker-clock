// 레지(참가 등록) 마감.
// 토너먼트에 "몇 레벨이 끝날 때 마감"을 정해 두면, 클락의 현재 위치에서 그 시점까지 남은 시간을 계산한다.
// 남은 시간 = 지금 단계의 남은 시간(+즉석 브레이크) + 마감 단계까지 사이 단계들의 길이. 일시정지하면 함께 멈춘다.
import type { ClockView, Segment } from './clock.ts'

export interface RegConfig {
  /** 이 번호의 레벨이 끝날 때 마감. null 이면 쓰지 않는다 */
  level: number | null
  /** 그 레벨 바로 뒤가 브레이크이면 브레이크가 끝날 때 마감 */
  afterBreak: boolean
}

export interface RegView {
  /** 마감 시점을 이루는 단계의 위치 (이 단계가 끝나면 마감) */
  closeIndex: number
  /** 마감 시점 이름: "LEVEL 8 종료" 또는 "BREAK 2 종료" */
  point: string
  closed: boolean
  /** 마감까지 남은 시간. 마감됐으면 0 */
  remainingMs: number
}

/** 스트럭쳐에 그 레벨이 없으면 null (표시하지 않는다) */
export function deriveRegistration(timeline: Segment[], v: ClockView, cfg: RegConfig): RegView | null {
  if (cfg.level === null || !Number.isInteger(cfg.level) || cfg.level < 1) return null
  const levelIndex = timeline.findIndex((s) => s.k === 'L' && s.n === cfg.level)
  if (levelIndex < 0) return null
  const after = timeline[levelIndex + 1]
  const throughBreak = cfg.afterBreak && after !== undefined && after.k === 'B'
  const closeIndex = throughBreak ? levelIndex + 1 : levelIndex
  const point = throughBreak ? `BREAK ${after.n} 종료` : `LEVEL ${cfg.level} 종료`
  const closed = { closeIndex, point, closed: true, remainingMs: 0 }

  if (v.status === 'finished' || v.ended) return closed
  const between = (from: number) => {
    let sum = 0
    for (let i = from; i <= closeIndex; i++) sum += timeline[i].d * 1000
    return sum
  }
  // 시작 전: 처음부터 마감 단계까지의 길이
  if (v.status === 'scheduled') return { closeIndex, point, closed: false, remainingMs: between(0) }
  if (v.index > closeIndex) return closed

  // 지금 단계의 남은 시간. 즉석 브레이크 중이면 브레이크의 남은 시간이 먼저 흐르고 멈춰 있던 레벨이 이어진다.
  const current = v.segRemainingMs + (v.adhocBreak ? v.remainingMs : 0)
  const remainingMs = Math.max(0, current) + between(v.index + 1)
  // 마감 단계의 끝에서 운영자를 기다리는 중(자동 진행 끔)이면 시간은 다 된 것이다
  if (remainingMs <= 0) return closed
  return { closeIndex, point, closed: false, remainingMs }
}
