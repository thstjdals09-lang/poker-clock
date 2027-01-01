// 매장 운영 화면이 쓰는 표 조회·저장. 모든 요청은 로그인한 매장의 권한으로 나가고,
// 서버의 행 수준 보안이 자기 매장의 행만 보여 주고 바꾸게 한다.
import { rpc, unwrap, userError } from '../lib/api'
import { staff } from '../lib/supabase'

export interface TournamentRow {
  id: string
  store_id: string
  name: string
  description: string
  logo_path: string | null
  event_date: string | null
  start_at: string | null
  auto_start: boolean
  entries: number | null
  starting_chips: number | null
  structure_id: string | null
  design_id: string | null
  design_config: unknown
  break_video: unknown
  is_public: boolean
  archived_at: string | null
  created_at: string
}

export interface StructureRow {
  id: string
  name: string
  description: string
  is_default: boolean
  is_template: boolean
  auto_advance: boolean
  allow_manual: boolean
  after_last: 'hold' | 'repeat' | 'finish'
  updated_at: string
}

export interface LevelRow {
  kind: 'level' | 'break'
  small_blind: number
  big_blind: number
  ante: number
  duration_sec: number
  note: string
  is_enabled: boolean
  video_id: string | null
}

export interface StructureSummary extends StructureRow {
  levels: number
  breaks: number
  total_sec: number
}

export async function loadTournaments(): Promise<TournamentRow[]> {
  return unwrap(await staff().from('tournaments').select('*').order('created_at', { ascending: false })) as TournamentRow[]
}

export async function loadTournament(id: string): Promise<TournamentRow | null> {
  return unwrap(await staff().from('tournaments').select('*').eq('id', id).maybeSingle()) as TournamentRow | null
}

export async function loadStructures(): Promise<StructureSummary[]> {
  const rows = unwrap(
    await staff().from('structures').select('*, structure_levels(kind, is_enabled, duration_sec)').order('is_default', { ascending: false }).order('name'),
  ) as (StructureRow & { structure_levels: { kind: string; is_enabled: boolean; duration_sec: number }[] })[]
  return rows.map(({ structure_levels, ...s }) => {
    const on = structure_levels.filter((l) => l.is_enabled)
    return {
      ...s,
      levels: on.filter((l) => l.kind === 'level').length,
      breaks: on.filter((l) => l.kind === 'break').length,
      total_sec: on.reduce((sum, l) => sum + l.duration_sec, 0),
    }
  })
}

export async function loadStructure(id: string): Promise<{ structure: StructureRow; levels: LevelRow[] } | null> {
  const client = staff()
  const structure = unwrap(await client.from('structures').select('*').eq('id', id).maybeSingle()) as StructureRow | null
  if (!structure) return null
  const levels = unwrap(
    await client.from('structure_levels')
      .select('kind, small_blind, big_blind, ante, duration_sec, note, is_enabled, video_id')
      .eq('structure_id', id).order('position'),
  ) as LevelRow[]
  return { structure, levels: levels.map((l) => ({ ...l, small_blind: Number(l.small_blind), big_blind: Number(l.big_blind), ante: Number(l.ante) })) }
}

export interface StructureInput extends Omit<StructureRow, 'id' | 'updated_at'> {
  levels: LevelRow[]
}

export const saveStructure = (id: string | null, input: StructureInput) =>
  rpc<string>(staff(), 'save_structure', { p_id: id, p: input })

export interface GroupRow {
  id: string
  name: string
}

export async function loadGroups(): Promise<GroupRow[]> {
  return unwrap(await staff().from('clock_groups').select('id, name').order('created_at')) as GroupRow[]
}

/** 멀티 클락 화면 구성: 어떤 클락을, 몇 열로, 무엇을 크게 */
export interface LayoutConfig {
  ids: string[]
  cols: number
  big: string[]
}

export interface LayoutRow {
  id: string
  name: string
  config: LayoutConfig
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const idList = (value: unknown): string[] => (Array.isArray(value) ? [...new Set(value.filter((x): x is string => typeof x === 'string' && UUID.test(x)))].slice(0, 24) : [])

/** 저장된 값을 그대로 믿지 않고 모양을 확인해 쓴다 */
export function sanitizeLayout(value: unknown): LayoutConfig {
  const v = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>
  const ids = idList(v.ids)
  const cols = Number(v.cols)
  return { ids, cols: Number.isInteger(cols) && cols >= 0 && cols <= 6 ? cols : 0, big: idList(v.big).filter((id) => ids.includes(id)) }
}

export async function loadLayouts(): Promise<LayoutRow[]> {
  const rows = unwrap(await staff().from('multi_layouts').select('id, name, config').order('name')) as { id: string; name: string; config: unknown }[]
  return rows.map((r) => ({ id: r.id, name: r.name, config: sanitizeLayout(r.config) }))
}

const IMAGE_TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' }
export const IMAGE_MAX_BYTES = 5 * 1024 * 1024

/** 이미지를 매장 폴더에 올리고 저장 경로를 돌려준다 */
export async function uploadImage(storeId: string, file: File, prefix: string): Promise<string> {
  const ext = IMAGE_TYPES[file.type]
  if (!ext) throw userError('PNG · JPG · WEBP · GIF 이미지만 올릴 수 있습니다.')
  if (file.size > IMAGE_MAX_BYTES) throw userError('이미지는 5MB 이하만 올릴 수 있습니다.')
  const path = `${storeId}/${prefix}-${crypto.randomUUID().slice(0, 13)}.${ext}`
  const { error } = await staff().storage.from('images').upload(path, file, { contentType: file.type, upsert: false })
  if (error) {
    if (/row-level security|policy|403|unauthorized/i.test(error.message)) {
      throw userError('저장 공간 한도를 넘었거나 올릴 권한이 없습니다. 매장·계정 설정에서 사용량을 확인해 주세요.')
    }
    throw error
  }
  return path
}

/** 더 이상 쓰지 않는 파일을 지운다. 실패해도 화면 동작에는 영향이 없다. */
export async function removeImage(path: string | null | undefined): Promise<void> {
  if (!path) return
  await staff().storage.from('images').remove([path]).catch(() => {})
}

/** "2027-01-03" + "19:00" → 기기 시간대의 그 시각 (ISO). 시간이 없으면 null. */
export function combineDateTime(date: string, time: string): string | null {
  if (!date || !time) return null
  const d = new Date(`${date}T${time}:00`)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

export function splitDateTime(iso: string | null): { date: string; time: string } {
  if (!iso) return { date: '', time: '' }
  const d = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, '0')
  return { date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, time: `${pad(d.getHours())}:${pad(d.getMinutes())}` }
}

export function formatDuration(totalSec: number): string {
  const h = Math.floor(totalSec / 3600)
  const m = Math.round((totalSec % 3600) / 60)
  return h > 0 ? `${h}시간${m > 0 ? ` ${m}분` : ''}` : `${m}분`
}
