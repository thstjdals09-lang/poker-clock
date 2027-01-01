// 서버가 내려주는 데이터의 모양 (supabase/migrations 의 app.clock_json 등과 맞춘다).
import type { ClockState } from '../engine/clock.ts'

export interface StoreBrief {
  id: string
  name: string
  slug: string
  logo_path: string | null
}

export interface PublicStore extends StoreBrief {
  description: string
  address: string
  assets_rev: number
}

export interface VideoInfo {
  id: string
  title: string
  source: 'youtube' | 'upload'
  youtube_id: string | null
  path: string | null
  thumb: string | null
}

/** 토너먼트의 브레이크 영상 설정 (tournaments.break_video) */
export interface BreakVideoSetting {
  /** none: 영상 없음 / single: 첫 영상만 / sequence: 브레이크마다 차례로 / random: 브레이크마다 무작위 */
  mode: 'none' | 'single' | 'sequence' | 'random'
  ids: string[]
  /** 영상이 끝나면 처음부터 다시 (끄면 끝난 뒤 클락 화면으로 돌아간다) */
  loop: boolean
  /** 브레이크가 시작되면 자동으로 재생 */
  autoplay: boolean
  /** 소리를 켠 채로 시작 (브라우저가 막으면 소리 없이 시작한다) */
  sound: boolean
}

/** 클락 상태 (실시간 신호를 받았을 때 다시 읽는 작은 묶음) */
export interface ClockStateRow {
  id: string
  version: number
  meta_rev: number
  assets_rev: number
  status: ClockState['status']
  seg_index: number
  seg_elapsed_ms: number
  anchor_ms: number | null
  break_ms: number
  break_total_ms: number
  armed_ms: number
  started_ms: number | null
  finished_ms: number | null
  start_ms: number | null
  auto_start: boolean
}

/** 클락 하나의 전체 정보 */
export interface ClockData extends ClockState, ClockStateRow {
  store_id: string
  tournament_id: string
  name: string
  label: string
  description: string
  logo_path: string | null
  event_date: string | null
  entries: number | null
  starting_chips: number | null
  /** 레지 마감: 이 번호의 레벨이 끝날 때. null 이면 표시하지 않는다 */
  reg_close_level: number | null
  /** 그 레벨 바로 뒤가 브레이크이면 브레이크가 끝날 때까지 받는다 */
  reg_close_after_break: boolean
  is_public: boolean
  sort_order: number
  created_ms: number
  store: StoreBrief
  structure_name: string
  allow_manual: boolean
  // 상세 화면에서만 온다
  design?: unknown
  break_video?: unknown
  videos?: VideoInfo[]
  // 운영 화면에서만 온다
  display_key?: string
  is_hidden?: boolean
  group_id?: string | null
  design_id?: string | null
  archived?: boolean
  updated_ms?: number
}

export interface SiteSettings {
  site_name?: string
  notice?: string
}

export interface LobbyData {
  settings: SiteSettings
  stores: PublicStore[]
}

/** 클락의 표시 이름: "MAIN EVENT · TABLE A" */
export function clockTitle(c: Pick<ClockData, 'name' | 'label'>): string {
  return c.label ? `${c.name} · ${c.label}` : c.name
}
