// 화면을 본 횟수 세기. 누가 봤는지는 보내지 않고(식별자 없음) "이 화면이 한 번 열렸다"만 알린다.
// 같은 탭에서 같은 화면은 한 번만 센다.
import { guest } from './supabase'

type Kind = 'lobby' | 'schedule' | 'store' | 'clock'
const seen = new Set<string>()

export function trackView(kind: Kind, storeId?: string) {
  const key = `${kind}:${storeId ?? ''}`
  if (seen.has(key)) return
  seen.add(key)
  try {
    if (sessionStorage.getItem(`oh-v:${key}`)) return
    sessionStorage.setItem(`oh-v:${key}`, '1')
  } catch {
    // 저장소를 막아 둔 브라우저: 이번 화면만 한 번 센다
  }
  void guest().rpc('track_view', { p_kind: kind, p_store_id: storeId ?? null }).then(() => {}, () => {})
}
