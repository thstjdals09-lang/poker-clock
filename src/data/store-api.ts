// 매장 운영 화면이 쓰는 표 조회·저장. 모든 요청은 로그인한 매장의 권한으로 나가고,
// 서버의 행 수준 보안이 자기 매장의 행만 보여 주고 바꾸게 한다.
import { rpc, unwrap, userError } from '../lib/api'
import { env } from '../lib/env'
import { staff } from '../lib/supabase'
import { MAX_WINDOWS, packRect, sanitizeRect } from '../lib/windows'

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
  reg_close_level: number | null
  reg_close_after_break: boolean
  busts: number
  addons: number
  addon_chips: number | null
  buy_in: number | null
  addon_price: number | null
  guarantee: number | null
  prize_unit: string
  payouts: unknown
  /** 직접 적은 등수별 상금 글자 */
  prize_labels: unknown
  /** 매주 반복할 요일 (0=일 … 6=토). 비어 있으면 반복하지 않는다 */
  repeat_days: number[]
  /** 반복으로 만들어진 게임이면 원본 게임의 id */
  repeat_source_id: string | null
  archived_at: string | null
  created_at: string
}

export interface StructureRow {
  id: string
  name: string
  description: string
  is_default: boolean
  is_template: boolean
  /** 다른 매장이 가져갈 수 있게 공유 */
  is_shared: boolean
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
}

