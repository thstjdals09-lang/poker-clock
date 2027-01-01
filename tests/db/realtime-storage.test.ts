// 실시간 신호가 맞는 채널로만 나가는지, 채널 구독·파일 업로드 권한이 맞는지.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { as, closeDb, cmd, guest, makeStore, makeTournament, makeUser, sql, type Actor, type TestStore } from './helpers.ts'

afterAll(closeDb)

const topicsSince = async (since: string, clockId?: string) => {
  const rows = await sql<{ topic: string; event: string; payload: any; private: boolean }>(
    `select topic, event, payload, private from realtime.messages where inserted_at >= $1::timestamptz order by inserted_at, topic`, [since])
  return clockId ? rows.filter((r) => r.payload?.id === clockId) : rows
}
const mark = async () => (await sql<{ t: string }>(`select clock_timestamp()::text as t`))[0].t

describe('실시간 신호', () => {
  let s: TestStore
  beforeAll(async () => {
    s = await makeStore('rt')
  })

  it('공개 클락의 조작은 클락·매장·전체 목록·운영 채널로 신호를 보낸다', async () => {
    const { clock_id } = await makeTournament(s)
    const t = await mark()
    const r = await cmd(s.user, clock_id, 'start')
    const sent = await topicsSince(t, clock_id)
    expect(sent.map((m) => m.topic).sort()).toEqual([`clock:${clock_id}`, 'lobby', `ops:${s.storeId}`, `store:${s.storeId}`].sort())
    // 신호에는 id 와 번호만 있다 (상태·이름 등 실제 데이터 없음)
    for (const m of sent) {
      expect(m.payload).toEqual({ id: clock_id, v: r.clock!.version, m: r.clock!.meta_rev, op: 'update' })
      expect(m.private).toBe(true)
      expect(m.event).toBe('clock')
    }
  })

  it('비공개 클락의 신호는 공개 목록 채널로 나가지 않는다', async () => {
    const { clock_id } = await makeTournament(s, { is_public: false })
    const t = await mark()
    await cmd(s.user, clock_id, 'start')
    const topics = (await topicsSince(t, clock_id)).map((m) => m.topic).sort()
    expect(topics).toEqual([`clock:${clock_id}`, `ops:${s.storeId}`].sort())
  })

  it('공개 여부를 바꾸면 목록 화면에 새로 읽으라는 신호가 간다', async () => {
    const { tournament_id } = await makeTournament(s)
    const t = await mark()
    await s.user.q(`update public.tournaments set is_public = false where id = $1`, [tournament_id])
    const sent = await topicsSince(t)
    expect(sent.filter((m) => m.event === 'refresh').map((m) => m.topic).sort()).toEqual(['lobby', `store:${s.storeId}`].sort())
  })

  it('비공개 클락은 숨김을 바꾸거나 지워도 공개 채널에 id 가 나가지 않는다', async () => {
    const { clock_id, tournament_id } = await makeTournament(s, { is_public: false })
    const t = await mark()
    await s.user.q(`update public.tournament_clocks set is_hidden = true where id = $1`, [clock_id])
    await s.user.q(`update public.tournament_clocks set is_hidden = false where id = $1`, [clock_id])
    await s.user.q(`delete from public.tournaments where id = $1`, [tournament_id])
    const sent = await topicsSince(t)
    const publicTopics = sent.filter((m) => m.topic === 'lobby' || m.topic.startsWith('store:'))
    expect(publicTopics.filter((m) => JSON.stringify(m.payload).includes(clock_id))).toEqual([])
    expect(sent.some((m) => m.topic === `clock:${clock_id}`)).toBe(true)
  })

  it('공개 클락의 숨김 전환과 토너먼트 삭제는 목록 화면에 알린다', async () => {
    const { clock_id, tournament_id } = await makeTournament(s)
    let t = await mark()
    await s.user.q(`update public.tournament_clocks set is_hidden = true where id = $1`, [clock_id])
    expect((await topicsSince(t, clock_id)).map((m) => m.topic)).toContain('lobby')
    t = await mark()
    await s.user.q(`delete from public.tournaments where id = $1`, [tournament_id])
    const sent = await topicsSince(t)
    expect(sent.filter((m) => m.event === 'refresh').map((m) => m.topic).sort()).toEqual(['lobby', `store:${s.storeId}`].sort())
  })

  it('디자인·영상·매장 정보 변경은 클락 행을 건드리지 않고 매장 번호만 올린다', async () => {
    const { clock_id } = await makeTournament(s)
    const state = async () => (await guest().rpc<any[]>('public_clock_states', { p_ids: [clock_id] }))[0]
    const before = await state()
    const [{ id: design }] = await s.user.q<{ id: string }>(
      `insert into public.designs (store_id, name) values ($1, 'D') returning id`, [s.storeId])
    let t = await mark()
    await s.user.q(`update public.designs set config = '{"bgColor":"#000000"}' where id = $1`, [design])
    let after = await state()
    expect(after.assets_rev).toBe(before.assets_rev + 1)
    expect([after.version, after.meta_rev]).toEqual([before.version, before.meta_rev])
    let sent = await topicsSince(t)
    expect(sent.map((m) => `${m.topic}/${m.event}`).sort()).toEqual(
      [`ops:${s.storeId}/change`, `ops:${s.storeId}/change`, `store:${s.storeId}/refresh`].sort())

    t = await mark()
    await s.user.q(`update public.stores set name = '새 매장 이름' where id = $1`, [s.storeId])
    after = await state()
    expect(after.assets_rev).toBe(before.assets_rev + 2)
    sent = await topicsSince(t)
    expect(sent.map((m) => m.topic)).toContain('lobby')
  })

  it('클락을 지우면 목록에서도 지워지도록 알린다', async () => {
    const { clock_id } = await makeTournament(s)
    const t = await mark()
    await s.user.q(`delete from public.tournament_clocks where id = $1`, [clock_id])
    const sent = await topicsSince(t, clock_id)
    expect(sent.every((m) => m.payload.op === 'delete')).toBe(true)
    expect(sent.map((m) => m.topic)).toContain('lobby')
  })

  it('실시간 전송이 실패해도 클락 조작은 성공한다', async () => {
    const { clock_id } = await makeTournament(s)
    await sql(`alter function realtime.send(jsonb, text, text, boolean) rename to send_broken`)
    try {
      expect(await cmd(s.user, clock_id, 'start')).toMatchObject({ ok: true })
    } finally {
      await sql(`alter function realtime.send_broken(jsonb, text, text, boolean) rename to send`)
    }
    expect((await sql(`select status from public.tournament_clocks where id = $1`, [clock_id]))[0].status).toBe('running')
  })
})

