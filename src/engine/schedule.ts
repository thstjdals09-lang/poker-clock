// 일정표 계산: 게임을 날짜별로 묶고, 캘린더 파일(.ics)을 만든다. 날짜는 한국 시간 기준이다.

const KST = 9 * 3600_000
const DAY = 86400_000

/** 한국 날짜 "2027-01-12" */
export const kstDate = (ms: number): string => new Date(ms + KST).toISOString().slice(0, 10)
/** 그 한국 날짜의 0시(ms) */
export const kstMidnight = (date: string): number => Date.parse(`${date}T00:00:00Z`) - KST
export const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'] as const
/** 요일 번호 (0=일) */
export const kstWeekday = (date: string): number => new Date(`${date}T00:00:00Z`).getUTCDay()
export const kstTime = (ms: number): string => new Date(ms + KST).toISOString().slice(11, 16)

export interface ScheduleGame {
  tournament_id: string
  /** 시작(예정) 시각. 날짜만 정한 게임은 null */
  start_ms: number | null
  started_ms: number | null
  finished_ms: number | null
  event_date: string | null
  status: 'scheduled' | 'running' | 'break' | 'paused' | 'finished'
}

/**
 * 이 게임이 놓일 날짜.
 * 진행 중인 게임은 오늘, 시작 시각이 있으면 그 날, 날짜만 있으면 그 날, 아무것도 없으면 null(날짜 미정).
 * 이미 끝났거나 지난 날짜의 시작 전 게임은 일정표에 올리지 않는다(undefined).
 */
export function gameDay(g: ScheduleGame, nowMs: number): string | null | undefined {
  const today = kstDate(nowMs)
  if (g.status === 'finished') return undefined
  if (g.status !== 'scheduled') return today
  const day = g.start_ms !== null ? kstDate(g.start_ms) : g.event_date
  if (day === null) return null
  return day < today ? undefined : day
}

/** 자정을 넘겨 시작하는 게임을 위해: 이 시간 안에 시작하면 내일 날짜여도 "오늘의 게임"에 넣는다 */
const SOON_MS = 6 * 3600_000

/**
 * 첫 화면·매장 화면의 "오늘의 게임"에 올릴 게임인지.
 * 진행 중이거나 끝난 게임, 오늘(또는 그 전) 날짜의 게임, 6시간 안에 시작하는 게임, 날짜를 정하지 않은 게임.
 * 그 뒤 날짜의 게임은 일정표에 나온다 (매주 반복하는 게임이 7일치씩 쌓여 목록을 덮지 않게).
 */
export function listedToday(g: Pick<ScheduleGame, 'start_ms' | 'event_date' | 'status'>, nowMs: number): boolean {
  if (g.status !== 'scheduled') return true
  const today = kstDate(nowMs)
  if (g.start_ms !== null) return kstDate(g.start_ms) <= today || g.start_ms <= nowMs + SOON_MS
  return g.event_date === null || g.event_date <= today
}

export interface DayGroup<T> {
  /** "2027-01-12" 또는 날짜 미정이면 null */
  date: string | null
  games: T[]
}

/** 오늘부터 days 일 동안의 날짜 칸(빈 날도 포함) + 그 뒤의 게임 + 날짜 미정. 같은 날 안에서는 시작 시각 순 */
export function groupByDay<T extends ScheduleGame>(games: T[], nowMs: number, days = 7): { week: DayGroup<T>[]; later: DayGroup<T>[]; undated: T[] } {
  const today = kstDate(nowMs)
  const week: DayGroup<T>[] = Array.from({ length: days }, (_, i) => ({ date: kstDate(kstMidnight(today) + i * DAY), games: [] }))
  const last = week[week.length - 1].date!
  const laterMap = new Map<string, T[]>()
  const undated: T[] = []
  for (const g of games) {
    const day = gameDay(g, nowMs)
    if (day === undefined) continue
    if (day === null) undated.push(g)
    else if (day <= last) week.find((d) => d.date === day)!.games.push(g)
    else laterMap.set(day, [...(laterMap.get(day) ?? []), g])
  }
  // 진행 중인 게임이 먼저, 그다음 시작 시각 순, 시각이 없는 것은 끝으로
  const rank = (g: T) => (g.status !== 'scheduled' ? -1 : g.start_ms ?? Number.MAX_SAFE_INTEGER)
  const sort = (list: T[]) => list.sort((a, b) => rank(a) - rank(b))
  week.forEach((d) => sort(d.games))
  const later = [...laterMap.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([date, list]) => ({ date, games: sort(list) }))
  return { week, later, undated }
}

/** "1월 12일 (화)" */
export function dayLabel(date: string): string {
  const [, m, d] = date.split('-').map(Number)
  return `${m}월 ${d}일 (${WEEKDAYS[kstWeekday(date)]})`
}

// ── 캘린더 파일 ──
const icsTime = (ms: number): string => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
/** 캘린더 파일의 글: 쉼표·쌍반점·역슬래시·줄바꿈을 규칙대로 바꾼다 */
const icsText = (text: string): string => text.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n')
/** 한 줄은 75바이트까지. 넘으면 다음 줄을 빈칸으로 시작해 잇는다 */
function fold(line: string): string {
  const encoder = new TextEncoder()
  const out: string[] = []
  let current = ''
  let size = 0
  for (const ch of line) {
    const bytes = encoder.encode(ch).length
    if (size + bytes > (out.length === 0 ? 75 : 74)) {
      out.push(current)
      current = ''
      size = 0
    }
    current += ch
    size += bytes
  }
  out.push(current)
  return out.join('\r\n ')
}

export interface IcsEvent {
  uid: string
  title: string
  startMs: number
  /** 전체 길이(분). 모르면 3시간으로 둔다 */
  durationMin?: number
  location?: string
  description?: string
  url?: string
  /** 만든 시각 (시험에서 고정하려고 받는다) */
  nowMs?: number
}

/** 게임 하나를 캘린더 앱에 넣는 파일(.ics). 시작 30분 전 알림을 함께 넣는다 */
export function icsFor(e: IcsEvent): string {
  const minutes = Math.max(30, Math.min(e.durationMin ?? 180, 24 * 60))
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//OVERLAY HUNTER//Poker Clock//KO',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${e.uid}@overlay-hunter`,
    `DTSTAMP:${icsTime(e.nowMs ?? Date.now())}`,
    `DTSTART:${icsTime(e.startMs)}`,
    `DTEND:${icsTime(e.startMs + minutes * 60_000)}`,
    `SUMMARY:${icsText(e.title)}`,
    ...(e.location ? [`LOCATION:${icsText(e.location)}`] : []),
    ...(e.description ? [`DESCRIPTION:${icsText(e.description)}`] : []),
    ...(e.url ? [`URL:${e.url}`] : []),
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${icsText(e.title)}`,
    'TRIGGER:-PT30M',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ]
  return lines.map(fold).join('\r\n') + '\r\n'
}
