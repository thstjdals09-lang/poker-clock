// 브레이크 영상은 최고 관리자만 관리한다: 관리자가 켜 둔 영상이 모든 매장의 브레이크에 나오고, 매장은 등록·고르기·끄기를 할 수 없다.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { as, closeDb, guest, makeStore, makeTournament, makeUser, sql, type Actor, type TestStore } from './helpers.ts'

let a: TestStore
let b: TestStore
let admin: Actor
let aClock = ''
let bClock = ''
afterAll(async () => {
  await sql(`delete from public.break_videos`)
  await sql(`update public.public_settings set value = '{"mode":"sequence","loop":true,"autoplay":true,"sound":false}' where key = 'break_video'`)
  await closeDb()
})
beforeAll(async () => {
  a = await makeStore('bv-a')
  b = await makeStore('bv-b')
  admin = as(await makeUser('super_admin', null))
  ;({ clock_id: aClock } = await makeTournament(a))
  ;({ clock_id: bClock } = await makeTournament(b))
  await sql(`delete from public.break_videos`)
})

type Clock = { videos: { id: string; title: string; source: string; youtube_id: string | null; path: string | null }[]; break_video: { mode: string; ids: string[]; loop: boolean; autoplay: boolean; sound: boolean } }
const add = async (title: string, order: number, extra: Record<string, unknown> = {}) => (await admin.q<{ id: string }>(
  `insert into public.break_videos (title, source, youtube_id, sort_order, is_enabled) values ($1, 'youtube', 'dQw4w9WgXcQ', $2, $3) returning id`,
  [title, order, extra.is_enabled ?? true]))[0].id