describe('채널 구독 권한', () => {
  let a: TestStore
  let b: TestStore
  // Realtime 서버와 같은 방식: 주제를 설정한 뒤 그 역할로 메시지를 읽을 수 있는지 본다
  const canJoin = async (who: Actor, topic: string) => {
    const rows = await who.q<{ n: number }>(
      `select count(*)::int as n from (select set_config('realtime.topic', $1, true)) cfg, realtime.messages m where m.topic = $1`, [topic])
    return rows[0].n > 0
  }

  beforeAll(async () => {
    a = await makeStore('ch-a')
    b = await makeStore('ch-b')
    for (const topic of ['lobby', `store:${a.storeId}`, 'clock:abc', `ops:${a.storeId}`, `ops:${b.storeId}`, 'other']) {
      await sql(`insert into realtime.messages (topic, event, payload, private) values ($1, 'x', '{}', true)`, [topic])
    }
  })

  it('손님은 공개 채널만 구독할 수 있다', async () => {
    expect(await canJoin(guest(), 'lobby')).toBe(true)
    expect(await canJoin(guest(), `store:${a.storeId}`)).toBe(true)
    expect(await canJoin(guest(), 'clock:abc')).toBe(true)
    expect(await canJoin(guest(), `ops:${a.storeId}`)).toBe(false)
    expect(await canJoin(guest(), 'other')).toBe(false)
  })

  it('운영 채널은 그 매장 계정만 구독할 수 있다', async () => {
    expect(await canJoin(a.user, `ops:${a.storeId}`)).toBe(true)
    expect(await canJoin(a.user, `ops:${b.storeId}`)).toBe(false)
    expect(await canJoin(b.user, `ops:${a.storeId}`)).toBe(false)
    expect(await canJoin(as(await makeUser('super_admin', null)), `ops:${a.storeId}`)).toBe(false)
  })

  it('누구도 채널에 직접 보낼 수 없다', async () => {
    const send = (who: Actor, topic: string) =>
      who.q(`insert into realtime.messages (topic, event, payload, private) values ($1, 'clock', '{"id":"fake"}', true)`, [topic])
    await expect(send(guest(), 'lobby')).rejects.toThrow(/row-level security/)
    await expect(send(a.user, 'lobby')).rejects.toThrow(/row-level security/)
    await expect(send(a.user, `ops:${a.storeId}`)).rejects.toThrow(/row-level security/)
  })
})

