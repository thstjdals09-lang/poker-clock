import { describe, expect, it } from 'vitest'
import { dayLabel, gameDay, groupByDay, icsFor, kstDate, kstMidnight, kstTime, kstWeekday, listedToday, type ScheduleGame } from '../../src/engine/schedule.ts'

// 2027-01-12 (화) 15:00 한국 시간
const NOW = Date.parse('2027-01-12T06:00:00Z')
const at = (iso: string) => Date.parse(iso)
const game = (over: Partial<ScheduleGame> & { tournament_id: string }): ScheduleGame => ({
  start_ms: null, started_ms: null, finished_ms: null, event_date: null, status: 'scheduled', ...over,
})

describe('한국 날짜', () => {
  it('자정 앞뒤로 날짜가 바뀐다', () => {
    expect(kstDate(at('2027-01-12T14:59:59Z'))).toBe('2027-01-12')
    expect(kstDate(at('2027-01-12T15:00:00Z'))).toBe('2027-01-13')
    expect(kstMidnight('2027-01-13')).toBe(at('2027-01-12T15:00:00Z'))
    expect(kstTime(at('2027-01-12T10:30:00Z'))).toBe('19:30')
    expect(kstWeekday('2027-01-12')).toBe(2)
    expect(dayLabel('2027-01-12')).toBe('1월 12일 (화)')
  })
})

describe('gameDay', () => {
  it('진행 중·브레이크·일시정지인 게임은 오늘', () => {
    for (const status of ['running', 'break', 'paused'] as const) {
      expect(gameDay(game({ tournament_id: 'a', status, start_ms: at('2027-01-11T10:00:00Z') }), NOW)).toBe('2027-01-12')
    }
  })
  it('시작 전: 시작 시각의 날짜, 없으면 정한 날짜, 둘 다 없으면 날짜 미정', () => {
    expect(gameDay(game({ tournament_id: 'a', start_ms: at('2027-01-14T10:00:00Z') }), NOW)).toBe('2027-01-14')
    // 밤 12시를 넘겨 시작하는 게임은 한국 날짜로 다음 날
    expect(gameDay(game({ tournament_id: 'a', start_ms: at('2027-01-14T15:30:00Z') }), NOW)).toBe('2027-01-15')
    expect(gameDay(game({ tournament_id: 'a', event_date: '2027-01-16' }), NOW)).toBe('2027-01-16')
    expect(gameDay(game({ tournament_id: 'a' }), NOW)).toBeNull()
  })
  it('끝난 게임과 지난 날짜의 시작 전 게임은 올리지 않는다', () => {
    expect(gameDay(game({ tournament_id: 'a', status: 'finished' }), NOW)).toBeUndefined()
    expect(gameDay(game({ tournament_id: 'a', event_date: '2027-01-11' }), NOW)).toBeUndefined()
    // 오늘 이미 지난 시각의 시작 전 게임은 아직 오늘 일정이다 (늦게 시작할 수 있다)
    expect(gameDay(game({ tournament_id: 'a', start_ms: at('2027-01-12T01:00:00Z') }), NOW)).toBe('2027-01-12')
  })
})

describe('groupByDay', () => {
  const games = [
    game({ tournament_id: 'late', start_ms: at('2027-01-12T12:00:00Z') }),
    game({ tournament_id: 'early', start_ms: at('2027-01-12T09:00:00Z') }),
    game({ tournament_id: 'live', status: 'running', start_ms: at('2027-01-12T03:00:00Z') }),
    game({ tournament_id: 'dateonly', event_date: '2027-01-12' }),
    game({ tournament_id: 'sat', start_ms: at('2027-01-16T10:00:00Z') }),
    game({ tournament_id: 'far2', event_date: '2027-02-01' }),
    game({ tournament_id: 'far1', event_date: '2027-01-20' }),
    game({ tournament_id: 'none' }),
    game({ tournament_id: 'done', status: 'finished' }),
  ]
  const g = groupByDay(games, NOW)
  it('오늘부터 7일의 칸이 빈 날까지 모두 있다', () => {
    expect(g.week.map((d) => d.date)).toEqual(['2027-01-12', '2027-01-13', '2027-01-14', '2027-01-15', '2027-01-16', '2027-01-17', '2027-01-18'])
    expect(g.week[1].games).toEqual([])
  })
  it('같은 날 안에서는 진행 중인 게임, 시작 시각 순, 시각이 없는 게임 순', () => {
    expect(g.week[0].games.map((x) => x.tournament_id)).toEqual(['live', 'early', 'late', 'dateonly'])
    expect(g.week[4].games.map((x) => x.tournament_id)).toEqual(['sat'])
  })
  it('7일 뒤의 게임은 날짜순으로 따로, 날짜 미정도 따로, 끝난 게임은 없다', () => {
    expect(g.later.map((d) => [d.date, d.games.map((x) => x.tournament_id)])).toEqual([['2027-01-20', ['far1']], ['2027-02-01', ['far2']]])
    expect(g.undated.map((x) => x.tournament_id)).toEqual(['none'])
    expect(JSON.stringify(g)).not.toContain('done')
  })
})

