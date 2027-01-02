// 티켓: 화면용 계산과 안내 문구 (서버 호출 없음).

export interface TicketMember {
  id: string
  /** 회원 번호. 대회사 명단은 여러 매장이 함께 쓰므로 비슷한 이름을 번호로 가려낸다 */
  no: number
  name: string
  memo: string
  /** 이 회원이 가진 티켓 */
  balance: number
  /** 이 회원 줄에 이어진 손님 지갑의 닉네임. 없으면 null */
  wallet: string | null
}

/** 이 매장이 쓸 수 있는 대회사 티켓 하나와 그 재고 */
export interface TicketKind {
  org_id: string
  name: string
  stock: number
}

export interface TicketEntry {
  id: string
  member_id: string | null
  /** 회원 이름. 비회원 참가면 null */
  name: string | null
  memo: string
  balance: number | null
  /** member: 회원이 가진 티켓을 썼다 · stock: 매장 재고에서 썼다 (카운터 참가) */
  source: 'member' | 'stock'
  cost: number
  at_ms: number
  by: string
  canceled: boolean
  canceled_by: string
}

/** 매장이 회원에게 보낸 티켓 한 번. 게임의 참가 등록 화면에서는 그 게임의 상금 */
export interface TicketSend {
  id: string
  member_id: string
  name: string
  count: number
  /** 왜 보냈는지 */
  memo: string
  /** 대회사 티켓이면 그 대회사. 매장 티켓이면 null */
  org_id: string | null
  org_name: string | null
  at_ms: number
  by: string
  canceled: boolean
  canceled_by: string
}

/** 한 게임의 참가 등록 화면이 받는 값 */
export interface TicketDesk {
  tournament_id: string
  name: string
  /** 참가 한 번에 쓰는 티켓 수. 0 이면 티켓을 쓰지 않는 게임 */
  ticket_cost: number
  /** 이 게임이 받는 티켓 종류. null 이면 매장 티켓 */
  org_id: string | null
  org_name: string | null
  /** 그 대회사 티켓을 지금 쓸 수 있는가 (협력이 끊겼거나 대회사가 꺼지면 false). 매장 티켓이면 늘 true */
  org_ok: boolean
  /** 이 매장이 쓸 수 있는 대회사 티켓 */
  kinds: TicketKind[]
  entries: number
  archived: boolean
  /** 이 게임이 받는 종류의 매장 재고 */
  stock: number
  /** 이 게임 참가에 쓰인 티켓 (취소한 참가 제외) */
  used: number
  /** 이 게임의 상금으로 보낸 티켓 (취소한 것 제외) */
  prize_given: number
  list: TicketEntry[]
  prizes: TicketSend[]
}

export interface TicketMemberList {
  /** 보고 있는 명단: null 이면 이 매장의 회원, 있으면 그 대회사의 회원 (협력 매장이 함께 쓴다) */
  org_id: string | null
  org_name: string | null
  kinds: TicketKind[]
  /** 이 종류의 매장 재고 */
  stock: number
  total: number
  /** 보려던 대회사 티켓을 더는 쓸 수 없어(협력 해제·대회사 끔) 매장 명단을 대신 받았다 */
  lost?: boolean
  /** 회원이 가진 티켓의 합. 대회사 명단에서는 다른 매장 몫이 섞이므로 주지 않는다 */
  held: number | null
  members: TicketMember[]
}

export type LedgerKind =
  | 'issue' | 'revoke'
  | 'entry_stock' | 'entry_member' | 'cancel_stock' | 'cancel_member'
  | 'prize' | 'prize_cancel' | 'send' | 'send_cancel' | 'link' | 'rename'
  | 'wallet_link' | 'wallet_unlink'

export interface LedgerRow {
  id: number
  at_ms: number
  kind: LedgerKind
  store_id: string
  store_name: string
  /** 대회사 티켓이면 그 대회사 */
  org_id: string | null
  org_name: string | null
  member_id: string | null
  member_name: string
  tournament_name: string
  stock_delta: number
  member_delta: number
  stock_after: number
  member_after: number | null
  actor: string
  actor_role: 'admin' | 'operator' | 'staff' | ''
  memo: string
}

export interface TicketStoreSummary {
  id: string
  name: string
  slug: string
  is_active: boolean
  stock: number
  members: number
  held: number
  issued: number
  revoked: number
  used: number
  /** 상금으로 회원에게 간 티켓 (취소분 제외) */
  prize: number
  /** 게임 없이 회원에게 보낸 티켓 (취소분 제외) */
  sent: number
  week_entries: number
  week_prize: number
  week_sent: number
  /** 최근 7일의 취소 (참가 취소·상금 취소·보내기 취소) */
  week_cancels: number
  /** 그 게임에 참가가 없는 회원에게 간 상금 건수 (취소분 제외) */
  odd_prizes: number
  /** 발부 − 회수 = 재고 + 회원 보유 + 참가에 쓰임 이 맞는가 */
  ok: boolean
}

