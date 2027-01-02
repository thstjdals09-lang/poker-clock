// 디자인 미리보기에 쓰는 예시 클락. 실제 데이터가 아니라 화면 모양을 보여 주기 위한 것이다.
import type { ClockData, StoreBrief } from '../data/types'
import type { Segment } from '../engine/clock'
import { serverNow } from '../lib/server-time'

export const SCENES = [
  { id: 'running', label: '진행 중' },
  { id: 'warn', label: '마지막 1분' },
  { id: 'break', label: '브레이크' },
  { id: 'paused', label: '일시정지' },
  { id: 'scheduled', label: '시작 전' },
  { id: 'finished', label: '종료' },
] as const
export type SceneId = (typeof SCENES)[number]['id']

const TIMELINE: Segment[] = [
  { k: 'L', n: 1, sb: 100, bb: 200, ante: 0, d: 1200, note: '' },
  { k: 'L', n: 2, sb: 200, bb: 400, ante: 400, d: 1200, note: '' },
  { k: 'B', n: 1, d: 600, note: '컬러업', vid: null },
  { k: 'L', n: 3, sb: 300, bb: 600, ante: 600, d: 1200, note: '' },
  { k: 'L', n: 4, sb: 500, bb: 1000, ante: 1000, d: 1200, note: '' },
]

/** 장면에 맞는 예시 클락. 흐르는 장면은 만든 순간부터 실제로 시간이 흐른다. */
export function sampleClock(store: StoreBrief, scene: SceneId, name = 'MAIN EVENT'): ClockData {
  const now = serverNow()
  const at = {
    running: { status: 'running', seg_index: 1, seg_elapsed_ms: 455_000 },
    warn: { status: 'running', seg_index: 1, seg_elapsed_ms: 1_158_000 },
    break: { status: 'running', seg_index: 2, seg_elapsed_ms: 130_000 },
    paused: { status: 'paused', seg_index: 1, seg_elapsed_ms: 455_000 },
    scheduled: { status: 'scheduled', seg_index: 0, seg_elapsed_ms: 0 },
    finished: { status: 'finished', seg_index: 4, seg_elapsed_ms: 1_200_000 },
  }[scene] as Pick<ClockData, 'status' | 'seg_index' | 'seg_elapsed_ms'>
  return {
    id: '00000000-0000-4000-8000-000000000001',
    version: 1,
    meta_rev: 1,
    assets_rev: 1,
    ...at,
    anchor_ms: at.status === 'running' ? now : null,
    break_ms: 0,
    break_total_ms: 0,
    armed_ms: 0,
    started_ms: at.status === 'scheduled' ? null : now - 3_600_000,
    finished_ms: at.status === 'finished' ? now : null,
    start_ms: null,
    auto_start: false,
    timeline: TIMELINE,
    auto_advance: true,
    after_last: 'hold',
    store_id: store.id,
    tournament_id: '00000000-0000-4000-8000-000000000002',
    name,
    label: 'TABLE A',
    description: '',
    logo_path: null,
    event_date: null,
    entries: 64,
    starting_chips: 30000,
    busts: 22,
    addons: 0,
    addon_chips: null,
    buy_in: 50000,
    addon_price: null,
    // 개런티가 모인 금액(64 × 50,000)보다 커서 오버레이 칸도 미리보기에 나온다
    guarantee: 5000000,
    prize_unit: '',
    payouts: [50, 30, 20],
    reg_close_level: 3,
    reg_close_after_break: false,
    is_public: true,
    sort_order: 0,
    created_ms: now,
    store,
    structure_name: '예시',
    allow_manual: true,
  }
}