describe('icsFor', () => {
  const text = icsFor({
    uid: 'abc', title: 'MAIN EVENT, 1일차; 개런티', startMs: at('2027-01-14T10:00:00Z'), durationMin: 300,
    location: '테스트 매장\n서울 강남구', url: 'https://example.com/#/c/1', nowMs: NOW,
  })
  it('시작·끝·제목·장소·30분 전 알림이 들어 있다', () => {
    expect(text.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n')).toBe(true)
    expect(text).toContain('UID:abc@overlay-hunter\r\n')
    expect(text).toContain('DTSTAMP:20270112T060000Z\r\n')
    expect(text).toContain('DTSTART:20270114T100000Z\r\n')
    expect(text).toContain('DTEND:20270114T150000Z\r\n')
    expect(text).toContain('SUMMARY:MAIN EVENT\\, 1일차\\; 개런티\r\n')
    expect(text).toContain('LOCATION:테스트 매장\\n서울 강남구\r\n')
    expect(text).toContain('TRIGGER:-PT30M\r\n')
    expect(text.endsWith('END:VEVENT\r\nEND:VCALENDAR\r\n')).toBe(true)
  })
  it('긴 줄은 75바이트에서 접고, 길이를 모르면 3시간으로 둔다', () => {
    const long = icsFor({ uid: 'x', title: '가'.repeat(60), startMs: at('2027-01-14T10:00:00Z'), nowMs: NOW })
    const encoder = new TextEncoder()
    for (const line of long.split('\r\n')) expect(encoder.encode(line).length).toBeLessThanOrEqual(75)
    expect(long.replace(/\r\n /g, '')).toContain(`SUMMARY:${'가'.repeat(60)}`)
    expect(long).toContain('DTEND:20270114T130000Z')
  })
})

describe('오늘의 게임에 올릴 게임', () => {
  it('진행 중·끝난 게임, 오늘 날짜의 게임, 날짜 없는 게임은 올린다', () => {
    expect(listedToday(game({ tournament_id: 'a', status: 'running', start_ms: at('2027-01-20T10:00:00Z') }), NOW)).toBe(true)
    expect(listedToday(game({ tournament_id: 'b', status: 'finished' }), NOW)).toBe(true)
    expect(listedToday(game({ tournament_id: 'c', start_ms: at('2027-01-12T14:00:00Z') }), NOW), '오늘 23:00').toBe(true)
    expect(listedToday(game({ tournament_id: 'd', start_ms: at('2027-01-12T01:00:00Z') }), NOW), '시작 시각이 지났는데 아직 시작 전').toBe(true)
    expect(listedToday(game({ tournament_id: 'e', event_date: '2027-01-12' }), NOW)).toBe(true)
    expect(listedToday(game({ tournament_id: 'f' }), NOW)).toBe(true)
  })

  it('내일 이후의 게임은 일정표로 보낸다. 단 6시간 안에 시작하면(자정을 넘기는 게임) 올린다', () => {
    expect(listedToday(game({ tournament_id: 'a', start_ms: at('2027-01-13T11:00:00Z') }), NOW), '내일 20:00').toBe(false)
    expect(listedToday(game({ tournament_id: 'b', event_date: '2027-01-13' }), NOW)).toBe(false)
    // 밤 11시에 보는 새벽 1시 게임
    const night = at('2027-01-12T14:00:00Z')
    expect(listedToday(game({ tournament_id: 'c', start_ms: at('2027-01-12T16:00:00Z') }), night)).toBe(true)
    expect(listedToday(game({ tournament_id: 'd', start_ms: at('2027-01-12T21:00:00Z') }), night), '내일 아침 6시').toBe(false)
  })
})