describe('관리자의 영상 목록', () => {
  it('최고 관리자만 등록하고 읽는다. 매장과 손님은 테이블을 읽을 수도 쓸 수도 없다', async () => {
    const id = await add('스폰서 영상', 1)
    expect((await admin.q(`select title from public.break_videos`)).map((r) => r.title)).toEqual(['스폰서 영상'])
    // 매장: 권한은 있어도 행 규칙에 막혀 한 줄도 보이지 않고, 만들 수 없다
    expect(await a.user.q(`select * from public.break_videos`)).toEqual([])
    await expect(a.user.q(`insert into public.break_videos (title, source, youtube_id) values ('매장이 넣음', 'youtube', 'dQw4w9WgXcQ')`)).rejects.toThrow(/row-level security/)
    await a.user.q(`update public.break_videos set title = 'hacked', is_enabled = false where id = $1`, [id])
    await a.user.q(`delete from public.break_videos where id = $1`, [id])
    expect((await sql(`select title, is_enabled from public.break_videos where id = $1`, [id]))[0]).toEqual({ title: '스폰서 영상', is_enabled: true })
    await expect(guest().q(`select * from public.break_videos`)).rejects.toThrow(/permission denied/)
    await expect(guest().q(`insert into public.break_videos (title, source, youtube_id) values ('x', 'youtube', 'dQw4w9WgXcQ')`)).rejects.toThrow(/permission denied/)
    await expect(guest().q(`update public.break_videos set title = 'x'`)).rejects.toThrow(/permission denied/)
    await expect(guest().q(`delete from public.break_videos`)).rejects.toThrow(/permission denied/)
  })

  it('막힌 요청은 다른 매장 화면을 새로 고치게 하지 못한다', async () => {
    // 매장 계정의 고치기·지우기는 0줄로 끝난다. 이때 모든 매장의 변경 번호가 오르면 요청 한 번으로 서비스 전체를 흔들 수 있다
    const revs = () => sql<{ id: string; assets_rev: number }>(`select id, assets_rev from public.stores order by id`)
    const before = await revs()
    await a.user.q(`update public.break_videos set title = 'hacked'`)
    await a.user.q(`delete from public.break_videos`)
    await expect(a.user.q(`insert into public.break_videos (title, source, youtube_id) values ('x', 'youtube', 'dQw4w9WgXcQ')`)).rejects.toThrow(/row-level security/)
    // 없는 영상을 고치는 관리자의 요청도 알릴 것이 없다
    await admin.q(`update public.break_videos set title = 'x' where id = gen_random_uuid()`)
    expect(await revs()).toEqual(before)
  })

  it('꺼진 관리자 계정은 읽지도 쓰지도 못한다', async () => {
    const offId = await makeUser('super_admin', null)
    await sql(`update public.users set is_active = false where id = $1`, [offId])
    const off = as(offId)
    expect(await off.q(`select * from public.break_videos`)).toEqual([])
    await expect(off.q(`insert into public.break_videos (title, source, youtube_id) values ('x', 'youtube', 'dQw4w9WgXcQ')`)).rejects.toThrow(/row-level security/)
    await expect(off.rpc('admin_sort_break_videos', { p_ids: [] })).rejects.toThrow(/super admin required/)
    await expect(off.rpc('admin_set_setting', { p_key: 'break_video', p_value: { mode: 'none', loop: true, autoplay: true, sound: false } })).rejects.toThrow(/super admin required/)
  })

  it('파일은 관리자 폴더의 것만 가리킬 수 있고, 유튜브 id 는 모양을 본다', async () => {
    await admin.q(`insert into public.break_videos (title, source, storage_path, thumbnail_path, sort_order, is_enabled) values ('올린 영상', 'upload', 'admin/video-0a1b2c3d-4e5f.mp4', 'admin/thumb-0a1b2c3d-4e5f.png', 9, false)`)
    await expect(admin.q(`insert into public.break_videos (title, source, storage_path) values ('남의 폴더', 'upload', $1)`, [`${a.storeId}/video-x.mp4`])).rejects.toThrow(/check/)
    await expect(admin.q(`insert into public.break_videos (title, source, storage_path) values ('바깥 주소', 'upload', 'https://example.com/a.mp4')`)).rejects.toThrow(/check/)
    await expect(admin.q(`insert into public.break_videos (title, source, youtube_id, thumbnail_path) values ('남의 썸네일', 'youtube', 'dQw4w9WgXcQ', $1)`, [`${a.storeId}/thumb-x.png`])).rejects.toThrow(/check/)
    await expect(admin.q(`insert into public.break_videos (title, source, youtube_id) values ('이상한 id', 'youtube', 'javascript:alert(1)')`)).rejects.toThrow(/check/)
    // 가리키는 것이 없는 영상은 만들 수 없다
    await expect(admin.q(`insert into public.break_videos (title, source) values ('파일 없음', 'upload')`)).rejects.toThrow(/check/)
    await expect(admin.q(`insert into public.break_videos (title, source) values ('id 없음', 'youtube')`)).rejects.toThrow(/check/)
    await sql(`delete from public.break_videos where title = '올린 영상'`)
  })
})

