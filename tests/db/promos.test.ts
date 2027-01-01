// 홍보물과 매장 안내 정보: 매장 격리, 손님에게 내려가는 범위, 링크·이미지 주소 검증, 관리자가 내리기.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { as, closeDb, guest, makeStore, makeUser, sql, type TestStore } from './helpers.ts'

afterAll(closeDb)

interface PublicPromo { id: string; store_id: string; title: string; body: string; image_path: string | null; link_url: string; starts_on: string | null; ends_on: string | null }
interface Lobby { stores: Record<string, any>[]; promos: PublicPromo[] }
interface StorePage { store: Record<string, any>; promos: PublicPromo[] }

let a: TestStore
let b: TestStore
let admin: string

const add = async (s: TestStore, fields: Record<string, unknown> = {}): Promise<string> => {
  const row = { title: '홍보물', ...fields, store_id: s.storeId }
  const keys = Object.keys(row)
  const [{ id }] = await s.user.q<{ id: string }>(
    `insert into public.promos (${keys.join(', ')}) values (${keys.map((_, i) => `$${i + 1}`).join(', ')}) returning id`,
    Object.values(row))
  return id
}
const lobby = () => guest().rpc<Lobby>('public_lobby')
const page = (s: TestStore) => guest().rpc<StorePage | null>('public_store', { p_slug: s.slug })
const today = async (offset = 0) =>
  (await sql<{ d: string }>(`select ((now() at time zone 'Asia/Seoul')::date + $1::int)::text as d`, [offset]))[0].d

beforeAll(async () => {
  a = await makeStore('promo-a')
  b = await makeStore('promo-b')
  admin = await makeUser('super_admin', null)
})

describe('매장 안내 정보', () => {
  it('전화·영업 시간·링크를 저장하면 손님 화면에 내려간다', async () => {
    await a.user.q(
      `update public.stores set phone = $2, hours = $3, links = $4::jsonb where id = $1`,
      [a.storeId, '02-123-4567', '매일 18:00 ~ 04:00', JSON.stringify([{ label: '인스타그램', url: 'https://instagram.com/example' }])])
    const res = await page(a)
    expect(res!.store).toMatchObject({
      phone: '02-123-4567', hours: '매일 18:00 ~ 04:00', links: [{ label: '인스타그램', url: 'https://instagram.com/example' }],
    })
    const mine = (await lobby()).stores.find((s) => s.id === a.storeId)!
    expect(mine.phone).toBe('02-123-4567')
    // 운영 화면의 내 매장 정보에도 실린다
    const ctx = await a.user.rpc<{ store: Record<string, unknown> }>('my_context')
    expect(ctx.store).toMatchObject({ phone: '02-123-4567', hours: '매일 18:00 ~ 04:00' })
  })

  it('안내 정보를 바꾸면 화면이 다시 읽도록 매장의 변경 번호가 오른다', async () => {
    const rev = async () => (await sql<{ assets_rev: number }>(`select assets_rev from public.stores where id = $1`, [a.storeId]))[0].assets_rev
    const before = await rev()
    await a.user.q(`update public.stores set hours = '연중무휴' where id = $1`, [a.storeId])
    expect(await rev()).toBe(before + 1)
  })

  it('http(s) 가 아닌 링크, 모양이 다른 링크, 7개 이상은 받지 않는다', async () => {
    const set = (links: unknown) => a.user.q(`update public.stores set links = $2::jsonb where id = $1`, [a.storeId, JSON.stringify(links)])
    const bad: unknown[] = [
      [{ label: '나쁜 링크', url: 'javascript:alert(1)' }],
      [{ label: '나쁜 링크', url: 'data:text/html,<script>alert(1)</script>' }],
      [{ label: '나쁜 링크', url: 'https://example.com/"><script>' }],
      [{ label: '나쁜 링크', url: 'https://example.com/a b' }],
      [{ label: '', url: 'https://example.com' }],
      [{ label: '가'.repeat(21), url: 'https://example.com' }],
      [{ label: '링크', url: 'https://example.com', onclick: 'x' }],
      [{ label: '링크' }],
      [{ label: 1, url: 'https://example.com' }],
      ['https://example.com'],
      { label: '링크', url: 'https://example.com' },
      Array.from({ length: 7 }, (_, i) => ({ label: `링크 ${i}`, url: 'https://example.com' })),
    ]
    for (const links of bad) await expect(set(links), JSON.stringify(links)).rejects.toThrow(/link/)
    await set(Array.from({ length: 6 }, (_, i) => ({ label: `링크 ${i}`, url: 'https://example.com' })))
    await set([])
  })

  it('다른 매장의 안내 정보는 바꿀 수 없다', async () => {
    await a.user.q(`update public.stores set phone = '000' where id = $1`, [b.storeId])
    expect((await sql<{ phone: string }>(`select phone from public.stores where id = $1`, [b.storeId]))[0].phone).toBe('')
  })
})

