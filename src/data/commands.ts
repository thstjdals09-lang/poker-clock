// 클락 조작 요청.
// 화면이 본 버전(version)을 함께 보낸다. 그 사이 다른 화면이 먼저 조작했으면 서버가 거절하고 최신 상태를 돌려준다
// (두 운영 화면이 동시에 "다음 레벨"을 눌러 두 레벨이 넘어가는 일을 막는다).
import { ApiError, rpc } from '../lib/api'
import { staff } from '../lib/supabase'
import type { ClockData } from './types'

export type ClockCommand =
  | 'start' | 'pause' | 'resume' | 'next' | 'prev' | 'goto' | 'reset_level' | 'adjust'
  | 'break_start' | 'break_end' | 'finish' | 'reopen' | 'reset' | 'set_timeline' | 'undo' | 'restore'

interface CommandResponse {
  ok: boolean
  error?: string
  clock?: ClockData
}

const MESSAGES: Record<string, string> = {
  conflict: '다른 화면에서 먼저 조작했습니다. 바뀐 상태를 확인하고 다시 눌러 주세요.',
  invalid_state: '지금 상태에서는 할 수 없는 조작입니다.',
  invalid_args: '입력한 값이 올바르지 않습니다.',
  not_allowed: '이 게임은 수동 레벨 변경이 꺼져 있습니다. 운영자가 스트럭쳐 설정에서 켤 수 있습니다.',
  empty_structure: '레벨이 없는 스트럭쳐입니다. 스트럭쳐에 레벨을 추가해 주세요.',
  nothing_to_undo: '되돌릴 조작이 없습니다.',
  not_found: '대상을 찾을 수 없습니다. 이미 삭제되었을 수 있습니다.',
  forbidden: '직원 계정으로는 할 수 없는 조작입니다. 운영자가 한 초기화·스트럭쳐 변경은 직원이 되돌릴 수 없습니다. 운영자에게 요청해 주세요.',
}

/** 조작이 거절됐을 때의 오류. 서버가 준 최신 클락이 있으면 함께 담는다. */
export class CommandError extends ApiError {
  reason: string
  clock: ClockData | undefined
  constructor(reason: string, clock?: ClockData) {
    super(MESSAGES[reason] ?? '조작하지 못했습니다.', 'message')
    this.reason = reason
    this.clock = clock
  }
}

export async function clockCommand(
  clock: Pick<ClockData, 'id' | 'version'>,
  cmd: ClockCommand,
  args: Record<string, unknown> = {},
): Promise<ClockData> {
  const res = await rpc<CommandResponse>(staff(), 'clock_command', {
    p_clock_id: clock.id, p_cmd: cmd, p_expected_version: clock.version, p_args: args,
  })
  if (!res.ok || !res.clock) throw new CommandError(res.error ?? 'unknown', res.clock)
  return res.clock
}

/**
 * 스트럭쳐를 클락들에 적용한다 (클락은 스트럭쳐의 사본을 갖고 있다).
 * 버전 확인 없이 보낸다: 설정 화면에서 하는 일이라 조작 화면의 동시 조작과 겨루지 않는다.
 * 실패한 클락이 있으면 그 수를 돌려준다.
 */
export async function applyStructure(clockIds: string[], structureId: string): Promise<number> {
  let failed = 0
  for (const id of clockIds) {
    const res = await rpc<CommandResponse>(staff(), 'clock_command', {
      p_clock_id: id, p_cmd: 'set_timeline', p_expected_version: null, p_args: { structure_id: structureId },
    })
    if (!res.ok) failed += 1
  }
  return failed
}

interface GroupResponse {
  ok: boolean
  error?: string
  results?: { id: string; ok: boolean; error?: string | null; clock?: ClockData | null }[]
}

/** 묶음의 모든 클락에 같은 조작 */
export async function groupCommand(groupId: string, cmd: ClockCommand, args: Record<string, unknown> = {}): Promise<GroupResponse> {
  return rpc<GroupResponse>(staff(), 'group_command', { p_group_id: groupId, p_cmd: cmd, p_args: args })
}