describe('모든 매장의 클락에 같은 영상이 내려간다', () => {
  it('켜 둔 영상만, 정한 차례대로, 매장 화면과 손님 화면에 똑같이', async () => {
    await sql(`delete from public.break_videos`)
    const second = await add('둘째', 2)
    const first = await add('첫째', 1)
    await add('꺼 둠', 3, { is_enabled: false })
    for (const [store, clockId] of [[a, aClock], [b, bClock]] as const) {
      const own = await store.user.rpc<Clock>('store_clock', { p_clock_id: clockId })
      expect(own.videos.map((v) => v.title)).toEqual(['첫째', '둘째'])
      expect(own.break_video).toEqual({ mode: 'sequence', ids: [first, second], loop: true, autoplay: true, sound: false })
      const [pub] = await guest().rpc<Clock[]>('public_clocks', { p_ids: [clockId] })
      expect(pub.videos).toEqual(own.videos)
      expect(pub.break_video).toEqual(own.break_video)
    }
  })

  it('차례 바꾸기는 관리자만 하고, 한 번에 바뀐다', async () => {
    const id = async (title: string) => (await sql<{ id: string }>(`select id from public.break_videos where title = $1`, [title]))[0].id
    const [first, second, off] = [await id('첫째'), await id('둘째'), await id('꺼 둠')]
    await expect(a.user.rpc('admin_sort_break_videos', { p_ids: [second, first] })).rejects.toThrow(/super admin required/)
    await expect(guest().rpc('admin_sort_break_videos', { p_ids: [second, first] })).rejects.toThrow(/permission denied/)
    const [{ assets_rev: before }] = await sql<{ assets_rev: number }>(`select assets_rev from public.stores where id = $1`, [a.storeId])
    await admin.rpc('admin_sort_break_videos', { p_ids: [off, second, first] })
    expect((await sql(`select title, sort_order from public.break_videos order by sort_order`))).toEqual([
      { title: '꺼 둠', sort_order: 1 }, { title: '둘째', sort_order: 2 }, { title: '첫째', sort_order: 3 },
    ])
    expect((await a.user.rpc<Clock>('store_clock', { p_clock_id: aClock })).videos.map((v) => v.title)).toEqual(['둘째', '첫째'])
    // 여러 줄을 바꿔도 화면에는 한 번만 알린다
    expect((await sql<{ assets_rev: number }>(`select assets_rev from public.stores where id = $1`, [a.storeId]))[0].assets_rev).toBe(before + 1)
    await expect(admin.rpc('admin_sort_break_videos', { p_ids: [first, first] })).rejects.toThrow(/bad list/)
    // 같은 차례를 다시 보내면 바뀌는 것이 없어 알리지 않는다
    await admin.rpc('admin_sort_break_videos', { p_ids: [off, second, first] })
    expect((await sql<{ assets_rev: number }>(`select assets_rev from public.stores where id = $1`, [a.storeId]))[0].assets_rev).toBe(before + 1)
  })

  it('매장이 게임이나 브레이크에 무엇을 적어 넣어도 달라지지 않는다 (끌 수도, 다른 영상을 고를 수도 없다)', async () => {
    const before = await a.user.rpc<Clock>('store_clock', { p_clock_id: aClock })
    await a.user.q(`update public.tournaments set break_video = '{"mode":"none","ids":[]}'::jsonb where store_id = $1`, [a.storeId])
    const after = await a.user.rpc<Clock>('store_clock', { p_clock_id: aClock })
    expect(after.break_video).toEqual(before.break_video)
    expect(after.videos).toEqual(before.videos)
    // 예전 매장별 영상 테이블은 닫혀 있다
    await expect(a.user.q(`select * from public.videos`)).rejects.toThrow(/permission denied/)
    await expect(a.user.q(`insert into public.videos (store_id, title, source, youtube_id) values ($1, 'x', 'youtube', 'dQw4w9WgXcQ')`, [a.storeId])).rejects.toThrow(/permission denied/)
    await expect(admin.q(`select * from public.videos`)).rejects.toThrow(/permission denied/)
  })

  it('많이 등록해도 클락에는 앞에서부터 20개만 내려간다', async () => {
    await sql(`delete from public.break_videos`)
    await sql(`insert into public.break_videos (title, source, youtube_id, sort_order) select '영상 ' || lpad(n::text, 2, '0'), 'youtube', 'dQw4w9WgXcQ', n from generate_series(1, 23) n`)
    const clock = await a.user.rpc<Clock>('store_clock', { p_clock_id: aClock })
    expect(clock.videos.length).toBe(20)
    expect(clock.break_video.ids).toEqual(clock.videos.map((v) => v.id))
    expect(clock.videos[0].title).toBe('영상 01')
    expect(clock.videos[19].title).toBe('영상 20')
    await sql(`delete from public.break_videos`)
  })
})

