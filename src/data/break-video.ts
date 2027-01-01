// 브레이크 영상: 설정 값 검증, 유튜브 주소 해석, 이번 브레이크에 틀 영상 고르기.
import type { ClockView } from '../engine/clock.ts'
import type { BreakVideoSetting, ClockData, VideoInfo } from './types.ts'

export const BREAK_VIDEO_MODES = ['none', 'single', 'sequence', 'random'] as const
export type BreakVideoMode = (typeof BREAK_VIDEO_MODES)[number]

export const BREAK_VIDEO_MODE_LABEL: Record<BreakVideoMode, string> = {
  none: '영상 없이 클락만',
  single: '한 영상만',
  sequence: '브레이크마다 차례로',
  random: '브레이크마다 무작위',
}

/** 한 토너먼트에 고를 수 있는 영상 수 */
export const BREAK_VIDEO_MAX = 20

export const NO_BREAK_VIDEO: BreakVideoSetting = { mode: 'none', ids: [], loop: true, autoplay: true, sound: false }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** 저장된 값은 믿지 않고 항상 이 함수를 거친다 */
export function sanitizeBreakVideo(raw: unknown): BreakVideoSetting {
  if (raw === null || typeof raw !== 'object') return { ...NO_BREAK_VIDEO }
  const r = raw as Record<string, unknown>
  const mode = (BREAK_VIDEO_MODES as readonly unknown[]).includes(r.mode) ? (r.mode as BreakVideoMode) : 'none'
  const ids: string[] = []
  if (Array.isArray(r.ids)) {
    for (const id of r.ids) {
      if (typeof id === 'string' && UUID.test(id) && !ids.includes(id) && ids.length < BREAK_VIDEO_MAX) ids.push(id)
    }
  }
  return {
    mode,
    ids,
    loop: typeof r.loop === 'boolean' ? r.loop : NO_BREAK_VIDEO.loop,
    autoplay: typeof r.autoplay === 'boolean' ? r.autoplay : NO_BREAK_VIDEO.autoplay,
    sound: typeof r.sound === 'boolean' ? r.sound : NO_BREAK_VIDEO.sound,
  }
}

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/

/** 유튜브 주소(또는 영상 id)에서 영상 id 를 꺼낸다. 알아볼 수 없으면 null. */
export function youtubeIdOf(input: string): string | null {
  const text = input.trim()
  if (YOUTUBE_ID.test(text)) return text
  let url: URL
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`)
  } catch {
    return null
  }
  const host = url.hostname.toLowerCase().replace(/^(www\.|m\.|music\.)/, '')
  let id: string | null = null
  if (host === 'youtu.be') {
    id = url.pathname.split('/')[1] ?? null
  } else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    const parts = url.pathname.split('/').filter(Boolean)
    if (parts[0] === 'watch') id = url.searchParams.get('v')
    else if (['embed', 'shorts', 'live', 'v'].includes(parts[0] ?? '')) id = parts[1] ?? null
  }
  return id !== null && YOUTUBE_ID.test(id) ? id : null
}

export const youtubeThumb = (id: string): string => `https://i.ytimg.com/vi/${id}/hqdefault.jpg`

/** 글자를 고르게 흩은 숫자 (같은 입력이면 어느 기기에서나 같은 값) */
function hash(text: string): number {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

/**
 * 지금 브레이크에 틀 영상. 브레이크가 아니거나 틀 영상이 없으면 null.
 * 기기마다 다르게 고르지 않는다: 같은 브레이크에는 모든 화면이 같은 영상을 튼다 ("무작위"도 클락과 브레이크 번호로 정해진다).
 *   1) 스트럭쳐에서 이 브레이크에 지정한 영상
 *   2) 토너먼트의 브레이크 영상 설정 (한 영상 / 차례로 / 무작위)
 */
export function pickBreakVideo(
  clock: Pick<ClockData, 'id' | 'videos' | 'break_video'>,
  view: Pick<ClockView, 'isBreak' | 'adhocBreak' | 'status' | 'segment' | 'index'>,
): VideoInfo | null {
  if (!view.isBreak || view.status === 'finished') return null
  const videos = clock.videos ?? []
  if (videos.length === 0) return null
  const byId = new Map(videos.map((v) => [v.id, v]))

  const segment = view.segment
  if (!view.adhocBreak && segment?.k === 'B' && segment.vid) {
    const own = byId.get(segment.vid)
    if (own) return own
  }

  const setting = sanitizeBreakVideo(clock.break_video)
  if (setting.mode === 'none') return null
  // 꺼 두었거나 지운 영상은 서버가 목록에서 빼고 준다
  const pool = setting.ids.map((id) => byId.get(id)).filter((v): v is VideoInfo => v !== undefined)
  if (pool.length === 0) return null
  if (setting.mode === 'single') return pool[0]

  // 스트럭쳐의 브레이크는 브레이크 번호, 즉석 브레이크는 그때의 단계 위치로 센다
  const ordinal = !view.adhocBreak && segment?.k === 'B' ? segment.n - 1 : view.index
  if (setting.mode === 'sequence') return pool[ordinal % pool.length]
  return pool[hash(`${clock.id}:${view.adhocBreak ? 'a' : 'b'}:${ordinal}`) % pool.length]
}