describe('홍보물: 매장 격리', () => {
  let bPromo: string

  beforeAll(async () => {
    bPromo = await add(b, { title: 'B 매장 이벤트', is_visible: false })
  })

  it('자기 매장 것만 보이고, 다른 매장 id 로는 만들 수 없다', async () => {
    expect((await b.user.q(`select id from public.promos`)).map((r) => r.id)).toEqual([bPromo])
    expect(await a.user.q(`select id from public.promos where store_id = $1`, [b.storeId])).toEqual([])
    await expect(a.user.q(`insert into public.promos (store_id, title) values ($1, 'x')`, [b.storeId])).rejects.toThrow(/row-level security/)
  })

  it('다른 매장의 홍보물은 고치거나 지울 수 없고, 매장을 옮길 수도 없다', async () => {
    await a.user.q(`update public.promos set title = '바꿈', is_visible = true where id = $1`, [bPromo])
    await a.user.q(`delete from public.promos where id = $1`, [bPromo])
    expect(await sql(`select title, is_visible from public.promos where id = $1`, [bPromo])).toEqual([{ title: 'B 매장 이벤트', is_visible: false }])
    await expect(b.user.q(`update public.promos set store_id = $2 where id = $1`, [bPromo, a.storeId])).rejects.toThrow(/permission denied/)
  })

  it('손님은 표를 직접 읽거나 쓸 수 없다', async () => {
    await expect(guest().q(`select * from public.promos`)).rejects.toThrow(/permission denied/)
    await expect(guest().q(`insert into public.promos (store_id, title) values ($1, 'x')`, [a.storeId])).rejects.toThrow(/permission denied/)
  })

  it('관리자는 읽을 수만 있다', async () => {
    expect((await as(admin).q(`select id from public.promos where id = $1`, [bPromo])).length).toBe(1)
    await as(admin).q(`update public.promos set title = '관리자' where id = $1`, [bPromo])
    await as(admin).q(`delete from public.promos where id = $1`, [bPromo])
    expect((await sql<{ title: string }>(`select title from public.promos where id = $1`, [bPromo]))[0].title).toBe('B 매장 이벤트')
  })
})

