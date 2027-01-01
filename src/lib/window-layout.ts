// 클락 창의 이름과 자리 계산. 브라우저 없이도 도는 순수 함수만 둔다 (단위 시험이 그대로 가져다 쓴다).

export interface Rect { x: number; y: number; w: number; h: number }

/** view = 클락만 보이는 창 (TV·모니터용) · ctl = 운영자의 조작 창 */
export type WindowKind = 'view' | 'ctl'

/** 클락 창의 이름 모양 */
export const WINDOW_NAME = /^pc-(view|ctl)-[0-9a-f-]{36}$/
export const windowName = (kind: WindowKind, clockId: string): string => `pc-${kind}-${clockId}`

/** 한 번에 열 수 있는 창 수. 창마다 실시간 연결을 하나씩 쓴다. */
export const MAX_WINDOWS = 12

// ── 자리 계산 ───────────────────────────────────────────────────────────

/** 개수에 맞는 열 수 (가로 화면 기준) */
export function autoColumns(count: number): number {
  if (count <= 1) return 1
  if (count <= 4) return 2
  if (count <= 9) return 3
  return 4
}

/** 화면(area)을 바둑판으로 나눠 창 count 개의 자리를 정한다. cols 가 0 이면 개수에 맞춘다. */
export function tileRects(count: number, cols: number, area: Rect): Rect[] {
  if (count <= 0) return []
  const columns = Math.min(count, cols > 0 ? Math.floor(cols) : autoColumns(count))
  const rows = Math.ceil(count / columns)
  const w = Math.floor(area.w / columns)
  const h = Math.floor(area.h / rows)
  return Array.from({ length: count }, (_, i) => ({ x: area.x + (i % columns) * w, y: area.y + Math.floor(i / columns) * h, w, h }))
}

/** 저장해 둔 창 자리 [x, y, w, h]. 모양이 틀리거나 터무니없는 값이면 null. */
export function sanitizeRect(value: unknown): Rect | null {
  if (!Array.isArray(value) || value.length !== 4 || !value.every((n) => typeof n === 'number' && Number.isFinite(n))) return null
  const [x, y, w, h] = (value as number[]).map(Math.round)
  if (Math.abs(x) > 50_000 || Math.abs(y) > 50_000 || w < 200 || w > 20_000 || h < 150 || h > 20_000) return null
  return { x, y, w, h }
}

export const packRect = (r: Rect): [number, number, number, number] => [r.x, r.y, r.w, r.h]

/** rect 가 area 안에 (거의) 들어 있는가 */
export const insideArea = (r: Rect, area: Rect, slack = 24): boolean =>
  r.x >= area.x - slack && r.y >= area.y - slack && r.x + r.w <= area.x + area.w + slack && r.y + r.h <= area.y + area.h + slack