/** 다른 매장이 공유해 둔 스트럭쳐 */
export interface SharedStructure {
  id: string
  name: string
  description: string
  store_name: string
  levels: number
  breaks: number
  total_sec: number
  rows: { kind: 'level' | 'break'; sb: number; bb: number; ante: number; sec: number }[]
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
      .select('kind, small_blind, big_blind, ante, duration_sec, note, is_enabled')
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

/** 멀티 클락 구성: 어떤 클락을 창으로 띄우고, 몇 열로 나눠 놓고, 창을 어디에 두었는지 */
export interface LayoutConfig {
  ids: string[]
  cols: number
  /** 클락 id → 저장할 때의 창 자리 [x, y, 너비, 높이]. 창을 열어 둔 채 저장한 클락만 들어 있다. */
  pos: Record<string, [number, number, number, number]>
}

export interface LayoutRow {
  id: string
  name: string
  config: LayoutConfig
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const idList = (value: unknown): string[] => (Array.isArray(value) ? [...new Set(value.filter((x): x is string => typeof x === 'string' && UUID.test(x)))].slice(0, MAX_WINDOWS) : [])

/** 저장된 값을 그대로 믿지 않고 모양을 확인해 쓴다 */
export function sanitizeLayout(value: unknown): LayoutConfig {
  const v = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>
  const ids = idList(v.ids)
  const cols = Number(v.cols)
  const pos: LayoutConfig['pos'] = {}
  const saved = (typeof v.pos === 'object' && v.pos !== null ? v.pos : {}) as Record<string, unknown>
  for (const id of ids) {
    const rect = sanitizeRect(saved[id])
    if (rect) pos[id] = packRect(rect)
  }
  return { ids, cols: Number.isInteger(cols) && cols >= 0 && cols <= 6 ? cols : 0, pos }
}

export async function loadLayouts(): Promise<LayoutRow[]> {
  const rows = unwrap(await staff().from('multi_layouts').select('id, name, config').order('name')) as { id: string; name: string; config: unknown }[]
  return rows.map((r) => ({ id: r.id, name: r.name, config: sanitizeLayout(r.config) }))
}

export interface DesignRow {
  id: string
  name: string
  /** 저장된 값 그대로. 쓰기 전에 sanitizeDesign 으로 검증한다. */
  config: unknown
  updated_at: string
}

export async function loadDesigns(): Promise<DesignRow[]> {
  return unwrap(await staff().from('designs').select('id, name, config, updated_at').order('name')) as DesignRow[]
}

export async function loadDesign(id: string): Promise<DesignRow | null> {
  return unwrap(await staff().from('designs').select('id, name, config, updated_at').eq('id', id).maybeSingle()) as DesignRow | null
}

const IMAGE_TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' }
export const IMAGE_MAX_BYTES = 5 * 1024 * 1024

/** 이미지를 폴더(매장 id, 관리자는 ADMIN_FOLDER)에 올리고 저장 경로를 돌려준다 */
export async function uploadImage(folder: string, file: File, prefix: string): Promise<string> {
  const ext = IMAGE_TYPES[file.type]
  if (!ext) throw userError('PNG · JPG · WEBP · GIF 이미지만 올릴 수 있습니다.')
  if (file.size > IMAGE_MAX_BYTES) throw userError('이미지는 5MB 이하만 올릴 수 있습니다.')
  const path = `${folder}/${prefix}-${crypto.randomUUID().slice(0, 13)}.${ext}`
  const { error } = await staff().storage.from('images').upload(path, file, { contentType: file.type, upsert: false })
  if (error) {
    if (/row-level security|policy|403|unauthorized/i.test(error.message)) {
      throw userError(folder === ADMIN_FOLDER
        ? '올릴 권한이 없거나 로그인이 만료됐습니다. 다시 로그인해 주세요.'
        : '저장 공간 한도를 넘었거나 올릴 권한이 없습니다. 매장·계정 설정에서 사용량을 확인해 주세요.')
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

/** 배경 이미지를 더 이상 쓰는 곳이 없을 때만 지운다 (디자인을 복제하면 같은 파일을 함께 쓴다) */
export async function removeImageIfUnused(path: string | null | undefined): Promise<void> {
  if (!path) return
  try {
    const client = staff()
    const [designs, tournaments] = await Promise.all([
      client.from('designs').select('id', { count: 'exact', head: true }).eq('config->>bgImage', path),
      client.from('tournaments').select('id', { count: 'exact', head: true }).eq('design_config->>bgImage', path),
    ])
    if (designs.error || tournaments.error) return
    if ((designs.count ?? 0) + (tournaments.count ?? 0) === 0) await removeImage(path)
  } catch {
    // 지우지 못해도 화면 동작에는 영향이 없다
  }
}

// ── 홍보물 ─────────────────────────────────────────────────────────────
export interface PromoRow {
  id: string
  title: string
  body: string
  image_path: string | null
  link_url: string
  starts_on: string | null
  ends_on: string | null
  is_visible: boolean
  /** 서비스 관리자가 내렸다 (매장은 바꿀 수 없다) */
  is_blocked: boolean
  sort_order: number
  created_at: string
}

const PROMO_COLUMNS = 'id, title, body, image_path, link_url, starts_on, ends_on, is_visible, is_blocked, sort_order, created_at'

/** 손님 화면에 나오는 순서대로 */
export async function loadPromos(): Promise<PromoRow[]> {
  return unwrap(await staff().from('promos').select(PROMO_COLUMNS).order('sort_order').order('created_at', { ascending: false }).order('id')) as PromoRow[]
}

/** 관리자: 매장 한 곳의 홍보물 */
export async function loadPromosOf(storeId: string): Promise<PromoRow[]> {
  return unwrap(await staff().from('promos').select(PROMO_COLUMNS).eq('store_id', storeId).order('sort_order').order('created_at', { ascending: false }).order('id')) as PromoRow[]
}

// ── 브레이크 영상 ──────────────────────────────────────────────────────
export interface VideoRow {
  id: string
  title: string
  description: string
  source: 'youtube' | 'upload'
  youtube_id: string | null
  storage_path: string | null
  thumbnail_path: string | null
  size_bytes: number
  is_enabled: boolean
  sort_order: number
  created_at: string
}

/** 관리자의 영상 폴더. 브레이크 영상은 최고 관리자만 등록하고, 모든 매장의 브레이크에 나온다. */
export const ADMIN_FOLDER = 'admin'

/** 최고 관리자만 읽을 수 있다 (매장과 손님은 클락 화면이 받는 목록으로만 본다) */
export async function loadVideos(): Promise<VideoRow[]> {
  return unwrap(await staff().from('break_videos')
    .select('id, title, description, source, youtube_id, storage_path, thumbnail_path, size_bytes, is_enabled, sort_order, created_at')
    .order('sort_order').order('created_at').order('id')) as VideoRow[]
}

export interface StorageUsage {
  used_bytes: number
  quota_bytes: number
}

export const loadStorageUsage = () => rpc<StorageUsage | null>(staff(), 'my_storage_usage')

const VIDEO_TYPES: Record<string, string> = { 'video/mp4': 'mp4', 'video/webm': 'webm' }
/** 무료 요금제의 파일 하나 상한 */
export const VIDEO_MAX_BYTES = 50 * 1024 * 1024

/** 올리기 전에 알 수 있는 문제. 없으면 null. */
export function videoFileProblem(file: { type: string; size: number }): string | null {
  if (!VIDEO_TYPES[file.type]) return 'MP4 · WEBM 영상만 올릴 수 있습니다.'
  if (file.size > VIDEO_MAX_BYTES) return `영상은 ${VIDEO_MAX_BYTES / 1048576}MB 이하만 올릴 수 있습니다. 더 긴 영상은 유튜브에 올린 뒤 주소로 등록해 주세요.`
  if (file.size === 0) return '빈 파일입니다.'
  return null
}

/** 영상을 관리자 폴더에 올리고 저장 경로를 돌려준다. 진행률(0~1)을 알려 준다. 최고 관리자만 올릴 수 있다. */
export async function uploadVideo(folder: string, file: File, onProgress: (ratio: number) => void): Promise<string> {
  const ext = VIDEO_TYPES[file.type]
  if (!ext) throw userError('MP4 · WEBM 영상만 올릴 수 있습니다.')
  const { data } = await staff().auth.getSession()
  const token = data.session?.access_token
  if (!token) throw userError('로그인이 만료됐습니다. 다시 로그인해 주세요.')
  const path = `${folder}/video-${crypto.randomUUID().slice(0, 13)}.${ext}`
  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', `${env.supabaseUrl}/storage/v1/object/videos/${path}`)
    xhr.setRequestHeader('Authorization', `Bearer ${token}`)
    xhr.setRequestHeader('apikey', env.supabaseAnonKey)
    xhr.setRequestHeader('x-upsert', 'false')
    xhr.setRequestHeader('Content-Type', file.type)
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total)
    }
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve()
      if (xhr.status === 413) return reject(userError(`영상은 ${VIDEO_MAX_BYTES / 1048576}MB 이하만 올릴 수 있습니다.`))
      if (xhr.status === 415) return reject(userError('MP4 · WEBM 영상만 올릴 수 있습니다.'))
      if (xhr.status === 401 || xhr.status === 403 || /row-level security|policy|unauthorized/i.test(xhr.responseText)) {
        return reject(userError('올릴 권한이 없거나 로그인이 만료됐습니다. 다시 로그인해 주세요.'))
      }
      reject(new Error(`영상을 올리지 못했습니다 (${xhr.status}).`))
    }
    xhr.onerror = () => reject(new Error('Failed to fetch'))
    xhr.onabort = () => reject(userError('올리기를 취소했습니다.'))
    xhr.send(file)
  })
  return path
}

