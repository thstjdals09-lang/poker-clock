// 티켓: 서버 함수 호출. 읽기와 쓰기 모두 함수로만 한다 (서버가 매장과 권한을 확인한다).
import { rpc, userError } from '../lib/api'
import { staff } from '../lib/supabase'
import { ticketError, type AdminTicketMember, type LedgerRow, type TicketDesk, type TicketMember, type TicketMemberList, type TicketSend, type TicketStoreSummary } from './ticket-model'

interface Result { ok: boolean; error?: string; [key: string]: unknown }

/** 서버가 거절한 이유를 안내 문구로 바꿔 던진다 */
async function call<T extends Result>(fn: string, args: Record<string, unknown>): Promise<T> {
  const res = await rpc<T>(staff(), fn, args)
  if (!res.ok) throw userError(ticketError(res))
  return res
}

// ── 매장 ──
export const loadTicketDesk = (tournamentId: string) => rpc<TicketDesk | null>(staff(), 'ticket_desk', { p_tournament_id: tournamentId })

export const searchTicketMembers = (query: string) => rpc<TicketMemberList>(staff(), 'ticket_member_search', { p_query: query })

/** 같은 이름이 이미 있으면 그 회원을 돌려준다 (새로 만들지 않는다) */
export async function ticketMemberAdd(name: string, memo = ''): Promise<{ member: TicketMember; existed: boolean }> {
  const res = await rpc<Result & { member?: TicketMember }>(staff(), 'ticket_member_add', { p_name: name, p_memo: memo })
  if (res.ok && res.member) return { member: res.member, existed: false }
  if (res.error === 'exists' && res.member) return { member: res.member, existed: true }
  throw userError(ticketError(res))
}

export const ticketMemberUpdate = (memberId: string, name: string, memo: string) =>
  call('ticket_member_update', { p_member_id: memberId, p_name: name, p_memo: memo })

export const ticketMemberRemove = (memberId: string) => call('ticket_member_remove', { p_member_id: memberId })

export const ticketSetup = (tournamentId: string, cost: number) => call('ticket_setup', { p_tournament_id: tournamentId, p_cost: cost })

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

// ── 최고 관리자 ──
export const loadAdminTickets = async (): Promise<TicketStoreSummary[]> =>
  (await rpc<{ stores: TicketStoreSummary[] }>(staff(), 'admin_tickets')).stores

export const adminTicketIssue = (storeId: string, count: number, memo: string) =>
  call('admin_ticket_issue', { p_store_id: storeId, p_count: count, p_memo: memo })

export const adminTicketRevoke = (storeId: string, count: number, memo: string) =>
  call('admin_ticket_revoke', { p_store_id: storeId, p_count: count, p_memo: memo })

export interface LedgerFilter { storeId: string | null; memberId: string | null; kind: string | null }

export const loadLedger = (filter: LedgerFilter, before: number | null, limit = 50) =>
  rpc<{ rows: LedgerRow[]; more: boolean }>(staff(), 'admin_ticket_ledger', {
    p_store_id: filter.storeId, p_member_id: filter.memberId, p_kind: filter.kind, p_before: before, p_limit: limit,
  })

export const loadAdminTicketMembers = (storeId: string, query = '') =>
  rpc<AdminTicketMember[]>(staff(), 'admin_ticket_members', { p_store_id: storeId, p_query: query })