describe('홍보물: 입력 검증', () => {
  it('링크는 http(s) 주소만 받는다', async () => {
    for (const url of ['javascript:alert(1)', 'data:text/html,x', '//example.com', 'ftp://example.com', 'https://a.com/"onmouseover="x', 'https://a.com/ b']) {
      await expect(add(a, { link_url: url }), url).rejects.toThrow(/check constraint/)
    }
    const id = await add(a, { link_url: 'https://example.com/event?id=1' })
    await a.user.q(`delete from public.promos where id = $1`, [id])
  })

  it('이미지는 자기 매장 폴더에 올린 홍보물 파일만 가리킬 수 있다', async () => {
    const bad = [
      `${b.storeId}/promo-12345678-abcd.jpg`,        // 다른 매장의 파일
      'https://evil.example/x.png',                  // 바깥 주소
      `${a.storeId}/../${b.storeId}/promo-1.png`,
      `${a.storeId}/promo-1.svg`,
      `${a.storeId}/logo.png`,
    ]
    for (const path of bad) await expect(add(a, { image_path: path }), path).rejects.toThrow(/check constraint/)
    const id = await add(a, { image_path: `${a.storeId}/promo-12345678-abcd.jpg` })
    await a.user.q(`delete from public.promos where id = $1`, [id])
  })

  it('제목은 비울 수 없고, 끝나는 날은 시작하는 날보다 빠를 수 없다', async () => {
    await expect(add(a, { title: '   ' })).rejects.toThrow(/check constraint/)
    await expect(add(a, { title: '가'.repeat(61) })).rejects.toThrow(/check constraint/)
    await expect(add(a, { starts_on: '2027-02-10', ends_on: '2027-02-09' })).rejects.toThrow(/check constraint/)
  })

  it('매장당 30개까지 만들 수 있고, 전체 목록에는 매장마다 앞의 6개만 실린다', async () => {
    const c = await makeStore('promo-cap')
    for (let i = 0; i < 30; i++) await add(c, { title: `홍보물 ${String(i).padStart(2, '0')}`, sort_order: 30 - i })
    await expect(add(c, { title: '31번째' })).rejects.toThrow(/promo limit/)
    // 한 매장이 많이 올려도 전체 목록을 독차지하지 못한다: 매장이 정한 순서의 앞 6개만, 그 순서대로
    const res = await lobby()
    expect(res.promos.filter((p) => p.store_id === c.storeId).map((p) => p.title))
      .toEqual(['홍보물 29', '홍보물 28', '홍보물 27', '홍보물 26', '홍보물 25', '홍보물 24'])
    expect(res.stores.find((s) => s.id === c.storeId)!.promo_count, '개수는 전부를 센다').toBe(30)
    expect((await page(c))!.promos.length, '매장 화면에는 전부').toBe(30)
    // 매장들의 첫 번째 것이 먼저 나온다 (어느 매장의 두 번째 것도 다른 매장의 첫 번째 것보다 앞서지 않는다)
    const seen = new Map<string, number>()
    const ranks = res.promos.map((p) => { const n = (seen.get(p.store_id) ?? 0) + 1; seen.set(p.store_id, n); return n })
    expect(ranks).toEqual([...ranks].sort((x, y) => x - y))
    // 다른 매장의 개수는 상관없다
    const id = await add(a, { title: '다른 매장' })
    await a.user.q(`delete from public.promos where id = $1`, [id])
  })
})