describe('트는 방법 설정', () => {
  it('최고 관리자만 바꾸고, 정해진 모양만 받는다', async () => {
    await add('설정 시험', 1)
    await admin.rpc('admin_set_setting', { p_key: 'break_video', p_value: { mode: 'random', loop: false, autoplay: false, sound: true, ids: ['x'], extra: 1 } })
    expect((await sql(`select value from public.public_settings where key = 'break_video'`))[0].value, '모르는 값은 버린다').toEqual({ mode: 'random', loop: false, autoplay: false, sound: true })
    const clock = await b.user.rpc<Clock>('store_clock', { p_clock_id: bClock })
    expect(clock.break_video).toMatchObject({ mode: 'random', loop: false, autoplay: false, sound: true })
    for (const bad of [{ mode: 'single', loop: true, autoplay: true, sound: false }, { mode: 'sequence' }, { mode: 'sequence', loop: 'yes', autoplay: true, sound: false }, 'sequence', null]) {
      await expect(admin.rpc('admin_set_setting', { p_key: 'break_video', p_value: JSON.stringify(bad) }), JSON.stringify(bad)).rejects.toThrow(/invalid break video setting/)
    }
    await expect(a.user.rpc('admin_set_setting', { p_key: 'break_video', p_value: { mode: 'none', loop: true, autoplay: true, sound: false } })).rejects.toThrow(/super admin required/)
    await expect(a.user.q(`update public.public_settings set value = '{"mode":"none"}' where key = 'break_video'`)).rejects.toThrow(/permission denied/)
    // 매장의 영상 올리기를 켜고 끄던 설정은 없어졌다
    await expect(admin.rpc('admin_set_setting', { p_key: 'allow_video_upload', p_value: true })).rejects.toThrow(/unknown setting/)
  })

  it('“틀지 않음”으로 두면 모든 매장이 클락만 본다', async () => {
    await admin.rpc('admin_set_setting', { p_key: 'break_video', p_value: { mode: 'none', loop: true, autoplay: true, sound: false } })
    expect((await a.user.rpc<Clock>('store_clock', { p_clock_id: aClock })).break_video.mode).toBe('none')
    expect((await guest().rpc<Clock[]>('public_clocks', { p_ids: [bClock] }))[0].break_video.mode).toBe('none')
    await admin.rpc('admin_set_setting', { p_key: 'break_video', p_value: { mode: 'sequence', loop: true, autoplay: true, sound: false } })
  })

  it('손님에게 내려가는 서비스 설정에는 들어가지 않는다 (클락마다 필요한 값만 받는다)', async () => {
    expect(await guest().rpc<Record<string, unknown>>('public_config')).not.toHaveProperty('break_video')
  })
})

describe('바뀌면 열려 있는 화면이 다시 읽는다', () => {
  const revs = async () => (await sql<{ id: string; assets_rev: number }>(`select id, assets_rev from public.stores where id = any($1::uuid[]) order by id`, [[a.storeId, b.storeId]])).map((r) => r.assets_rev)

  it('영상을 등록·수정·삭제하거나 트는 방법을 바꾸면 모든 매장의 변경 번호가 오른다', async () => {
    let before = await revs()
    const id = await add('신호 시험', 5)
    expect(await revs()).toEqual(before.map((n) => n + 1))
    before = await revs()
    await admin.q(`update public.break_videos set is_enabled = false where id = $1`, [id])
    expect(await revs()).toEqual(before.map((n) => n + 1))
    before = await revs()
    await admin.q(`delete from public.break_videos where id = $1`, [id])
    expect(await revs()).toEqual(before.map((n) => n + 1))
    before = await revs()
    await admin.rpc('admin_set_setting', { p_key: 'break_video', p_value: { mode: 'random', loop: true, autoplay: true, sound: false } })
    expect(await revs()).toEqual(before.map((n) => n + 1))
    // 다른 설정은 클락 화면과 상관없다
    before = await revs()
    await admin.rpc('admin_set_setting', { p_key: 'notice', p_value: '""' })
    expect(await revs()).toEqual(before)
    await admin.rpc('admin_set_setting', { p_key: 'break_video', p_value: { mode: 'sequence', loop: true, autoplay: true, sound: false } })
  })
})