/** 대회사 티켓: 한 매장의 몫. given 과 used_member 를 견주면 어느 매장이 내보낸 티켓이 어디서 쓰였는지 보인다 */
export interface TicketOrgStore {
  id: string
  name: string
  is_active: boolean
  /** 지금 협력 매장인가 (아니면 기록만 남은 매장) */
  partner: boolean
  stock: number
  issued: number
  revoked: number
  /** 이 매장이 회원에게 보낸 티켓 (상금 포함, 취소분 제외) */
  given: number
  /** 카운터 참가로 이 매장 재고에서 쓰인 티켓 */
  used_stock: number
  /** 회원이 가진 티켓으로 이 매장의 게임에 참가한 것. 다른 매장이 보낸 티켓일 수 있다 */
  used_member: number
  /** 발부 − 회수 = 재고 + 보냄 + 카운터 참가 가 맞는가 */
  ok: boolean
}

export interface TicketOrgSummary {
  id: string
  name: string
  is_active: boolean
  members: number
  held: number
  stock: number
  issued: number
  revoked: number
  given: number
  used_stock: number
  used_member: number
  ok: boolean
  stores: TicketOrgStore[]
}

export interface AdminTickets {
  stores: TicketStoreSummary[]
  orgs: TicketOrgSummary[]
}

export interface AdminTicketMember {
  id: string
  no: number
  name: string
  memo: string
  balance: number
  created_ms: number
  /** 상금으로 받은 티켓 (취소분 제외) */
  won: number
  /** 게임 없이 받은 티켓 (취소분 제외) */
  sent: number
  /** 참가에 쓴 티켓 (취소분 제외) */
  used: number
}

export const TICKET_COST_MAX = 100
export const TICKET_NAME_MAX = 20
export const TICKET_MEMO_MAX = 40
export const TICKET_ORG_NAME_MAX = 30
/** 한 번에 보낼 수 있는 티켓 */
export const TICKET_SEND_MAX = 1000

export const LEDGER_KINDS: { kind: LedgerKind; label: string }[] = [
  { kind: 'issue', label: '발부' },
  { kind: 'revoke', label: '회수' },
  { kind: 'entry_stock', label: '카운터 참가' },
  { kind: 'entry_member', label: '보유 티켓 참가' },
  { kind: 'cancel_stock', label: '카운터 참가 취소' },
  { kind: 'cancel_member', label: '보유 티켓 참가 취소' },
  { kind: 'prize', label: '상금 지급' },
  { kind: 'prize_cancel', label: '상금 취소' },
  { kind: 'send', label: '티켓 보내기' },
  { kind: 'send_cancel', label: '보내기 취소' },
  { kind: 'link', label: '회원 잇기' },
  { kind: 'rename', label: '이름·메모 변경' },
  { kind: 'wallet_link', label: '지갑 연결' },
  { kind: 'wallet_unlink', label: '지갑 연결 끊기' },
]

export const ledgerLabel = (kind: string): string => LEDGER_KINDS.find((k) => k.kind === kind)?.label ?? kind

/** 관리자가 눈여겨볼 줄: 회원에게 티켓이 들어가는 일과 그 취소, 그리고 누가 받을 수 있는지를 바꾸는 일(회원 잇기·이름 변경·지갑 연결) */
export const ledgerWatch = (kind: string): boolean =>
  kind === 'prize' || kind === 'send' || kind === 'cancel_member' || kind === 'prize_cancel' || kind === 'send_cancel' || kind === 'rename' || kind === 'link'
  || kind === 'wallet_link' || kind === 'wallet_unlink'

/** 티켓 종류의 이름: 대회사 티켓이면 대회사 이름, 아니면 "매장 티켓" */
export const kindLabel = (orgName: string | null | undefined): string => (orgName ? `${orgName} 티켓` : '매장 티켓')

/** 이 티켓을 어디서 쓸 수 있는지 한 줄로 (보내기·상금 창의 안내) */
export const kindScope = (orgName: string | null | undefined): string =>
  orgName ? `${orgName} 티켓을 받는 협력 매장의 게임 참가에만` : '이 매장의 게임 참가에만'

/** 6자리 연결 코드: 숫자만 남긴다 (손님이 "123 456" 처럼 불러 줘도 된다) */
export const cleanCode = (text: string): string => text.replace(/\D/g, '').slice(0, 6)

export const ROLE_LABEL: Record<string, string> = { admin: '관리자', operator: '운영자', staff: '직원' }

/** +3 / −2 / 빈 글자(0) */
export const signed = (n: number): string => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : '')

/** 취소하지 않은 참가 */
export const activeEntries = (desk: TicketDesk): TicketEntry[] => desk.list.filter((e) => !e.canceled)

