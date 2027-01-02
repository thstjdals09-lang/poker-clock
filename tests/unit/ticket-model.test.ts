// 티켓: 화면용 계산과 안내 문구.
import { describe, expect, it } from 'vitest'
import { activeEntries, cleanCode, cleanName, entryCount, kindLabel, kindScope, ledgerLabel, ledgerWatch, nameKey, sendRoom, signed, ticketError, type TicketDesk, type TicketEntry } from '../../src/data/ticket-model.ts'

const entry = (over: Partial<TicketEntry>): TicketEntry => ({
  id: 'e', member_id: null, name: null, memo: '', balance: null, source: 'stock', cost: 1, at_ms: 0, by: '', canceled: false, canceled_by: '', ...over,
})
const desk = (list: TicketEntry[], over: Partial<TicketDesk> = {}): TicketDesk => ({
  tournament_id: 't', name: '게임', ticket_cost: 1, org_id: null, org_name: null, org_ok: true, kinds: [], entries: list.length, archived: false, stock: 10, used: 0, prize_given: 0, list, prizes: [], ...over,
})

describe('이름', () => {
  it('같은 이름 비교는 띄어쓰기와 대소문자를 무시한다 (서버와 같은 기준)', () => {
    expect(nameKey('Poker 왕')).toBe('poker왕')
    expect(nameKey('  POKER   왕 ')).toBe(nameKey('poker왕'))
    expect(nameKey('포커왕2')).not.toBe(nameKey('포커왕'))
  })

  it('입력한 이름은 공백을 다듬고 20자로 자른다', () => {
    expect(cleanName('  포커   왕  ')).toBe('포커 왕')
    expect(cleanName('   ')).toBe('')
    expect(cleanName('x'.repeat(30))).toHaveLength(20)
  })
})

describe('참가와 상금', () => {
  const list = [
    entry({ id: '1', member_id: 'a', name: '왕' }),
    entry({ id: '2', member_id: 'a', name: '왕', canceled: true }),
    entry({ id: '3', member_id: 'a', name: '왕', source: 'member' }),
    entry({ id: '4' }),
  ]

  it('취소한 참가는 세지 않는다', () => {
    expect(activeEntries(desk(list)).map((e) => e.id)).toEqual(['1', '3', '4'])
    expect(entryCount(desk(list), 'a')).toBe(2)
    expect(entryCount(desk(list), 'b')).toBe(0)
  })

  it('한 번에 보낼 수 있는 티켓은 매장 재고만큼, 1000장까지다', () => {
    expect(sendRoom(20)).toBe(20)
    expect(sendRoom(0)).toBe(0)
    expect(sendRoom(-3)).toBe(0)
    expect(sendRoom(5000)).toBe(1000)
  })
})

describe('기록 표시', () => {
  it('종류 이름과 눈여겨볼 줄', () => {
    expect(ledgerLabel('issue')).toBe('발부')
    expect(ledgerLabel('entry_member')).toBe('보유 티켓 참가')
    expect(ledgerLabel('unknown')).toBe('unknown')
    expect(ledgerLabel('send')).toBe('티켓 보내기')
    // 회원에게 티켓이 들어가는 일(상금·보내기)과 그 취소, 누가 받는지를 바꾸는 일
    expect(['prize', 'send', 'cancel_member', 'prize_cancel', 'send_cancel', 'rename', 'link'].every(ledgerWatch)).toBe(true)
    expect(['issue', 'revoke', 'entry_stock', 'entry_member', 'cancel_stock'].some(ledgerWatch)).toBe(false)
  })

  it('늘고 준 수', () => {
    expect([signed(3), signed(-2), signed(0)]).toEqual(['+3', '−2', ''])
  })
})

describe('거절 안내', () => {
  it('모자란 수를 함께 알려 준다', () => {
    expect(ticketError({ error: 'no_stock', need: 2, have: 1 })).toContain('필요 2장, 재고 1장')
    expect(ticketError({ error: 'no_ticket', need: 2, have: 0 })).toContain('필요 2장, 보유 0장')
    expect(ticketError({ error: 'member_spent', need: 4, have: 2 })).toContain('지금 보유 2장')
  })

  it('수가 없어도, 모르는 이유여도 글이 나온다', () => {
    for (const error of ['no_stock', 'no_ticket', 'member_spent', 'forbidden', 'archived', 'no_member', 'has_history', 'busts', 'exists', '???', undefined]) {
      expect(ticketError({ error }).length).toBeGreaterThan(5)
    }
  })
})

describe('티켓 종류와 지갑 연결', () => {
  it('종류의 이름과 쓸 수 있는 곳', () => {
    expect(kindLabel(null)).toBe('매장 티켓')
    expect(kindLabel('와이 대회사')).toBe('와이 대회사 티켓')
    expect(kindScope(null)).toContain('이 매장의 게임')
    expect(kindScope('와이 대회사')).toContain('와이 대회사 티켓을 받는 협력 매장')
  })

  it('연결 코드는 숫자 6자리만 남긴다', () => {
    expect(cleanCode(' 123 456 ')).toBe('123456')
    expect(cleanCode('12-34-56-78')).toBe('123456')
    expect(cleanCode('abc')).toBe('')
  })

  it('지갑 연결·해제는 관리자가 눈여겨볼 기록이다', () => {
    expect(ledgerWatch('wallet_link')).toBe(true)
    expect(ledgerWatch('wallet_unlink')).toBe(true)
    expect(ledgerLabel('wallet_link')).toBe('지갑 연결')
  })

  it('새 거절 이유마다 안내 문구가 있다', () => {
    for (const error of ['org_off', 'has_entries', 'org_exists', 'bad_code', 'code_locked', 'wallet_linked', 'wallet_dup']) {
      expect(ticketError({ error }), error).not.toBe(ticketError({ error: 'unknown' }))
    }
  })
})
