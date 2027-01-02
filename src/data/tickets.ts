// 티켓: 서버 함수 호출. 읽기와 쓰기 모두 함수로만 한다 (서버가 매장과 권한을 확인한다).
import { ApiError, rpc, userError } from '../lib/api'
import { staff } from '../lib/supabase'
import { ticketError, type AdminTicketMember, type AdminTickets, type LedgerRow, type TicketDesk, type TicketMember, type TicketMemberList, type TicketSend } from './ticket-model'

interface Result { ok: boolean; error?: string; [key: string]: unknown }

/** 서버가 거절한 이유를 안내 문구로 바꿔 던진다 */
async function call<T extends Result>(fn: string, args: Record<string, unknown>): Promise<T> {
  const res = await rpc<T>(staff(), fn, args)
  if (!res.ok) throw userError(ticketError(res))
  return res
}

// ── 매장 ──
export const loadTicketDesk = (tournamentId: string) => rpc<TicketDesk | null>(staff(), 'ticket_desk', { p_tournament_id: tournamentId })

/** orgId 가 없으면 이 매장의 회원, 있으면 그 대회사의 회원 명단 (협력 매장만 볼 수 있다) */
export const searchTicketMembers = (query: string, orgId: string | null = null) =>
  rpc<TicketMemberList>(staff(), 'ticket_member_search', { p_query: query, p_org_id: orgId })

/**
 * 티켓 화면의 명단. 보던 대회사 티켓을 더는 쓸 수 없게 됐으면(서버가 협력 매장이 아니라고 거절)
 * 오류를 내는 대신 매장 명단을 주고 lost 로 알린다. 통신 오류 같은 다른 오류는 그대로 던진다.
 * (서버의 ticket_member_search 가 내는 문구 'not a partner store' 로 가린다. 그 문구를 바꾸면 여기도 바꾼다)
 */
export async function loadTicketRoster(query: string, orgId: string | null): Promise<TicketMemberList> {
  try {
    return await searchTicketMembers(query, orgId)
  } catch (err) {
    if (orgId === null || !(err instanceof ApiError) || !/not a partner store/.test(err.message)) throw err
    // 화면이 곧 매장 티켓(빈 검색어)으로 돌아가므로 그 명단을 준다
    return { ...(await searchTicketMembers('', null)), lost: true }
  }
}

/** 같은 이름이 이미 있으면 그 회원을 돌려준다 (새로 만들지 않는다) */
export async function ticketMemberAdd(name: string, memo = '', orgId: string | null = null): Promise<{ member: TicketMember; existed: boolean }> {
  const res = await rpc<Result & { member?: TicketMember }>(staff(), 'ticket_member_add', { p_name: name, p_memo: memo, p_org_id: orgId })
  if (res.ok && res.member) return { member: res.member, existed: false }
  if (res.error === 'exists' && res.member) return { member: res.member, existed: true }
  throw userError(ticketError(res))
}

export const ticketMemberUpdate = (memberId: string, name: string, memo: string) =>
  call('ticket_member_update', { p_member_id: memberId, p_name: name, p_memo: memo })

export const ticketMemberRemove = (memberId: string) => call('ticket_member_remove', { p_member_id: memberId })

/** 참가 티켓 수와 종류 (orgId: null 이면 매장 티켓, 있으면 그 대회사 티켓) */
export const ticketSetup = (tournamentId: string, cost: number, orgId: string | null) =>
  call('ticket_setup', { p_tournament_id: tournamentId, p_cost: cost, p_org_id: orgId, p_set_org: true })

export const ticketEnter = (tournamentId: string, memberId: string | null, source: 'member' | 'stock', again = false) =>
  call<Result & { entry_id: string; entries: number }>('ticket_enter', { p_tournament_id: tournamentId, p_member_id: memberId, p_source: source, p_again: again })

export const ticketEntryLink = (entryId: string, memberId: string) => call('ticket_entry_link', { p_entry_id: entryId, p_member_id: memberId })

export const ticketEntryCancel = (entryId: string) => call('ticket_entry_cancel', { p_entry_id: entryId })

/** 회원에게 티켓 보내기 (매장 재고에서). 게임을 붙이면 그 게임의 상금으로 적힌다. 운영자만 */
export const ticketSend = (memberId: string, count: number, tournamentId: string | null = null, memo = '') =>
  call('ticket_send', { p_member_id: memberId, p_count: count, p_tournament_id: tournamentId, p_memo: memo })

export const ticketSendCancel = (sendId: string) => call('ticket_send_cancel', { p_send_id: sendId })

/** 게임 없이 보낸 티켓 (새 것부터) */
export const loadTicketSends = () => rpc<TicketSend[]>(staff(), 'ticket_send_list')

/**
 * 손님이 보여 준 연결 코드로 이 회원 줄에 손님 지갑을 잇는다.
 * confirm 이 false 면 코드의 주인(닉네임)만 알려 준다: 화면이 직원에게 맞는 손님인지 묻는다.
 */
export const ticketWalletLink = (memberId: string, code: string, confirm: boolean) =>
  call<Result & { nickname: string }>('ticket_wallet_link', { p_member_id: memberId, p_code: code, p_confirm: confirm })

/** 지갑 연결 끊기 (운영자) */
export const ticketWalletUnlink = (memberId: string) => call('ticket_wallet_unlink', { p_member_id: memberId })

// ── 최고 관리자 ──
export const loadAdminTickets = () => rpc<AdminTickets>(staff(), 'admin_tickets')

/** orgId 가 있으면 그 대회사 티켓 (협력 매장에만 발부할 수 있다) */
export const adminTicketIssue = (storeId: string, count: number, memo: string, orgId: string | null = null) =>
  call('admin_ticket_issue', { p_store_id: storeId, p_count: count, p_memo: memo, p_org_id: orgId })

export const adminTicketRevoke = (storeId: string, count: number, memo: string, orgId: string | null = null) =>
  call('admin_ticket_revoke', { p_store_id: storeId, p_count: count, p_memo: memo, p_org_id: orgId })

/** 대회사 만들기(id 없음)·이름 바꾸기·켜고 끄기 */
export const adminTicketOrgSave = (id: string | null, name: string, isActive: boolean) =>
  call<Result & { id: string }>('admin_ticket_org_save', { p_id: id, p_name: name, p_is_active: isActive })

/** 협력 매장 넣기·빼기 */
export const adminTicketOrgPartner = (orgId: string, storeId: string, on: boolean) =>
  call('admin_ticket_org_partner', { p_org_id: orgId, p_store_id: storeId, p_on: on })

export interface LedgerFilter { storeId: string | null; memberId: string | null; kind: string | null; orgId: string | null }

export const loadLedger = (filter: LedgerFilter, before: number | null, limit = 50) =>
  rpc<{ rows: LedgerRow[]; more: boolean }>(staff(), 'admin_ticket_ledger', {
    p_store_id: filter.storeId, p_member_id: filter.memberId, p_kind: filter.kind, p_before: before, p_limit: limit, p_org_id: filter.orgId,
  })

/** orgId 가 있으면 그 대회사의 회원 명단 (storeId 는 쓰이지 않는다) */
export const loadAdminTicketMembers = (storeId: string | null, query = '', orgId: string | null = null) =>
  rpc<AdminTicketMember[]>(staff(), 'admin_ticket_members', { p_store_id: storeId, p_query: query, p_org_id: orgId })
