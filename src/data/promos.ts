// 홍보물·매장 안내 정보에 쓰는 계산 (화면과 무관한 순수 함수: 시험이 그대로 가져다 쓴다).
import type { StoreLink } from './types.ts'

export const PROMO_LIMIT = 30
export const LINK_LIMIT = 6
export const LINK_LABEL_MAX = 20
export const URL_MAX = 300

/** 서버(app.url_ok)와 같은 규칙: http(s) 주소만, 공백·따옴표·꺾쇠 없음 */
export const isHttpUrl = (value: string): boolean => value.length <= URL_MAX && /^https?:\/\/[^\s"<>]+$/i.test(value)

/** 사람이 적은 주소를 다듬는다: 앞뒤 공백을 떼고, "instagram.com/…" 처럼 앞부분을 빼고 적었으면 https:// 를 붙인다 */
export function normalizeUrl(input: string): string {
  const v = input.trim()
  if (v === '') return ''
  if (/^https?:\/\//i.test(v)) return v
  // 다른 방식의 주소(javascript:, mailto: 등)는 고치지 않는다. 그대로 두면 검사에서 걸러진다.
  if (/^[a-z][a-z0-9+.-]*:/i.test(v)) return v
  return `https://${v}`
}

/** 서버에서 온 값을 화면에 쓸 수 있는 링크만 남긴다 (모양이 다르거나 http(s) 가 아니면 버린다) */
export function cleanLinks(input: unknown): StoreLink[] {
  if (!Array.isArray(input)) return []
  const out: StoreLink[] = []
  for (const item of input) {
    if (!item || typeof item !== 'object') continue
    const { label, url } = item as Record<string, unknown>
    if (typeof label !== 'string' || typeof url !== 'string') continue
    const name = label.trim().slice(0, LINK_LABEL_MAX)
    if (name === '' || !isHttpUrl(url)) continue
    out.push({ label: name, url })
    if (out.length >= LINK_LIMIT) break
  }
  return out
}

/** 한국 날짜 "2027-01-12" (홍보 기간은 날짜 단위, 한국 시간 기준) */
export function seoulDate(ms: number): string {
  return new Date(ms + 9 * 3600_000).toISOString().slice(0, 10)
}

const md = (date: string): string => {
  const [, m, d] = date.split('-').map(Number)
  return `${m}.${d}`
}

/** 두 날짜 사이의 날 수 (b - a) */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400_000)
}

export interface Period {
  starts_on: string | null
  ends_on: string | null
}

/** "1.12 ~ 1.31" / "1.31까지" / "1.12부터" / "" (기간 없음) */
export function periodLabel(p: Period): string {
  if (p.starts_on && p.ends_on) return p.starts_on === p.ends_on ? md(p.starts_on) : `${md(p.starts_on)} ~ ${md(p.ends_on)}`
  if (p.ends_on) return `${md(p.ends_on)}까지`
  if (p.starts_on) return `${md(p.starts_on)}부터`
  return ''
}

/** 곧 끝나는 홍보물에 붙이는 말: "오늘까지" / "D-3" (7일 안쪽만). 그 밖에는 "" */
export function endingLabel(p: Period, today: string): string {
  if (!p.ends_on) return ''
  const left = daysBetween(today, p.ends_on)
  if (left < 0 || left > 7) return ''
  return left === 0 ? '오늘까지' : `D-${left}`
}

export type PromoState = 'live' | 'upcoming' | 'ended' | 'hidden' | 'blocked'

export interface PromoFlags extends Period {
  is_visible: boolean
  is_blocked: boolean
}

/** 운영 화면에 보여 줄 상태. 손님에게 보이는 것은 live 뿐이다 (서버의 app.promo_live 와 같은 규칙). */
export function promoState(p: PromoFlags, today: string): PromoState {
  if (p.is_blocked) return 'blocked'
  if (!p.is_visible) return 'hidden'
  if (p.starts_on && p.starts_on > today) return 'upcoming'
  if (p.ends_on && p.ends_on < today) return 'ended'
  return 'live'
}

/** 전화 걸기 주소. 번호로 볼 수 없으면 null (그때는 글자로만 보여 준다). */
export function telHref(phone: string): string | null {
  const digits = phone.replace(/[^0-9+]/g, '')
  return /^\+?[0-9]{7,15}$/.test(digits) ? `tel:${digits}` : null
}

/** 주소로 지도 앱을 여는 주소 */
export function mapLinks(address: string): { naver: string; kakao: string } | null {
  const q = address.trim()
  if (q === '') return null
  return {
    naver: `https://map.naver.com/p/search/${encodeURIComponent(q)}`,
    kakao: `https://map.kakao.com/link/search/${encodeURIComponent(q)}`,
  }
}