/** 영상 파일을 지운다. 지웠으면(또는 지울 경로가 없으면) true */
export async function removeVideoFile(path: string | null | undefined): Promise<boolean> {
  if (!path) return true
  try {
    // 권한에 막혀 지우지 못해도 저장소는 오류 없이 빈 목록을 돌려주므로, 실제로 지워진 것이 있는지 본다
    const { data, error } = await staff().storage.from('videos').remove([path])
    return !error && (data?.length ?? 0) > 0
  } catch {
    return false
  }
}

/** 영상 파일의 한 장면을 썸네일(JPEG)로 만든다. 만들지 못하면 null (썸네일 없이 등록한다). */
export async function captureThumbnail(file: File): Promise<File | null> {
  const url = URL.createObjectURL(file)
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.preload = 'auto'
  try {
    const frame = await new Promise<HTMLVideoElement | null>((resolve) => {
      const timer = setTimeout(() => resolve(null), 8000)
      const done = (value: HTMLVideoElement | null) => {
        clearTimeout(timer)
        resolve(value)
      }
      video.onerror = () => done(null)
      video.onloadeddata = () => {
        // 첫 장면은 검은 화면인 경우가 많아 조금 뒤 장면을 쓴다
        const at = Number.isFinite(video.duration) ? Math.min(1, video.duration / 2) : 0
        if (at <= 0) return done(video)
        video.onseeked = () => done(video)
        video.currentTime = at
      }
      video.src = url
    })
    if (!frame || frame.videoWidth === 0) return null
    const scale = Math.min(1, 640 / frame.videoWidth)
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(frame.videoWidth * scale)
    canvas.height = Math.round(frame.videoHeight * scale)
    canvas.getContext('2d')?.drawImage(frame, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.82))
    return blob ? new File([blob], 'thumb.jpg', { type: 'image/jpeg' }) : null
  } catch {
    return null
  } finally {
    video.removeAttribute('src')
    video.load()
    URL.revokeObjectURL(url)
  }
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