describe('파일 저장소 권한', () => {
  let a: TestStore
  let b: TestStore
  const put = (who: Actor, bucket: string, name: string, size = 1000) =>
    who.q(`insert into storage.objects (bucket_id, name, metadata) values ($1, $2, $3::jsonb)`, [bucket, name, JSON.stringify({ size })])

  beforeAll(async () => {
    a = await makeStore('st-a')
    b = await makeStore('st-b')
  })

  it('자기 매장 폴더에만 올릴 수 있다', async () => {
    await put(a.user, 'images', `${a.storeId}/logo.png`)
    await expect(put(a.user, 'images', `${b.storeId}/logo.png`)).rejects.toThrow(/row-level security/)
    await expect(put(a.user, 'images', `logo.png`)).rejects.toThrow(/row-level security/)
    await expect(put(a.user, 'other', `${a.storeId}/x.png`)).rejects.toThrow(/row-level security|foreign key/)
    await expect(put(guest(), 'images', `${a.storeId}/x.png`)).rejects.toThrow(/row-level security/)
  })

  it('다른 매장의 파일은 보이지 않고 지울 수도 없다', async () => {
    await put(b.user, 'images', `${b.storeId}/secret.png`)
    expect((await a.user.q(`select name from storage.objects`)).map((r) => r.name)).toEqual([`${a.storeId}/logo.png`])
    await a.user.q(`delete from storage.objects where name like $1`, [`${b.storeId}/%`])
    await a.user.q(`update storage.objects set name = $1 where name = $2`, [`${a.storeId}/stolen.png`, `${b.storeId}/secret.png`])
    expect((await sql(`select 1 from storage.objects where name = $1`, [`${b.storeId}/secret.png`])).length).toBe(1)
  })

  it('저장 공간 한도를 넘으면 더 올릴 수 없다', async () => {
    await sql(`update public.stores set storage_quota_mb = 1 where id = $1`, [a.storeId])
    await put(a.user, 'images', `${a.storeId}/big.png`, 2 * 1048576)
    const usage = await a.user.rpc<{ used_bytes: number; quota_bytes: number }>('my_storage_usage')
    expect(usage.quota_bytes).toBe(1048576)
    expect(usage.used_bytes).toBeGreaterThan(usage.quota_bytes)
    await expect(put(a.user, 'images', `${a.storeId}/more.png`)).rejects.toThrow(/row-level security/)
    // 덮어쓰기·이름 바꾸기도 막힌다 (지워서 공간을 비워야 한다)
    await expect(a.user.q(`update storage.objects set metadata = '{"size": 5}' where name = $1`, [`${a.storeId}/logo.png`]))
      .rejects.toThrow(/row-level security/)
    await expect(a.user.q(`update storage.objects set name = $1 where name = $2`, [`${a.storeId}/renamed.png`, `${a.storeId}/logo.png`]))
      .rejects.toThrow(/row-level security/)
    await a.user.q(`delete from storage.objects where name = $1`, [`${a.storeId}/big.png`])
    await a.user.q(`update storage.objects set name = $1 where name = $2`, [`${a.storeId}/renamed.png`, `${a.storeId}/logo.png`])
    await a.user.q(`update storage.objects set name = $1 where name = $2`, [`${a.storeId}/logo.png`, `${a.storeId}/renamed.png`])
    // 다른 매장은 영향 없다
    await put(b.user, 'images', `${b.storeId}/ok.png`)
  })

  it('매장은 영상 파일을 올릴 수 없다 (브레이크 영상은 최고 관리자만 관리한다)', async () => {
    await expect(put(b.user, 'videos', `${b.storeId}/v.mp4`)).rejects.toThrow(/row-level security/)
    await put(b.user, 'images', `${b.storeId}/still-ok.png`)
    // 예전에 올려 둔 영상을 덮어쓰는 것도 막힌다. 지우는 것은 된다 (자기 폴더)
    await sql(`insert into storage.objects (bucket_id, name, metadata) values ('videos', $1, '{"size": 10}')`, [`${b.storeId}/old.mp4`])
    await expect(b.user.q(`update storage.objects set metadata = '{"size": 20}' where name = $1`, [`${b.storeId}/old.mp4`]))
      .rejects.toThrow(/row-level security/)
    await b.user.q(`delete from storage.objects where name = $1`, [`${b.storeId}/old.mp4`])
    expect((await sql(`select 1 from storage.objects where name = $1`, [`${b.storeId}/old.mp4`])).length).toBe(0)
  })

  it('최고 관리자는 관리자 폴더(admin/)에만 올리고, 매장과 손님은 그 폴더를 건드릴 수 없다', async () => {
    const admin = as(await makeUser('super_admin', null))
    const tag = Math.random().toString(36).slice(2, 10)
    const video = `admin/video-${tag}.mp4`
    const thumb = `admin/thumb-${tag}.png`
    const mine = () => sql<{ bucket_id: string; name: string }>(`select bucket_id, name from storage.objects where name like $1 order by name`, [`%${tag}%`])
    await put(admin, 'videos', video)
    await put(admin, 'images', thumb)
    // 관리자라도 매장 폴더에는 올리지 못하고, 자기 파일을 매장 폴더로 옮기지도 못한다
    await expect(put(admin, 'videos', `${a.storeId}/v-${tag}.mp4`)).rejects.toThrow(/row-level security/)
    await expect(put(admin, 'images', `${a.storeId}/x-${tag}.png`)).rejects.toThrow(/row-level security/)
    await expect(admin.q(`update storage.objects set name = $1 where name = $2`, [`${a.storeId}/moved-${tag}.mp4`, video])).rejects.toThrow(/row-level security/)
    await expect(put(a.user, 'videos', `admin/video-store-${tag}.mp4`)).rejects.toThrow(/row-level security/)
    await expect(put(a.user, 'images', `admin/thumb-store-${tag}.png`)).rejects.toThrow(/row-level security/)
    await expect(put(guest(), 'videos', `admin/video-guest-${tag}.mp4`)).rejects.toThrow(/row-level security/)
    // 매장은 관리자 파일을 목록으로 볼 수 없고, 지우거나 이름을 바꿀 수도 없다
    expect((await a.user.q(`select name from storage.objects where name like 'admin/%'`)).length).toBe(0)
    await a.user.q(`delete from storage.objects where name like 'admin/%'`)
    await a.user.q(`update storage.objects set name = $1 where name = $2`, [`${a.storeId}/stolen-${tag}.mp4`, video])
    // 매장이 자기 파일을 관리자 폴더나 영상 버킷으로 옮기는 것도 막힌다
    const own = `${a.storeId}/own-${tag}.png`
    await put(a.user, 'images', own)
    await expect(a.user.q(`update storage.objects set name = $1 where name = $2`, [`admin/thumb-fake-${tag}.png`, own])).rejects.toThrow(/row-level security/)
    await expect(a.user.q(`update storage.objects set bucket_id = 'videos' where name = $1`, [own])).rejects.toThrow(/row-level security/)
    expect(await mine()).toEqual([
      { bucket_id: 'images', name: own },
      { bucket_id: 'images', name: thumb },
      { bucket_id: 'videos', name: video },
    ].sort((x, y) => (x.name < y.name ? -1 : 1)))
    // 꺼진 관리자 계정은 올리지도 지우지도 못한다
    const offId = await makeUser('super_admin', null)
    await sql(`update public.users set is_active = false where id = $1`, [offId])
    await expect(put(as(offId), 'videos', `admin/video-off-${tag}.mp4`)).rejects.toThrow(/row-level security/)
    await as(offId).q(`delete from storage.objects where name = $1`, [video])
    expect((await mine()).length).toBe(3)

    await admin.q(`delete from storage.objects where name = $1`, [video])
    expect((await mine()).map((r) => r.name)).not.toContain(video)
    await sql(`delete from storage.objects where name like $1`, [`%${tag}%`])
  })
})
