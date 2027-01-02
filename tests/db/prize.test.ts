// 진행 숫자(엔트리·탈락·애드온)와 프라이즈 설정: 범위, 매장 격리, 손님에게 보이는 값.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { as, closeDb, guest, makeStore, makeTournament, makeUser, sql, type TestStore } from './helpers.ts'

let a: TestStore
let b: TestStore
afterAll(closeDb)
beforeAll(async () => {
  a = await makeStore('prize')
  b = await makeStore('prizeb')
})

const count = (s: TestStore, id: string, field: string, delta: number) =>
  s.user.rpc<{ ok: boolean; error?: string; entries: number | null; busts: number; addons: number }>('tournament_count', { p_tournament_id: id, p_field: field, p_delta: delta })
const row = async (id: string) => (await sql(`select entries, busts, addons from public.tournaments where id = $1`, [id]))[0]

describe('tournament_count', () => {
  it('엔트리·탈락·애드온을 더하고 뺀다. 엔트리를 세지 않던 게임은 0 에서 시작한다', async () => {
    const { tournament_id } = await makeTournament(a)
    expect(await row(tournament_id)).toEqual({ entries: null, busts: 0, addons: 0 })
    expect(await count(a, tournament_id, 'entries', 1)).toMatchObject({ ok: true, entries: 1 })
    expect(await count(a, tournament_id, 'entries', 4)).toMatchObject({ ok: true, entries: 5 })
    expect(await count(a, tournament_id, 'busts', 2)).toMatchObject({ ok: true, busts: 2 })
    expect(await count(a, tournament_id, 'addons', 3)).toMatchObject({ ok: true, addons: 3 })
    expect(await count(a, tournament_id, 'busts', -1)).toMatchObject({ ok: true, busts: 1 })
    expect(await row(tournament_id)).toEqual({ entries: 5, busts: 1, addons: 3 })
  })

  it('범위를 벗어나면 바꾸지 않는다: 0 아래, 탈락이 엔트리보다 많게, 엔트리를 탈락보다 적게', async () => {
    const { tournament_id } = await makeTournament(a, { entries: 3 })
    expect(await count(a, tournament_id, 'busts', 4)).toMatchObject({ ok: false, error: 'out_of_range', busts: 0 })
    expect(await count(a, tournament_id, 'busts', 3)).toMatchObject({ ok: true, busts: 3 })
    expect(await count(a, tournament_id, 'entries', -1)).toMatchObject({ ok: false, error: 'out_of_range' })
    expect(await count(a, tournament_id, 'addons', -1)).toMatchObject({ ok: false })
    expect(await row(tournament_id)).toEqual({ entries: 3, busts: 3, addons: 0 })
    await expect(count(a, tournament_id, 'entries', 0)).rejects.toThrow(/bad delta/)
    await expect(count(a, tournament_id, 'entries', 5000)).rejects.toThrow(/bad delta/)
    await expect(count(a, tournament_id, 'name', 1)).rejects.toThrow(/unknown field/)
  })

  it('다른 매장의 게임은 셀 수 없고, 손님은 함수를 실행할 수 없다', async () => {
    const { tournament_id } = await makeTournament(b, { entries: 10 })
    await expect(count(a, tournament_id, 'entries', 1)).rejects.toThrow(/tournament not found/)
    await expect(guest().rpc('tournament_count', { p_tournament_id: tournament_id, p_field: 'entries', p_delta: 1 })).rejects.toThrow(/permission denied/)
    expect((await row(tournament_id)).entries).toBe(10)
  })

  it('숫자가 바뀌면 그 게임의 클락에 표시 정보가 바뀌었다고 알린다 (meta_rev)', async () => {
    const { tournament_id, clock_id } = await makeTournament(a)
    const before = (await sql(`select meta_rev from public.tournament_clocks where id = $1`, [clock_id]))[0].meta_rev
    await count(a, tournament_id, 'entries', 1)
    const after = (await sql(`select meta_rev from public.tournament_clocks where id = $1`, [clock_id]))[0].meta_rev
    expect(after).toBeGreaterThan(before)
  })
})

