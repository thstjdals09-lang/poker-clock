// 화면에서 난 오류를 서버에 남긴다 (관리자 화면의 "화면 오류"에서 본다).
// 보내는 것: 오류 글, 어디서 났는지(코드 위치), 화면 주소의 종류, 브라우저 종류. 사람을 알아볼 수 있는 값은 보내지 않는다.
import { ApiError } from './api'
import { guest } from './supabase'

const MAX_PER_LOAD = 5
let sent = 0

/** 주소에서 매장·게임을 가리키는 부분과 열쇠를 지운다: "#/c/1234…?k=…" → "#/c/:id" */
export const routeKind = (hash: string): string =>
  hash.split('?')[0].replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':id').replace(/^(#\/s\/)[^/]+/, '$1:slug').slice(0, 200)

/** 브라우저와 기기 종류만: "Chrome/131 Android" */
export function agentKind(ua: string): string {
  const browser = ua.match(/(SamsungBrowser|Edg|OPR|Firefox|Chrome|CriOS|Version)\/(\d+)/)
  const device = ua.match(/Android|iPhone|iPad|Windows|Macintosh|Linux/)
  return [browser ? `${browser[1] === 'Version' ? 'Safari' : browser[1]}/${browser[2]}` : 'unknown', device?.[0] ?? ''].join(' ').trim()
}

export function reportError(err: unknown) {
  // 서버가 돌려준 안내(입력 오류, 권한 없음 등)와 끊긴 연결은 화면의 오류가 아니다
  if (err instanceof ApiError) return
  const e = err instanceof Error ? err : new Error(typeof err === 'string' ? err : 'unknown error')
  if (/Failed to fetch|NetworkError|Load failed|dynamically imported module/i.test(e.message)) return
  if (sent >= MAX_PER_LOAD) return
  sent += 1
  void guest().rpc('report_error', {
    p: { message: `${e.name}: ${e.message}`, stack: e.stack ?? '', path: routeKind(window.location.hash), agent: agentKind(navigator.userAgent) },
  }).then(() => {}, () => {})
}

export function startErrorReporting() {
  window.addEventListener('error', (ev) => reportError(ev.error ?? ev.message))
  window.addEventListener('unhandledrejection', (ev) => reportError(ev.reason))
}
