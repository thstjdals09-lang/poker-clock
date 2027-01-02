// 손님 지갑: 화면용 값과 안내 문구.
import { describe, expect, it } from 'vitest'
import { cleanNickname, historyLabel, leftText, passwordProblem, spacedCode, walletError, walletTotal, type Wallet, type WalletHolding } from '../../src/data/wallet-model.ts'

const holding = (balance: number, over: Partial<WalletHolding> = {}): WalletHolding => ({
  member_id: `m${balance}`, member_no: 1, member_name: '왕', balance, kind: 'store', label: '매장', active: true, stores: [], games: [], ...over,
})
const wallet = (holdings: WalletHolding[]): Wallet => ({ nickname: '왕', no: 1, code: null, code_until_ms: null, holdings, history: [] })

describe('지갑', () => {
  it('가진 티켓은 종류를 가리지 않고 더한다', () => {
    expect(walletTotal(wallet([]))).toBe(0)
    expect(walletTotal(wallet([holding(3), holding(5, { kind: 'org' })]))).toBe(8)
  })

  it('닉네임은 공백을 다듬고 20자로 자른다', () => {
    expect(cleanNickname('  포커   왕 ')).toBe('포커 왕')
    expect(cleanNickname('x'.repeat(40))).toHaveLength(20)
  })

  it('비밀번호: 6자 이상, 서버가 받는 72바이트 이하', () => {
    expect(passwordProblem('12345')).toContain('6자 이상')
    expect(passwordProblem('pass12')).toBeNull()
    expect(passwordProblem('ab'.repeat(32))).toBeNull()
    expect(passwordProblem('ab'.repeat(32) + 'c')).toContain('너무 깁니다')
    expect(passwordProblem('가나'.repeat(12))).toBeNull()
    expect(passwordProblem('가나'.repeat(12) + '다')).toContain('너무 깁니다')
    // 너무 쉬운 값: 한 글자만 되풀이, 차례로 늘어놓은 숫자
    for (const weak of ['111111', 'aaaaaaaa', '가가가가가가', '123456', '0123456789', '987654']) expect(passwordProblem(weak), weak).toContain('너무 쉬운')
    expect(passwordProblem('135790')).toBeNull()
  })

  it('연결 코드와 남은 시간', () => {
    expect(spacedCode('012345')).toBe('012 345')
    expect(leftText(10 * 60_000)).toBe('10분 00초')
    expect(leftText(65_400)).toBe('1분 06초')
    expect(leftText(-5)).toBe('0분 00초')
  })

  it('내역의 이름', () => {
    expect(historyLabel('entry_member')).toBe('게임 참가')
    expect(historyLabel('prize')).toBe('상금')
    expect(historyLabel('send')).toBe('받음')
    expect(historyLabel('something')).toBe('변동')
  })

  it('거절 이유마다 안내 문구가 있다', () => {
    const fallback = walletError({ error: 'unknown' })
    for (const error of ['nickname', 'password', 'weak', 'taken', 'rate', 'bad_login', 'locked', 'bad_password', 'pw_locked', 'session', 'busy']) {
      expect(walletError({ error }), error).not.toBe(fallback)
    }
    // 닉네임이 있는지 알려 주지 않는다: 없는 닉네임과 틀린 비밀번호가 같은 문구
    expect(walletError({ error: 'bad_login' })).toBe('닉네임이나 비밀번호가 맞지 않습니다.')
    expect(walletError({ error: 'locked', wait: 42 })).toContain('42초')
    expect(walletError({ error: 'locked', wait: 300 })).toContain('5분')
    expect(walletError({ error: 'locked' })).toContain('잠시')
    // 한 인터넷에서 너무 많이 시도했을 때는 다른 길을 알려 준다 (매장 와이파이를 함께 쓰는 경우)
    expect(walletError({ error: 'rate' })).toContain('모바일 데이터')
  })
})
