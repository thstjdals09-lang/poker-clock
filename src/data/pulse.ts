// 변경 확인용 작은 값 (서버의 public_pulse / store_pulse 와 같은 계산).
// 화면이 가진 목록으로 같은 값을 만들어 서버 값과 비교한다. 다르면 그때만 목록을 다시 읽는다.
// [클락 수, id 앞 8자리의 합, version 합, meta_rev 합, 매장 수, assets_rev 합]
export type Pulse = [number, number, number, number, number, number]

export interface PulseClock {
  id: string
  version: number
  meta_rev: number
  assets_rev: number
}

/** stores 를 주면 목록 화면(전체·매장), null 이면 id 로 고른 클락 묶음의 값 */
export function pulseOf(clocks: PulseClock[], stores: { assets_rev: number }[] | null): Pulse {
  let ids = 0
  let versions = 0
  let metas = 0
  let assets = 0
  for (const c of clocks) {
    ids += parseInt(c.id.slice(0, 8), 16)
    versions += c.version
    metas += c.meta_rev
    assets += c.assets_rev
  }
  if (stores) assets = stores.reduce((sum, s) => sum + s.assets_rev, 0)
  return [clocks.length, ids, versions, metas, stores ? stores.length : 0, assets]
}

/** same: 그대로 / states: 클락 상태만 다시 읽으면 된다 / full: 목록을 다시 읽어야 한다 */
export function comparePulse(local: Pulse, remote: unknown): 'same' | 'states' | 'full' {
  if (!Array.isArray(remote) || remote.length !== 6) return 'full'
  const r = remote.map(Number)
  if (r.some((n) => !Number.isFinite(n))) return 'full'
  if (local[0] !== r[0] || local[1] !== r[1] || local[3] !== r[3] || local[4] !== r[4] || local[5] !== r[5]) return 'full'
  return local[2] === r[2] ? 'same' : 'states'
}
