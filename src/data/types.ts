// 서버가 내려주는 데이터의 모양 (supabase/migrations 의 app.clock_json 등과 맞춘다).
import type { ClockState } from '../engine/clock.ts'

export interface StoreBrief {
  id: string
  name: string
  slug: string
  logo_path: string | null
}

/** 매장 안내의 바깥 링크 (인스타그램·카카오톡 채널 등). 주소는 서버가 http(s) 만 받는다. */
export interface StoreLink {
  label: string
  url: string
}

export interface PublicStore extends StoreBrief {
  description: string
  address: string
  phone: string
  hours: string
  links: StoreLink[]
  /** 매장 강조색 이름 ('' = 기본) */
  accent?: string
  assets_rev: number
  /** 지금 보이는 홍보물 수 (전체 목록에서만 온다) */
  promo_count?: number
}

/** 손님에게 보이는 홍보물 (포스터·이벤트 안내) */
export interface Promo {
  id: string
  store_id: string
  title: string
  body: string
  image_path: string | null
  link_url: string
  /** "2027-01-12" (한국 날짜). 없으면 기간 제한이 없다. */
  starts_on: string | null
  ends_on: string | null
}

export interface VideoInfo {
  id: string
  title: string
  source: 'youtube' | 'upload'
  youtube_id: string | null
  path: string | null
  thumb: string | null
}

/** 브레이크 영상을 트는 방법. 최고 관리자가 정한 값을 서버가 클락마다 내려 준다 (서비스 설정 break_video) */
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
  // 진행 숫자와 프라이즈 (계산은 src/engine/prize.ts)
  busts: number
  addons: number
  addon_chips: number | null
  buy_in: number | null
  addon_price: number | null
  guarantee: number | null
  prize_unit: string
  /** 입상 비율(%), 1등부터 */
  payouts: unknown
  /** 매장이 직접 적은 등수별 상금 글자, 1등부터 (없으면 비율로 계산한다) */
  prize_labels?: unknown
  is_public: boolean
  /** 손님에게 좌석표를 공개했는지 (켜져 있으면 손님 화면에 좌석표 링크가 나온다) */
  seat_public?: boolean
  /** 참가 한 번에 쓰는 티켓 수. 0 이면 티켓을 쓰지 않는 게임 */
  ticket_cost?: number
  /** 대회사 티켓을 받는 게임이면 그 대회사의 이름 (매장 티켓이면 없다) */
  ticket_org?: string | null
  ticket_org_id?: string | null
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
  /** 매장마다 앞의 6개까지, 매장들의 첫 번째 것부터 섞어서 */
  promos: Promo[]
}

/** 클락의 표시 이름: "MAIN EVENT · TABLE A" */
export function clockTitle(c: Pick<ClockData, 'name' | 'label'>): string {
  return c.label ? `${c.name} · ${c.label}` : c.name
}