describe('프라이즈 설정', () => {
  it('만들 때 넣은 바이인·개런티·단위·입상 비율이 저장되고 손님에게도 보인다', async () => {
    const { clock_id } = await makeTournament(a, {
      name: 'GTD 게임', entries: 12, starting_chips: 30000, buy_in: 50000, guarantee: 1000000, prize_unit: ' P ', addon_chips: 10000, addon_price: 20000, payouts: [50, 30, 20],
    })
    const [clock] = await guest().rpc<Record<string, unknown>[]>('public_clocks', { p_ids: [clock_id] })
    expect(clock).toMatchObject({
      entries: 12, busts: 0, addons: 0, addon_chips: 10000, buy_in: 50000, addon_price: 20000, guarantee: 1000000, prize_unit: 'P', payouts: [50, 30, 20],
    })
    const lobby = await guest().rpc<{ clocks: Record<string, unknown>[] }>('public_lobby')
    expect(lobby.clocks.find((c) => c.id === clock_id)).toMatchObject({ guarantee: 1000000, buy_in: 50000 })
  })

  it('입상 비율은 0 초과 100 이하의 숫자이고 합이 100 을 넘지 못한다', async () => {
    const { tournament_id } = await makeTournament(a)
    const set = (payouts: unknown) => a.user.q(`update public.tournaments set payouts = $2::jsonb where id = $1`, [tournament_id, JSON.stringify(payouts)])
    await expect(set([60, 50])).rejects.toThrow(/payouts exceed 100/)
    await expect(set([50, 'x'])).rejects.toThrow(/payouts must be percentages/)
    await expect(set([0, 100])).rejects.toThrow(/payouts must be percentages/)
    await expect(set({ a: 1 })).rejects.toThrow()
    await set([33.4, 33.3, 33.3])
    expect((await sql(`select payouts from public.tournaments where id = $1`, [tournament_id]))[0].payouts).toEqual([33.4, 33.3, 33.3])
  })

  it('직접 적은 등수별 상금: 만들 때 저장되고(앞뒤 빈칸은 뗀다) 손님에게도 보인다', async () => {
    const { clock_id, tournament_id } = await makeTournament(a, { name: '상금 게임', prize_labels: [' 300만 ', '150만', '티켓 10장'] })
    expect((await sql(`select prize_labels from public.tournaments where id = $1`, [tournament_id]))[0].prize_labels).toEqual(['300만', '150만', '티켓 10장'])
    const [clock] = await guest().rpc<Record<string, unknown>[]>('public_clocks', { p_ids: [clock_id] })
    expect(clock).toMatchObject({ prize_labels: ['300만', '150만', '티켓 10장'], payouts: [] })
    // 넣지 않은 게임은 빈 목록
    const plain = await makeTournament(a)
    const [other] = await guest().rpc<Record<string, unknown>[]>('public_clocks', { p_ids: [plain.clock_id] })
    expect(other.prize_labels).toEqual([])
  })

  it('상금 글자는 자리마다 1~12자의 글자여야 하고 50자리를 넘지 못한다', async () => {
    const { tournament_id } = await makeTournament(a)
    const set = (labels: unknown) => a.user.q(`update public.tournaments set prize_labels = $2::jsonb where id = $1`, [tournament_id, JSON.stringify(labels)])
    await expect(set(['1등', 5])).rejects.toThrow(/prize labels must be text/)
    await expect(set(['1등', '  '])).rejects.toThrow(/prize labels must be 1 to 12 characters/)
    await expect(set(['가'.repeat(13)])).rejects.toThrow(/prize labels must be 1 to 12 characters/)
    await expect(set(['줄\n바꿈'])).rejects.toThrow(/prize labels must be 1 to 12 characters/)
    // 전각 빈칸·폭 없는 빈칸만 든 칸도 빈 칸이다 (화면이 빈 칸으로 보는 것과 같다)
    await expect(set(['1등', '\u3000\u200B\u00A0'])).rejects.toThrow(/prize labels must be 1 to 12 characters/)
    await expect(set(Array(51).fill('x'))).rejects.toThrow(/prize labels must be a list of up to 50/)
    await expect(set({ a: 1 })).rejects.toThrow(/prize labels must be a list of up to 50/)
    await expect(set('x')).rejects.toThrow(/prize labels must be a list of up to 50/)
    await set(Array.from({ length: 50 }, (_, i) => `${'가'.repeat(9)}${String(i).padStart(3, '0')}`))
    await set(['\u3000 가 나 \t', '100', '🏆'.repeat(12)])
    expect((await sql(`select prize_labels from public.tournaments where id = $1`, [tournament_id]))[0].prize_labels).toEqual(['가 나', '100', '🏆'.repeat(12)])
    // 만들 때 잘못된 값을 주면 게임이 만들어지지 않는다
    await expect(makeTournament(a, { name: '잘못된 상금', prize_labels: ['가'.repeat(13)] })).rejects.toThrow(/prize labels must be 1 to 12 characters/)
    expect((await sql(`select count(*)::int as n from public.tournaments where name = '잘못된 상금'`))[0].n).toBe(0)
    await set([])
    expect((await sql(`select prize_labels from public.tournaments where id = $1`, [tournament_id]))[0].prize_labels).toEqual([])
  })

  it('다른 매장·손님·직원은 상금을 고칠 수 없다', async () => {
    const { tournament_id } = await makeTournament(a, { prize_labels: ['A'] })
    await b.user.q(`update public.tournaments set prize_labels = '["B"]'::jsonb where id = $1`, [tournament_id])
    expect((await sql(`select prize_labels from public.tournaments where id = $1`, [tournament_id]))[0].prize_labels).toEqual(['A'])
    await expect(guest().q(`update public.tournaments set prize_labels = '["G"]'::jsonb where id = $1`, [tournament_id])).rejects.toThrow(/permission denied/)
    // 직원은 게임 설정을 고칠 수 없다
    const worker = as(await makeUser('store_staff', a.storeId))
    // (정책에 걸려 바뀌는 줄이 없다)
    expect(await worker.q(`update public.tournaments set prize_labels = '["S"]'::jsonb where id = $1 returning id`, [tournament_id])).toEqual([])
    expect((await sql(`select prize_labels from public.tournaments where id = $1`, [tournament_id]))[0].prize_labels).toEqual(['A'])
  })

  it('엔트리를 이미 입력한 탈락 수보다 적게 고칠 수 없다', async () => {
    const { tournament_id } = await makeTournament(a, { entries: 5 })
    await count(a, tournament_id, 'busts', 4)
    await expect(a.user.q(`update public.tournaments set entries = 3 where id = $1`, [tournament_id])).rejects.toThrow(/tournaments_busts_le_entries/)
    await expect(a.user.q(`update public.tournaments set entries = null where id = $1`, [tournament_id])).rejects.toThrow(/tournaments_busts_le_entries/)
  })

  it('복제하면 프라이즈 설정은 가져오고 진행 숫자는 처음으로 돌아간다', async () => {
    const { tournament_id } = await makeTournament(a, { entries: 20, buy_in: 30000, guarantee: 500000, prize_unit: 'P', payouts: [70, 30], addon_chips: 5000, prize_labels: ['100만', '티켓 5장'] })
    await count(a, tournament_id, 'busts', 6)
    await count(a, tournament_id, 'addons', 2)
    const copy = await a.user.rpc<{ tournament_id: string }>('duplicate_tournament', { p_id: tournament_id, p_name: '복제', p_event_date: null, p_start_at: null })
    const [t] = await sql(`select entries, busts, addons, buy_in, guarantee, prize_unit, payouts, addon_chips, prize_labels from public.tournaments where id = $1`, [copy.tournament_id])
    expect(t).toEqual({ entries: null, busts: 0, addons: 0, buy_in: 30000, guarantee: 500000, prize_unit: 'P', payouts: [70, 30], addon_chips: 5000, prize_labels: ['100만', '티켓 5장'] })
  })
})