describe('홍보물: 손님에게 보이는 범위', () => {
  let s: TestStore
  let shown: string
  let hidden: string
  let upcoming: string
  let ended: string
  let lastDay: string

  beforeAll(async () => {
    s = await makeStore('promo-pub')
    shown = await add(s, { title: '보이는 홍보물', body: '매주 금요일', link_url: 'https://example.com/a', sort_order: 2 })
    hidden = await add(s, { title: '숨긴 홍보물', is_visible: false })
    upcoming = await add(s, { title: '내일부터', starts_on: await today(1) })
    ended = await add(s, { title: '어제까지', ends_on: await today(-1) })
    lastDay = await add(s, { title: '오늘까지', starts_on: await today(-3), ends_on: await today(0), sort_order: 1 })
  })

  const lobbyIds = async () => (await lobby()).promos.filter((p) => p.store_id === s.storeId).map((p) => p.id)
  const pageIds = async () => ((await page(s))?.promos ?? []).map((p) => p.id)

  it('켜져 있고 기간 안인 것만, 매장이 정한 순서로 내려간다', async () => {
    expect(await pageIds()).toEqual([lastDay, shown])
    expect((await lobbyIds()).sort()).toEqual([lastDay, shown].sort())
    for (const id of [hidden, upcoming, ended]) expect(await lobbyIds()).not.toContain(id)
    const mine = (await lobby()).stores.find((x) => x.id === s.storeId)!
    expect(mine.promo_count).toBe(2)
  })

  it('내려가는 값에 운영자 전용 값은 없다', async () => {
    const one = (await page(s))!.promos.find((p) => p.id === shown)!
    expect(Object.keys(one).sort()).toEqual(['body', 'ends_on', 'id', 'image_path', 'link_url', 'starts_on', 'store_id', 'title'])
    const text = JSON.stringify([await lobby(), await page(s)])
    for (const word of ['숨긴 홍보물', '내일부터', '어제까지', 'is_blocked', 'is_visible']) expect(text, word).not.toContain(word)
  })

  it('다른 매장 화면에는 이 매장의 홍보물이 없다', async () => {
    expect(((await page(a))?.promos ?? []).filter((p) => p.store_id === s.storeId)).toEqual([])
  })

  it('홍보물을 바꾸면 매장의 변경 번호가 올라 화면이 다시 읽는다', async () => {
    const rev = async () => (await sql<{ assets_rev: number }>(`select assets_rev from public.stores where id = $1`, [s.storeId]))[0].assets_rev
    let before = await rev()
    await s.user.q(`update public.promos set title = '보이는 홍보물 (수정)' where id = $1`, [shown])
    expect(await rev()).toBe(before + 1)
    before = await rev()
    const id = await add(s, { title: '잠깐' })
    expect(await rev()).toBe(before + 1)
    await s.user.q(`delete from public.promos where id = $1`, [id])
    expect(await rev()).toBe(before + 2)
  })

  it('관리자가 내리면 사라지고, 매장은 그 표시를 바꿀 수 없다', async () => {
    await expect(s.user.rpc('admin_set_promo_blocked', { p_id: shown, p_blocked: true })).rejects.toThrow(/super admin required/)
    await expect(guest().rpc('admin_set_promo_blocked', { p_id: shown, p_blocked: true })).rejects.toThrow(/permission denied/)
    await as(admin).rpc('admin_set_promo_blocked', { p_id: shown, p_blocked: true })
    expect(await pageIds()).toEqual([lastDay])
    expect(await lobbyIds()).toEqual([lastDay])

    // 매장은 내려진 것을 볼 수는 있지만 되살릴 수 없다
    expect((await s.user.q<{ is_blocked: boolean }>(`select is_blocked from public.promos where id = $1`, [shown]))[0].is_blocked).toBe(true)
    await expect(s.user.q(`update public.promos set is_blocked = false where id = $1`, [shown])).rejects.toThrow(/permission denied/)
    await expect(s.user.q(`insert into public.promos (store_id, title, is_blocked) values ($1, 'x', false)`, [s.storeId])).rejects.toThrow(/permission denied/)
    await s.user.q(`update public.promos set is_visible = true, title = '다시 켬' where id = $1`, [shown])
    expect(await pageIds()).toEqual([lastDay])

    await as(admin).rpc('admin_set_promo_blocked', { p_id: shown, p_blocked: false })
    expect(await pageIds()).toEqual([lastDay, shown])
    await expect(as(admin).rpc('admin_set_promo_blocked', { p_id: '00000000-0000-4000-8000-000000000000', p_blocked: true })).rejects.toThrow(/promo not found/)
  })

  it('목록 노출을 끄거나 매장이 비활성화되면 홍보물도 내려가지 않는다', async () => {
    await s.user.q(`update public.stores set is_listed = false where id = $1`, [s.storeId])
    expect(await lobbyIds()).toEqual([])
    expect(await page(s)).toBeNull()
    await s.user.q(`update public.stores set is_listed = true where id = $1`, [s.storeId])
    await sql(`update public.stores set is_active = false where id = $1`, [s.storeId])
    expect(await lobbyIds()).toEqual([])
    expect(await page(s)).toBeNull()
    await sql(`update public.stores set is_active = true where id = $1`, [s.storeId])
    expect((await lobbyIds()).length).toBe(2)
  })

  it('매장을 지우면 홍보물도 함께 지워진다', async () => {
    const gone = await makeStore('promo-gone')
    const id = await add(gone)
    await sql(`delete from public.stores where id = $1`, [gone.storeId])
    expect(await sql(`select 1 from public.promos where id = $1`, [id])).toEqual([])
  })
})
