// 좌석 배치: 서버 함수 호출. 바꾸는 일은 모두 함수로만 한다 (서버가 매장과 권한을 확인한다).
import { rpc, userError } from '../lib/api'
import { guest, staff } from '../lib/supabase'
import { SEAT_ERRORS, type PublicSeatChart, type SeatChart, type SeatMove } from './seat-chart'

interface Result { ok: boolean; error?: string; [key: string]: unknown }

/** 서버가 거절한 이유를 안내 문구로 바꿔 던진다 */
async function call<T extends Result>(fn: string, args: Record<string, unknown>): Promise<T> {
  const res = await rpc<T>(staff(), fn, args)
  if (!res.ok) {
    if (res.error === 'no_room' && typeof res.need === 'number' && typeof res.room === 'number') {
      throw userError(`자리가 모자랍니다 (필요 ${res.need}자리, 남은 자리 ${res.room}자리). 테이블 수나 자리 수를 늘려 주세요.`)
    }
    throw userError(SEAT_ERRORS[res.error ?? ''] ?? '처리하지 못했습니다.')
  }
  return res
}

export const loadSeatChart = (tournamentId: string) => rpc<SeatChart | null>(staff(), 'seat_chart', { p_tournament_id: tournamentId })

export const loadPublicSeats = (tournamentId: string) => rpc<PublicSeatChart | null>(guest(), 'public_seats', { p_tournament_id: tournamentId })

export const seatAdd = async (tournamentId: string, names: string[]): Promise<number> =>
  (await call<Result & { added: number }>('seat_add', { p_tournament_id: tournamentId, p_names: names })).added

export const seatSetup = (tournamentId: string, tables: number, size: number) =>
  call('seat_setup', { p_tournament_id: tournamentId, p_tables: tables, p_size: size })

export const seatDraw = async (tournamentId: string, all: boolean): Promise<number> =>
  (await call<Result & { seated: number }>('seat_draw', { p_tournament_id: tournamentId, p_all: all })).seated

export const seatPlayer = (playerId: string, action: 'move' | 'wait' | 'out' | 'back' | 'remove', table?: number, seat?: number) =>
  call<Result & { table: number | null; seat: number | null }>('seat_player', { p_player_id: playerId, p_action: action, p_table: table ?? null, p_seat: seat ?? null })

export const seatBalance = async (tournamentId: string): Promise<SeatMove[]> =>
  (await call<Result & { moves: SeatMove[] }>('seat_balance', { p_tournament_id: tournamentId })).moves

export const seatTable = async (tournamentId: string, table: number, open: boolean): Promise<SeatMove[]> =>
  (await call<Result & { moves: SeatMove[] }>('seat_table', { p_tournament_id: tournamentId, p_table: table, p_open: open })).moves

export const seatSetPublic = (tournamentId: string, open: boolean) =>
  rpc<null>(staff(), 'seat_set_public', { p_tournament_id: tournamentId, p_public: open })

export const seatClear = (tournamentId: string) => rpc<number>(staff(), 'seat_clear', { p_tournament_id: tournamentId })
