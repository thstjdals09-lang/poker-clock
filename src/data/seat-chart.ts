// 좌석 배치: 화면용 계산 (서버 호출 없음).

export type SeatStatus = 'waiting' | 'seated' | 'out'

export interface SeatPlayer {
  id: string
  name: string
  status: SeatStatus
  table: number | null
  seat: number | null
}

export interface SeatChart {
  tournament_id: string
  name: string
  /** 테이블 수 (0 = 아직 정하지 않음) */
  tables: number
  /** 테이블당 자리 수 */
  size: number
  /** 닫은 테이블 번호 */
  closed: number[]
  /** 손님에게 좌석표 공개 (매장이 켠 값) */
  public: boolean
  /** 지금 손님에게 실제로 보이는지: 공개를 켰어도 게임이 손님 목록에 없으면 보이지 않는다 */
  public_now: boolean
  counts: { waiting: number; seated: number; out: number }
  /** 마지막으로 사람을 옮긴 일 (균형 맞추기·테이블 닫기). 다시 볼 수 있게 서버가 남긴다 */
  last_moves: { kind: 'balance' | 'close'; table: number | null; by: string; at_ms: number; moves: SeatMove[] } | null
  players: SeatPlayer[]
}

/** 손님용 좌석표: 앉은 사람의 이름·자리와 앉은 인원만 내려온다 (대기·탈락 명단, 닫은 테이블은 오지 않는다) */
export interface PublicSeatChart {
  tournament_id: string
  name: string
  tables: number
  size: number
  counts: { seated: number }
  store: { name: string; slug: string }
  players: { name: string; table: number; seat: number }[]
}

/** 균형 맞추기·테이블 닫기로 옮겨진 사람 */
export interface SeatMove {
  name: string
  from_table: number
  from_seat: number
  to_table: number
  to_seat: number
}

export interface TableView<T> {
  no: number
  closed: boolean
  /** 자리 번호 차례 (빈 자리는 null) */
  seats: (T | null)[]
  count: number
}

export const SEAT_TABLES_MAX = 50
export const SEAT_SIZE_MIN = 2
export const SEAT_SIZE_MAX = 10
export const SEAT_NAME_MAX = 30
export const SEAT_PLAYERS_MAX = 300

/** 테이블마다 자리 차례로 늘어놓는다 */
export function tableViews<T extends { table: number | null; seat: number | null }>(
  chart: { tables: number; size: number; closed: number[] },
  players: T[],
): TableView<T>[] {
  const views: TableView<T>[] = []
  for (let no = 1; no <= chart.tables; no++) {
    views.push({ no, closed: chart.closed.includes(no), seats: Array.from({ length: chart.size }, () => null), count: 0 })
  }
  for (const p of players) {
    if (p.table === null || p.seat === null) continue
    const view = views[p.table - 1]
    if (!view || p.seat < 1 || p.seat > chart.size) continue
    view.seats[p.seat - 1] = p
    view.count += 1
  }
  return views
}

/** 열린 테이블 가운데 가장 많은 곳과 가장 적은 곳의 인원 차이 (2 이상이면 균형을 맞출 만하다) */
export function imbalance(views: { closed: boolean; count: number }[]): number {
  const open = views.filter((v) => !v.closed).map((v) => v.count)
  if (open.length < 2) return 0
  return Math.max(...open) - Math.min(...open)
}

/** 열린 테이블의 빈 자리 수 */
export function freeSeats(views: { closed: boolean; count: number }[], size: number): number {
  return views.filter((v) => !v.closed).reduce((n, v) => n + (size - v.count), 0)
}

/** 보이지 않는 글자(폭 없는 공백·방향 표시). 서버도 같은 것을 지운다 */
const INVISIBLE = /[\u00AD\u115F\u1160\u200B-\u200F\u202A-\u202E\u2060-\u206F\u3164\uFEFF\uFFA0]/g

/** 붙여 넣은 글을 이름 목록으로: 줄바꿈·쉼표로 나누고, 앞의 번호("1. ", "2) ")와 공백을 다듬는다 */
export function parseNames(text: string): string[] {
  return text
    .split(/[\n,]/)
    .map((line) => line.replace(INVISIBLE, '').replace(/^\s*\d+\s*[.)]\s*/, '').replace(/\s+/g, ' ').trim().slice(0, SEAT_NAME_MAX))
    .filter((name) => name !== '')
}

/** 이름으로 찾기 (대소문자·공백 무시) */
export function matchesName(name: string, query: string): boolean {
  const norm = (s: string) => s.toLowerCase().replace(/\s+/g, '')
  const q = norm(query)
  return q !== '' && norm(name).includes(q)
}

export const seatLabel = (table: number, seat: number): string => `TABLE ${table} · ${seat}번`

export const SEAT_ERRORS: Record<string, string> = {
  empty: '이름을 한 명 이상 적어 주세요.',
  too_many: `한 게임에 ${SEAT_PLAYERS_MAX}명까지 넣을 수 있습니다.`,
  no_tables: '먼저 테이블 수를 정해 주세요.',
  no_room: '자리가 모자랍니다. 테이블 수나 자리 수를 늘려 주세요.',
  nobody: '자리를 뽑을 사람이 없습니다.',
  in_use: '사람이 앉아 있는 테이블이나 자리는 없앨 수 없습니다. 먼저 자리를 옮기거나 테이블을 닫아 주세요.',
  taken: '이미 사람이 앉아 있는 자리입니다.',
  invalid_args: '입력한 값이 올바르지 않습니다.',
  invalid_state: '지금 상태에서는 할 수 없습니다. 화면을 새로 고쳐 확인해 주세요.',
  not_found: '대상을 찾을 수 없습니다. 이미 지워졌을 수 있습니다.',
  forbidden: '직원 계정으로는 할 수 없습니다. 운영자에게 요청해 주세요.',
}
