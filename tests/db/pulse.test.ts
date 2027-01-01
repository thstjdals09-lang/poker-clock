// 변경 확인용 값: 서버(public_pulse·store_pulse)와 화면(src/data/pulse.ts)의 계산이 같아야 한다.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { comparePulse, pulseOf, type PulseClock } from '../../src/data/pulse.ts'
import { closeDb, cmd, guest, makeStore, makeTournament, sql, type TestStore } from './helpers.ts'

afterAll(closeDb)

describe('변경 확인용 값', () => {
  let s: TestStore
  let slug: string
  let pub: string
  let hidden: string
  let priv: string
  let privKey: string

  const lobby = () => guest().rpc<{ stores: { assets_rev: number }[]; clocks: PulseClock[] }>('public_lobby')
  const store = () => guest().rpc<{ store: { assets_rev: number }; clocks: PulseClock[] }>('public_store', { p_slug: slug })

  beforeAll(async () => {
    s = await makeStore('pulse')
    ;[{ slug }] = await sql<{ slug: string }>(`select slug from public.stores where id = $1`, [s.storeId])
    ;({ clock_id: pub } = await makeTournament(s, { name: '공개' }))
    ;({ clock_id: hidden } = await makeTournament(s, { name: '숨김' }))
    ;({ clock_id: priv } = await makeTournament(s, { name: '비공개', is_public: false }))
    ;[{ display_key: privKey }] = await sql<{ display_key: string }>(
      `select display_key from public.tournament_clocks where id = $1`, [priv])
  })

  it('전체 목록·매장 목록의 값이 화면 계산과 같다', async () => {
    const l = await lobby()
    expect(comparePulse(pulseOf(l.clocks, l.stores), await guest().rpc('public_pulse'))).toBe('same')
    const st = await store()
    expect(st.clocks.map((c) => c.id).sort()).toEqual([pub, hidden].sort())
    expect(comparePulse(pulseOf(st.clocks, [st.store]), await guest().rpc('public_pulse', { p_slug: slug }))).toBe('same')
  })

  it('클락을 조작하면 상태만, 목록이 달라지면 전체를 다시 읽으라고 알린다', async () => {
    const before = await store()
    const local = pulseOf(before.clocks, [before.store])
    const remote = () => guest().rpc('public_pulse', { p_slug: slug })

    expect((await cmd(s.user, pub, 'start')).ok).toBe(true)
    expect(comparePulse(local, await remote())).toBe('states')

    await s.user.q(`update public.tournament_clocks set is_hidden = true where id = $1`, [hidden])
    expect(comparePulse(local, await remote())).toBe('full')

    const after = await store()
    expect(after.clocks.map((c) => c.id)).toEqual([pub])
    const local2 = pulseOf(after.clocks, [after.store])
    expect(comparePulse(local2, await remote())).toBe('same')

    // 매장 이름·디자인 같은 표시 정보가 바뀌어도 전체
    await s.user.q(`update public.stores set description = '새 소개' where id = $1`, [s.storeId])
    expect(comparePulse(local2, await remote())).toBe('full')
  })

  it('id 로 고른 클락 묶음: 볼 수 있는 것만 센다 (비공개는 열쇠가 맞을 때만)', async () => {
    const ids = [pub, priv]
    const open = await guest().rpc<PulseClock[]>('public_clocks', { p_ids: ids })
    expect(open.map((c) => c.id)).toEqual([pub])
    expect(comparePulse(pulseOf(open, null), await guest().rpc('public_pulse', { p_ids: ids }))).toBe('same')

    const keys = { [priv]: privKey }
    const withKey = await guest().rpc<PulseClock[]>('public_clocks', { p_ids: ids, p_keys: keys })
    expect(withKey.length).toBe(2)
    expect(comparePulse(pulseOf(withKey, null), await guest().rpc('public_pulse', { p_ids: ids, p_keys: keys }))).toBe('same')
    expect(comparePulse(pulseOf(withKey, null), await guest().rpc('public_pulse', { p_ids: ids, p_keys: { [priv]: 'wrong' } }))).toBe('full')

    // 비공개 클락은 전체 목록의 값에 들어가지 않는다: 비공개 클락을 조작해도 전체 목록 값은 그대로
    const l = await lobby()
    const local = pulseOf(l.clocks, l.stores)
    expect((await cmd(s.user, priv, 'start')).ok).toBe(true)
    expect(comparePulse(local, await guest().rpc('public_pulse'))).toBe('same')
  })

  it('운영 화면의 값은 자기 매장 클락 전체(비공개·숨김 포함)이고 손님은 부를 수 없다', async () => {
    const mine = await s.user.rpc<PulseClock[]>('store_clocks')
    expect(mine.length).toBe(3)
    const [{ assets_rev }] = await sql<{ assets_rev: number }>(`select assets_rev from public.stores where id = $1`, [s.storeId])
    expect(comparePulse(pulseOf(mine, [{ assets_rev }]), await s.user.rpc('store_pulse'))).toBe('same')
    await expect(guest().rpc('store_pulse')).rejects.toThrow(/permission denied/)

    const other = await makeStore('pulse-other')
    expect(await other.user.rpc('store_pulse')).toEqual([0, 0, 0, 0, 1, expect.any(Number)])
  })
})