/** 이 회원이 이 게임에 (취소하지 않고) 참가한 횟수 */
export const entryCount = (desk: TicketDesk, memberId: string): number =>
  desk.list.filter((e) => !e.canceled && e.member_id === memberId).length

/** 지금 한 번에 보낼 수 있는 티켓: 매장 재고만큼, 한 번에 TICKET_SEND_MAX 장까지 */
export const sendRoom = (stock: number): number => Math.max(0, Math.min(stock, TICKET_SEND_MAX))

/** 이름 비교용: 소문자로, 띄어쓰기 없이 (서버의 name_key 와 같은 기준) */
export const nameKey = (name: string): string => name.replace(/\s+/g, '').toLowerCase()

/** 입력한 이름을 서버가 받는 모양에 가깝게: 앞뒤 공백을 떼고 공백 묶음은 하나로 */
export const cleanName = (name: string): string => name.replace(/\s+/g, ' ').trim().slice(0, TICKET_NAME_MAX)

interface Refusal { error?: string; need?: unknown; have?: unknown }

/** 서버가 거절한 이유를 안내 문구로 */
export function ticketError(res: Refusal): string {
  const need = typeof res.need === 'number' ? res.need : null
  const have = typeof res.have === 'number' ? res.have : null
  switch (res.error) {
    case 'no_stock':
      return need !== null && have !== null
        ? `매장 재고가 모자랍니다 (필요 ${need}장, 재고 ${have}장). 최고 관리자에게 발부를 요청해 주세요.`
        : '매장 재고가 모자랍니다. 최고 관리자에게 발부를 요청해 주세요.'
    case 'no_ticket':
      return need !== null && have !== null ? `이 회원이 가진 티켓이 모자랍니다 (필요 ${need}장, 보유 ${have}장).` : '이 회원이 가진 티켓이 모자랍니다.'
    case 'member_spent':
      return have !== null ? `회원이 받은 티켓을 이미 써서 취소할 수 없습니다 (지금 보유 ${have}장).` : '회원이 받은 티켓을 이미 써서 취소할 수 없습니다.'
    case 'not_ticket_event': return '티켓을 쓰지 않는 게임입니다. 운영자가 참가 티켓 수를 먼저 정해 주세요.'
    case 'archived': return '보관한 게임에서는 할 수 없습니다. 참가 등록·회원 잇기·상금 보내기는 보관함에서 꺼낸 뒤에 할 수 있습니다.'
    case 'already_entered': return '이미 참가한 회원입니다.'
    case 'no_member': return '회원을 찾을 수 없습니다.'
    case 'exists': return '같은 이름의 회원이 이미 있습니다. 다른 사람이면 이름을 다르게 적어 주세요 (예: 포커왕2).'
    case 'empty': return '이름을 적어 주세요.'
    case 'too_many': return '더 넣을 수 없습니다 (한도를 넘었습니다).'
    case 'has_history': return '참가하거나 티켓을 받은 기록이 있는 회원은 지울 수 없습니다.'
    case 'busts': return '엔트리가 탈락 수보다 적어집니다. 탈락 수를 먼저 내려 주세요.'
    case 'entry_canceled': return '이미 취소한 참가입니다.'
    case 'already_canceled': return '이미 취소했습니다.'
    case 'already_linked': return '이미 회원이 이어진 참가입니다.'
    case 'forbidden': return '직원 계정으로는 할 수 없습니다. 운영자에게 요청해 주세요.'
    case 'invalid_args': return '입력한 값이 올바르지 않습니다.'
    case 'org_off': return '지금은 쓸 수 없는 대회사 티켓입니다 (협력 매장이 아니거나 대회사가 꺼져 있습니다).'
    case 'has_entries': return '참가자가 있는 게임은 티켓 종류를 바꿀 수 없습니다. 참가를 모두 취소한 뒤에 바꿔 주세요.'
    case 'org_exists': return '같은 이름의 대회사가 이미 있습니다.'
    case 'bad_code': return '연결 코드가 맞지 않거나 시간이 지났습니다. 손님 화면의 코드를 다시 확인해 주세요 (10분 동안만 쓸 수 있습니다).'
    case 'code_locked': return '틀린 코드를 너무 많이 넣어 오늘은 지갑을 연결할 수 없습니다. 내일 다시 해 주세요.'
    case 'wallet_linked': return '이미 지갑이 이어진 회원입니다. 바꾸려면 운영자가 먼저 연결을 끊어 주세요.'
    case 'wallet_dup': return '이 손님의 지갑은 이 명단의 다른 회원에게 이미 이어져 있습니다. 같은 사람이면 그 회원을 쓰고, 잘못 이었으면 운영자가 그쪽 연결을 끊어 주세요.'
    default: return '처리하지 못했습니다.'
  }
}
