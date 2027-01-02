// 손님 지갑: 화면용 값과 안내 문구 (서버 호출 없음).

export interface WalletStore {
  id: string
  slug: string
  name: string
}

/** 이 티켓을 받는 오늘의 게임 */
export interface WalletGame {
  tournament_id: string
  clock_id: string
  name: string
  store_name: string
  /** 참가 한 번에 쓰는 티켓 */
  cost: number
  status: 'scheduled' | 'running' | 'paused' | 'finished'
  start_ms: number | null
}

/** 지갑에 이어진 회원 줄 하나 = 티켓 한 종류 */
export interface WalletHolding {
  member_id: string
  member_no: number
  /** 매장이 적어 둔 내 이름 */
  member_name: string
  balance: number
  /** store: 그 매장에서만 쓰는 티켓 · org: 대회사 티켓 (협력 매장 어디서나) */
  kind: 'store' | 'org'
  /** 매장 이름 또는 대회사 이름 */
  label: string
  /** 지금 쓸 수 있는 종류인가 (매장이 쉬거나 대회사가 꺼지면 false) */
  active: boolean
  stores: WalletStore[]
  games: WalletGame[]
}

export interface WalletHistory {
  id: number
  at_ms: number
  kind: string
  delta: number
  after: number | null
  /** 그 일이 있었던 매장 */
  store_name: string
  /** 티켓 종류 (매장 이름 또는 대회사 이름) */
  label: string
  tournament_name: string
}

export interface Wallet {
  nickname: string
  no: number
  /** 살아 있는 연결 코드 (없으면 null) */
  code: string | null
  code_until_ms: number | null
  holdings: WalletHolding[]
  history: WalletHistory[]
}

export const NICKNAME_MIN = 2
export const NICKNAME_MAX = 20
export const PASSWORD_MIN = 6
export const PASSWORD_MAX = 64

/** 입력한 닉네임을 서버가 받는 모양에 가깝게: 앞뒤 공백을 떼고 공백 묶음은 하나로 */
export const cleanNickname = (text: string): string => text.replace(/\s+/g, ' ').trim().slice(0, NICKNAME_MAX)

/** 비밀번호가 규칙에 맞지 않으면 그 이유. 맞으면 null */
export function passwordProblem(password: string): string | null {
  if (password.length < PASSWORD_MIN) return `비밀번호는 ${PASSWORD_MIN}자 이상으로 정해 주세요.`
  // 서버는 72바이트까지만 받는다 (한글은 글자당 3바이트)
  if (password.length > PASSWORD_MAX || new TextEncoder().encode(password).length > 72) return '비밀번호가 너무 깁니다. 더 짧게 정해 주세요 (한글은 24자까지).'
  // 서버도 같은 것을 거절한다 (흔한 값 목록은 서버가 본다)
  if (/^(.)\1+$/.test(password) || '01234567890123456789'.includes(password) || '98765432109876543210'.includes(password)) return '너무 쉬운 비밀번호입니다. 다른 값으로 정해 주세요.'
  return null
}

/** 가진 티켓의 합 */
export const walletTotal = (wallet: Wallet): number => wallet.holdings.reduce((sum, h) => sum + h.balance, 0)

/** 6자리 코드를 읽기 쉽게: "123 456" */
export const spacedCode = (code: string): string => `${code.slice(0, 3)} ${code.slice(3)}`

/** 남은 시간: "9분 05초" */
export function leftText(ms: number): string {
  const sec = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(sec / 60)}분 ${String(sec % 60).padStart(2, '0')}초`
}

const HISTORY: Record<string, string> = {
  entry_member: '게임 참가',
  cancel_member: '참가 취소',
  prize: '상금',
  prize_cancel: '상금 취소',
  send: '받음',
  send_cancel: '받은 티켓 취소',
}

export const historyLabel = (kind: string): string => HISTORY[kind] ?? '변동'

interface Refusal { error?: string; wait?: unknown }

/** 서버가 거절한 이유를 안내 문구로 */
export function walletError(res: Refusal): string {
  switch (res.error) {
    case 'nickname': return `닉네임은 ${NICKNAME_MIN}자 이상 ${NICKNAME_MAX}자 이하로 정해 주세요.`
    case 'password': return `비밀번호는 ${PASSWORD_MIN}자 이상으로 정해 주세요 (너무 길어도 안 됩니다).`
    case 'taken': return '이미 쓰고 있는 닉네임입니다. 다른 닉네임으로 정해 주세요.'
    case 'weak': return '너무 쉬운 비밀번호입니다. 닉네임과 같거나, 같은 글자만 되풀이하거나, 123456 처럼 흔한 값은 쓸 수 없습니다.'
    case 'rate': return '이 인터넷에서 오늘 시도한 횟수가 너무 많습니다. 와이파이를 끄고 모바일 데이터로 해 보거나 내일 다시 해 주세요.'
    case 'bad_login': return '닉네임이나 비밀번호가 맞지 않습니다.'
    case 'locked': {
      const wait = typeof res.wait === 'number' && res.wait > 0 ? res.wait : null
      const text = wait === null ? '잠시' : wait >= 60 ? `${Math.ceil(wait / 60)}분` : `${wait}초`
      return `비밀번호를 여러 번 틀려 잠시 로그인할 수 없습니다. ${text} 뒤에 다시 해 주세요.`
    }
    case 'bad_password': return '지금 비밀번호가 맞지 않습니다.'
    case 'pw_locked': return '비밀번호를 너무 여러 번 틀렸습니다. 내일 다시 해 주세요.'
    case 'session': return '로그인이 끝났습니다. 다시 로그인해 주세요.'
    case 'busy': return '지금은 연결 코드를 만들 수 없습니다. 잠시 뒤 다시 해 주세요.'
    default: return '처리하지 못했습니다. 잠시 뒤 다시 시도해 주세요.'
  }
}
