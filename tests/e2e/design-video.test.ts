// 디자인 관리(만들기·미리보기·적용 순서)와 브레이크 영상(최고 관리자만 등록·올리기, 모든 매장의 브레이크에 재생·복귀·실패해도 클락 정상).
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Browser, BrowserContext, Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { adminClient, makeStore, rpc, type ApiStore } from '../api/helpers.ts'
import { appUrl, faceProblems, faces, launch, newPage, overflowX, seconds, settle, shot, signIn } from './helpers.ts'

let browser: Browser
let store: ApiStore
let rival: ApiStore
let op: { context: BrowserContext; page: Page; errors: string[] }
let guest: { context: BrowserContext; page: Page; errors: string[] }
let boss: { context: BrowserContext; page: Page; errors: string[] }
let adminApi: SupabaseClient
let rivalClockId = ''
let tournamentId = ''
let clockId = ''
let casinoId = ''
let neonId = ''
let fileVideoId = ''
let youtubeVideoId = ''

const YT = 'dQw4w9WgXcQ'
const LAYOUTS = ['center', 'focus', 'blinds', 'split', 'mirror', 'sidebar', 'lower']
const toast = (page: Page, text: string) => page.getByRole('status').filter({ hasText: text }).first().waitFor({ timeout: 8000 })
const dialog = (page: Page) => page.getByRole('dialog')
const face = (page: Page) => page.getByTestId('clock-face').first()
/** 클락 화면에 실제로 적용된 값 */
// 브라우저 안에서 도는 함수라 요소 타입은 any 로 둔다 (시험 코드는 DOM 타입 없이 검사한다)
const faceLook = (page: Page): Promise<{ layout: string; timer: string }> =>
  face(page).evaluate((el: any) => ({ layout: el.getAttribute('data-layout'), timer: el.style.getPropertyValue('--f-timer') }))
const expectLook = (page: Page, want: { layout: string; timer: string }, message: string) =>
  expect.poll(() => faceLook(page), { timeout: 10_000, message }).toEqual(want)
const command = (cmd: string, args: Record<string, unknown> = {}) => rpc(store.c, 'clock_command', { p_clock_id: clockId, p_cmd: cmd, p_args: args })
/** 트는 방법 (최고 관리자의 서비스 설정) */
const setPlay = (value: { mode?: string; loop?: boolean; autoplay?: boolean; sound?: boolean }) =>
  rpc(adminApi, 'admin_set_setting', { p_key: 'break_video', p_value: { mode: 'sequence', loop: true, autoplay: true, sound: false, ...value } })
/** 영상을 켜고 끈다 (켜 둔 영상만 브레이크에 나온다) */
const setEnabled = async (id: string, on: boolean) => {
  const { error } = await adminApi.from('break_videos').update({ is_enabled: on }).eq('id', id)
  if (error) throw new Error(error.message)
}
const timerSeconds = async (page: Page) => seconds((await page.getByTestId('face-timer').first().textContent()) ?? '')

/** 짧은 시험용 영상(WEBM)을 브라우저에서 직접 만든다 */
async function makeWebm(page: Page, ms: number): Promise<Buffer> {
  const base64 = await page.evaluate(`(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = 320
    canvas.height = 180
    const ctx = canvas.getContext('2d')
    let n = 0
    const draw = () => {
      ctx.fillStyle = 'hsl(' + (n * 24) + ', 75%, 45%)'
      ctx.fillRect(0, 0, 320, 180)
      ctx.fillStyle = '#fff'
      ctx.font = 'bold 44px sans-serif'
      ctx.fillText('BREAK ' + n, 60, 105)
      n++
    }
    draw()
    const timer = setInterval(draw, 50)
    const recorder = new MediaRecorder(canvas.captureStream(20), { mimeType: 'video/webm;codecs=vp8' })
    const chunks = []
    recorder.ondataavailable = (e) => chunks.push(e.data)
    const stopped = new Promise((resolve) => { recorder.onstop = resolve })
    recorder.start()
    await new Promise((resolve) => setTimeout(resolve, ${ms}))
    recorder.stop()
    await stopped
    clearInterval(timer)
    const bytes = new Uint8Array(await new Blob(chunks).arrayBuffer())
    let text = ''
    for (let i = 0; i < bytes.length; i++) text += String.fromCharCode(bytes[i])
    return btoa(text)
  })()`) as string
  return Buffer.from(base64, 'base64')
}

const fileVideo = (page: Page) => page.getByTestId('break-video-file')
const isPlaying = (page: Page) =>
  fileVideo(page).evaluate((v: any) => !v.paused && v.currentTime > 0 && v.readyState >= 2).catch(() => false) as Promise<boolean>

beforeAll(async () => {
  browser = await launch()
  const admin = await adminClient()
  adminApi = admin
  store = await makeStore(admin, 'look')
  rival = await makeStore(admin, 'rival')
  // 브레이크 영상은 모든 매장에 똑같이 나오므로 깨끗한 상태에서 시작한다
  await admin.from('break_videos').delete().neq('title', '')
  const made = await rpc(store.c, 'create_tournament', { p: { name: 'DESIGN EVENT', clock_label: 'TABLE A', entries: 64, starting_chips: 30000, reg_close_level: 3 } })
  tournamentId = made.tournament_id
  clockId = made.clock_id

  op = await newPage(browser)
  guest = await newPage(browser, { width: 1280, height: 720 })
  await signIn(op.page, 'store', store.loginId, store.password)
  await op.page.getByTestId('store-name').waitFor()
  boss = await newPage(browser)
  await signIn(boss.page, 'admin', 'admin', 'admin-pass-1234')
  await boss.page.getByRole('navigation', { name: '관리자 메뉴' }).waitFor()
})

afterAll(async () => {
  // 다른 시험의 브레이크에 영상이 나오지 않게 되돌려 둔다
  await adminApi?.from('break_videos').delete().neq('title', '')
  await setPlay({}).catch(() => {})
  await browser?.close()
})

describe('디자인 관리', () => {
  test('템플릿에서 새 디자인을 만들면 고치는 대로 미리보기가 바뀌고, 저장해 매장 기본으로 지정하면 손님 화면에 적용된다', async () => {
    const page = op.page
    await page.getByRole('navigation', { name: '매장 메뉴' }).getByRole('link', { name: '디자인 관리' }).click()
    await page.getByTestId('design-new').click()
    // 템플릿이 모두 미리보기와 함께 나온다
    for (const id of ['hunter', 'classic', 'broadcast', 'minimal', 'casino', 'neon', 'paper', 'custom']) await page.getByTestId(`template-${id}`).waitFor()
    await shot(page, 'design-templates')
    await page.getByTestId('template-casino').click()
    await page.waitForURL(/#\/store\/designs\/new\?template=casino$/)

    const preview = page.getByTestId('design-preview')
    await preview.getByTestId('clock-face').waitFor()
    expect(await faceLook(preview as unknown as Page)).toEqual({ layout: 'center', timer: '#ffe9a6' })

    // 고치면 저장하기 전에 미리보기에 바로 보인다
    await page.getByTestId('layout-split').click()
    await page.getByLabel('타이머 색 코드').fill('#12ddff')
    await page.getByLabel('타이머 색 코드').blur()
    await expect.poll(() => faceLook(preview as unknown as Page)).toEqual({ layout: 'split', timer: '#12ddff' })
    // 장면을 바꿔 가며 볼 수 있다
    await page.getByRole('button', { name: '브레이크', exact: true }).click()
    await expect.poll(() => preview.getByTestId('clock-face').getAttribute('data-break')).toBe('1')
    expect(faceProblems(await faces(page))).toEqual([])
    await page.getByRole('button', { name: '진행 중', exact: true }).click()
    expect(faceProblems(await faces(page))).toEqual([])
    expect(await overflowX(page)).toBeLessThanOrEqual(0)

    // 이름이 없으면 저장할 수 없다
    expect(await page.getByTestId('design-save').isDisabled()).toBe(true)
    await page.locator('input[name="design_name"]').fill('카지노 나이트')
    await shot(page, 'design-edit')
    await page.getByTestId('design-save').click()
    await toast(page, '디자인을 저장했습니다')
    await page.waitForURL(/#\/store\/designs\/[0-9a-f-]{36}$/)
    casinoId = page.url().split('/').pop()!

    // 다시 열어도 그대로
    await page.reload()
    await page.getByTestId('design-preview').getByTestId('clock-face').waitFor()
    expect(await page.locator('input[name="design_name"]').inputValue()).toBe('카지노 나이트')
    expect(await page.getByTestId('layout-split').getAttribute('aria-checked')).toBe('true')
    expect(await faceLook(page.getByTestId('design-preview') as unknown as Page)).toEqual({ layout: 'split', timer: '#12ddff' })

    // 손님 화면은 아직 기본 템플릿(클래식)이다
    await guest.page.goto(appUrl(`/c/${clockId}`))
    await face(guest.page).waitFor()
    const before = await faceLook(guest.page)
    expect(before.layout).toBe('center')
    expect(before.timer).not.toBe('#12ddff')

    // 매장 기본으로 지정 → 새로 고치지 않아도 손님 화면이 바뀐다
    await page.goto(appUrl('/store/designs'))
    const card = page.getByTestId('design-card').filter({ hasText: '카지노 나이트' })
    await card.getByRole('button', { name: '기본으로 지정' }).click()
    await toast(page, '매장 기본 디자인으로 지정했습니다')
    await card.getByRole('button', { name: '기본 해제' }).waitFor()
    await shot(page, 'design-list')
    await expectLook(guest.page, { layout: 'split', timer: '#12ddff' }, '매장 기본 디자인이 손님 화면에 적용')
    expect(faceProblems(await faces(guest.page))).toEqual([])
    await shot(guest.page, 'design-guest-default')
  })

  test('배치 샘플 7종: 누르면 미리보기가 그 배치로 바뀌고, 모든 장면과 가로·세로 화면에서 겹치거나 잘리지 않는다', async () => {
    const page = op.page
    await page.goto(appUrl('/store/designs/new?template=classic'))
    const preview = page.getByTestId('design-preview')
    await preview.getByTestId('clock-face').waitFor()
    // 샘플은 배치마다 하나씩, 지금 디자인 그대로 그려진다
    for (const id of LAYOUTS) {
      expect(await page.getByTestId(`layout-${id}`).getByTestId('clock-face').getAttribute('data-layout')).toBe(id)
    }
    await page.getByTestId('layout-center').scrollIntoViewIfNeeded()
    await shot(page, 'design-layout-samples')

    const problems: string[] = []
    for (const tall of [false, true]) {
      if (tall) await page.getByRole('button', { name: '세로 화면(휴대폰)으로' }).click()
      for (const id of LAYOUTS) {
        await page.getByTestId(`layout-${id}`).click()
        expect(await page.getByTestId(`layout-${id}`).getAttribute('aria-checked')).toBe('true')
        await expect.poll(() => preview.getByTestId('clock-face').getAttribute('data-layout')).toBe(id)
        for (const scene of ['진행 중', '마지막 1분', '브레이크', '일시정지', '시작 전', '종료']) {
          await page.getByRole('button', { name: scene, exact: true }).click()
          // 레벨이 바뀔 때의 전환 효과(0.5초쯤)가 끝난 모습을 본다
          await settle(page)
          // 화면의 모든 클락(큰 미리보기 + 작은 샘플 7개)을 본다
          for (const p of faceProblems(await faces(page))) problems.push(`${tall ? '세로' : '가로'} · ${id} · ${scene}: ${p}`)
        }
      }
    }
    expect(problems).toEqual([])
    expect(await overflowX(page)).toBeLessThanOrEqual(0)
    // 저장하지 않고 나간다
    await page.getByRole('link', { name: '‹ 디자인 관리' }).click()
    await dialog(page).getByRole('heading', { name: '저장하지 않고 나갈까요?' }).waitFor()
    await dialog(page).getByRole('button', { name: '나가기' }).click()
    await page.getByTestId('design-new').waitFor()
  }, 150_000)

  test('배치마다 손님 화면의 실제 크기(TV·노트북·태블릿·휴대폰)에서 모양이 맞고 겹치지 않는다', async () => {
    const page = guest.page
    const base = (await store.c.from('designs').select('config').eq('id', casinoId).single()).data!.config
    const setLayout = async (layout: string) => {
      const { error } = await store.c.from('designs').update({ config: { ...base, layout } }).eq('id', casinoId)
      if (error) throw new Error(error.message)
      await expect.poll(() => face(page).getAttribute('data-layout'), { timeout: 10_000, message: `손님 화면이 ${layout} 배치로` }).toBe(layout)
    }
    /** 시간 칸 · 블라인드 칸 · 아랫줄의 자리 */
    const boxes = () => face(page).evaluate((el: any) => {
      const box = (node: any) => {
        if (!node) return null
        const r = node.getBoundingClientRect()
        return { x: r.left, y: r.top, right: r.right, bottom: r.bottom }
      }
      const blocks = el.querySelectorAll('.face-main > .face-block')
      const f = el.getBoundingClientRect()
      // 양옆 칸 배치에서는 부가 정보가 왼쪽 칸(.face-foot-l)과 오른쪽 칸으로 나뉜다. 오른쪽 칸을 본다
      return { timer: box(blocks[0])!, blinds: box(blocks[1])!, foot: box(el.querySelector('.face-foot:not(.face-foot-l)'))!, height: f.height, width: f.width }
    })
    expect((await command('start')).ok).toBe(true)
    await expect.poll(() => face(page).getAttribute('data-state')).toBe('running')

    const sizes = [
      { name: 'tv', width: 1920, height: 1080 }, { name: 'laptop', width: 1366, height: 768 },
      { name: 'tablet', width: 1024, height: 768 }, { name: 'phone', width: 390, height: 844 },
    ]
    const problems: string[] = []
    for (const id of LAYOUTS) {
      await setLayout(id)
      for (const size of sizes) {
        await page.setViewportSize(size)
        await settle(page)
        for (const p of faceProblems(await faces(page))) problems.push(`${id} · ${size.name}: ${p}`)
        expect(await overflowX(page)).toBeLessThanOrEqual(0)
        const b = await boxes()
        if (size.name === 'phone') {
          // 세로로 긴 화면에서는 어느 배치든 위아래로 쌓인다
          expect(Math.abs(b.timer.x - b.blinds.x), `${id} · phone: 위아래로 쌓임`).toBeLessThan(2)
          expect(b.foot.y, `${id} · phone: 아랫줄은 아래에`).toBeGreaterThanOrEqual(Math.max(b.timer.bottom, b.blinds.bottom) - 1)
          continue
        }
        const where = `${id} · ${size.name}`
        if (id === 'center' || id === 'focus') expect(b.blinds.y, where).toBeGreaterThanOrEqual(b.timer.bottom - 1)
        if (id === 'blinds') expect(b.timer.y, where).toBeGreaterThanOrEqual(b.blinds.bottom - 1)
        if (id === 'split' || id === 'lower') expect(b.blinds.x, where).toBeGreaterThanOrEqual(b.timer.right - 1)
        if (id === 'mirror') expect(b.timer.x, where).toBeGreaterThanOrEqual(b.blinds.right - 1)
        if (id === 'sidebar' || id === 'center' || id === 'focus' || id === 'blinds') {
          // 부가 정보는 아래가 아니라 옆 칸에 (center·focus·blinds 는 양옆 칸, sidebar 는 오른쪽 칸)
          expect(b.foot.x, where).toBeGreaterThanOrEqual(Math.max(b.timer.right, b.blinds.right) - 1)
          expect(b.foot.y, where).toBeLessThan(Math.max(b.timer.bottom, b.blinds.bottom))
        } else {
          expect(b.foot.y, where).toBeGreaterThanOrEqual(Math.max(b.timer.bottom, b.blinds.bottom) - 1)
        }
        // 아래 띠: 클락이 화면 아래쪽 절반에 있고 위는 비어 있다
        if (id === 'lower') expect(b.timer.y, where).toBeGreaterThan(b.height * 0.4)
      }
      await page.setViewportSize({ width: 1280, height: 720 })
      await settle(page)
      await shot(page, `layout-${id}`)
    }
    expect(problems).toEqual([])

    // 브레이크 영상 없는 브레이크 화면도 배치마다 확인한다
    expect((await command('break_start', { duration_sec: 300 })).ok).toBe(true)
    await expect.poll(() => face(page).getAttribute('data-break')).toBe('1')
    for (const id of LAYOUTS) {
      await setLayout(id)
      await settle(page)
      for (const p of faceProblems(await faces(page))) problems.push(`${id} · 브레이크: ${p}`)
    }
    expect(problems).toEqual([])
    expect((await command('break_end')).ok).toBe(true)
    expect((await command('pause')).ok).toBe(true)
    // 다음 시험을 위해 원래 배치로
    await setLayout('split')
  })

  test('적용 순서: 클락에 지정 → 게임 전용 → 게임에 지정 → 매장 기본', async () => {
    const page = op.page
    const { data, error } = await store.c.from('designs')
      .insert({ store_id: store.storeId, name: '네온', config: { template: 'minimal', layout: 'focus', timerColor: '#00ff88' } }).select('id').single()
    expect(error).toBeNull()
    neonId = data!.id

    // 게임에 디자인 지정 → 매장 기본보다 먼저
    await page.goto(appUrl(`/store/tournaments/${tournamentId}`))
    await page.locator('select[name="design_id"] option', { hasText: '네온' }).waitFor({ state: 'attached' })
    await page.locator('select[name="design_id"]').selectOption(neonId)
    await page.getByTestId('tournament-save').click()
    await toast(page, '저장했습니다')
    await expectLook(guest.page, { layout: 'focus', timer: '#00ff88' }, '게임에 지정한 디자인')

    // 이 게임 전용 디자인 → 게임에 지정한 디자인보다 먼저
    await page.getByTestId('own-design').click()
    await page.waitForURL(/\/design$/)
    await page.getByTestId('design-preview').getByTestId('clock-face').waitFor()
    // 미리보기에는 이 게임의 이름이 나온다
    expect(await page.getByTestId('design-preview').getByTestId('face-title').textContent()).toContain('DESIGN EVENT')
    await page.getByTestId('layout-center').click()
    await page.getByLabel('타이머 색 코드').fill('#ff4fd8')
    await page.getByLabel('타이머 색 코드').blur()
    await page.getByTestId('design-save').click()
    await toast(page, '이 게임의 화면에 바로 반영됩니다')
    await expectLook(guest.page, { layout: 'center', timer: '#ff4fd8' }, '게임 전용 디자인')

    // 클락에 지정 → 무엇보다 먼저
    await page.goto(appUrl(`/store/tournaments/${tournamentId}`))
    await page.getByTestId('clock-design').locator('option', { hasText: '카지노 나이트' }).waitFor({ state: 'attached' })
    await page.getByTestId('clock-design').selectOption(casinoId)
    await expectLook(guest.page, { layout: 'split', timer: '#12ddff' }, '클락에 지정한 디자인')
    await shot(page, 'design-tournament-fields')

    // 하나씩 풀면 다음 순서의 디자인으로 돌아간다
    await page.getByTestId('clock-design').selectOption('')
    await expectLook(guest.page, { layout: 'center', timer: '#ff4fd8' }, '클락 지정을 풀면 게임 전용 디자인')
    await page.getByTestId('own-design').click()
    await page.getByRole('button', { name: '전용 디자인 지우기' }).click()
    await dialog(page).getByRole('button', { name: '지우기' }).click()
    await toast(page, '전용 디자인을 지웠습니다')
    await expectLook(guest.page, { layout: 'focus', timer: '#00ff88' }, '전용을 지우면 게임에 지정한 디자인')

    // 쓰던 디자인을 지우면 매장 기본으로 돌아간다 (화면이 깨지지 않는다)
    await page.goto(appUrl('/store/designs'))
    await page.getByTestId('design-card').filter({ hasText: '네온' }).getByRole('button', { name: '삭제' }).click()
    await dialog(page).getByRole('button', { name: '삭제' }).click()
    await toast(page, '삭제했습니다')
    await expectLook(guest.page, { layout: 'split', timer: '#12ddff' }, '지정한 디자인을 지우면 매장 기본')
  })

  test('다른 매장의 디자인은 볼 수도, 고칠 수도, 가져다 쓸 수도 없다', async () => {
    expect((await rival.c.from('designs').select('id').eq('id', casinoId)).data).toEqual([])
    expect((await rival.c.from('designs').update({ name: '훔침' }).eq('id', casinoId).select('id')).data).toEqual([])
    expect((await rival.c.from('designs').delete().eq('id', casinoId).select('id')).data).toEqual([])
    // 자기 매장 기본 디자인·게임 디자인으로 남의 디자인을 지정할 수 없다
    expect((await rival.c.from('stores').update({ default_design_id: casinoId }).eq('id', rival.storeId).select('id')).error).not.toBeNull()
    const made = await rpc(rival.c, 'create_tournament', { p: { name: 'RIVAL GAME' } })
    expect((await rival.c.from('tournaments').update({ design_id: casinoId }).eq('id', made.tournament_id).select('id')).error).not.toBeNull()
    expect((await rival.c.from('tournament_clocks').update({ design_id: casinoId }).eq('id', made.clock_id).select('id')).error).not.toBeNull()
    // 원래 매장의 디자인은 그대로
    expect((await store.c.from('designs').select('name').eq('id', casinoId).single()).data).toEqual({ name: '카지노 나이트' })
  })
})

describe('브레이크 영상 (최고 관리자만 관리한다)', () => {
  test('관리자가 유튜브 주소로 등록한다 (잘못된 주소는 받지 않는다)', async () => {
    const page = boss.page
    await page.getByRole('navigation', { name: '관리자 메뉴' }).getByRole('link', { name: '브레이크 영상' }).click()
    await page.getByTestId('video-settings').waitFor({ timeout: 8000 })
    await page.getByTestId('video-youtube').first().click()
    await page.locator('input[name="video_url"]').fill('https://example.com/watch?v=' + YT)
    await dialog(page).getByText('유튜브 영상 주소가 아닙니다').waitFor()
    expect(await page.getByTestId('video-save').isDisabled()).toBe(true)
    await page.locator('input[name="video_url"]').fill(`https://youtu.be/${YT}?si=abc`)
    await page.locator('input[name="video_title"]').fill('서비스 안내 영상')
    await page.getByTestId('video-save').click()
    await toast(page, '영상을 등록했습니다')
    const card = page.getByTestId('video-card').filter({ hasText: '서비스 안내 영상' })
    await card.getByText('유튜브', { exact: true }).waitFor()
    const row = (await adminApi.from('break_videos').select('id, source, youtube_id').eq('title', '서비스 안내 영상').single()).data!
    expect(row).toMatchObject({ source: 'youtube', youtube_id: YT })
    youtubeVideoId = row.id
  })

  test('관리자가 영상 파일을 올린다 (형식이 다른 파일은 받지 않고, 관리자 폴더에 저장된다)', async () => {
    const page = boss.page
    const webm = await makeWebm(page, 1600)
    expect(webm.length).toBeGreaterThan(1000)

    await page.getByTestId('video-upload').click()
    await page.getByTestId('video-file').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') })
    await dialog(page).getByText('MP4 · WEBM 영상만 올릴 수 있습니다.').waitFor()
    expect(await page.getByTestId('video-save').isDisabled()).toBe(true)

    await page.getByTestId('video-file').setInputFiles({ name: '스폰서 영상.webm', mimeType: 'video/webm', buffer: webm })
    // 제목은 파일 이름으로 미리 채워진다
    await expect.poll(() => page.locator('input[name="video_title"]').inputValue()).toBe('스폰서 영상')
    await page.getByTestId('video-save').click()
    await toast(page, '영상을 올렸습니다')
    const card = page.getByTestId('video-card').filter({ hasText: '스폰서 영상' })
    await card.getByText('올린 파일').waitFor()
    const row = (await adminApi.from('break_videos').select('id, source, storage_path, thumbnail_path, size_bytes, sort_order').eq('title', '스폰서 영상').single()).data!
    expect(row.source).toBe('upload')
    expect(row.storage_path).toMatch(/^admin\/video-/)
    expect(row.size_bytes).toBe(webm.length)
    // 영상의 한 장면이 썸네일로 저장된다
    expect(row.thumbnail_path).toMatch(/^admin\/thumb-/)
    expect(row.sort_order, '나중에 등록한 것이 뒤에 온다').toBe(2)
    fileVideoId = row.id

    // 미리 보기에서 실제로 재생된다
    await card.getByRole('button', { name: '미리 보기', exact: true }).click()
    const player = page.getByTestId('video-preview')
    await player.waitFor()
    await player.evaluate((v: any) => v.play())
    await expect.poll(() => player.evaluate((v: any) => v.currentTime > 0)).toBe(true)
    await dialog(page).getByRole('button', { name: '닫기' }).click()
    expect(await overflowX(page)).toBeLessThanOrEqual(0)
    await shot(page, 'video-list')
  })

  test('차례를 바꾸면 모든 매장의 클락이 받는 순서가 바뀐다', async () => {
    const page = boss.page
    const titles = () => page.getByTestId('video-card').locator('p[title]').evaluateAll((els: any[]) => els.map((el) => el.getAttribute('title')))
    expect(await titles()).toEqual(['서비스 안내 영상', '스폰서 영상'])
    await page.getByTestId('video-card').filter({ hasText: '스폰서 영상' }).getByTestId('video-up').click()
    await expect.poll(titles, { timeout: 8000 }).toEqual(['스폰서 영상', '서비스 안내 영상'])
    const own = await rpc(store.c, 'store_clock', { p_clock_id: clockId })
    expect(own.break_video.ids).toEqual([fileVideoId, youtubeVideoId])
    expect(own.videos.map((v: { title: string }) => v.title)).toEqual(['스폰서 영상', '서비스 안내 영상'])
    const made = await rpc(rival.c, 'create_tournament', { p: { name: 'RIVAL EVENT' } })
    rivalClockId = made.clock_id
    expect((await rpc(rival.c, 'store_clock', { p_clock_id: rivalClockId })).break_video.ids, '다른 매장도 같은 목록을 받는다').toEqual([fileVideoId, youtubeVideoId])
  })

  test('매장 운영 화면에는 영상 메뉴도, 게임·브레이크별 영상 설정도 없다. 매장 계정으로는 영상을 읽거나 만들 수 없다', async () => {
    const page = op.page
    const menu = await page.getByRole('navigation', { name: '매장 메뉴' }).getByRole('link').allInnerTexts()
    expect(menu.filter((m) => m.includes('영상'))).toEqual([])
    await page.goto(appUrl(`/store/tournaments/${tournamentId}`))
    await page.getByTestId('tournament-save').waitFor({ timeout: 8000 })
    expect(await page.locator('select[name="break_video_mode"]').count()).toBe(0)
    expect(await page.getByText('브레이크 영상').count()).toBe(0)
    // 브레이크가 들어 있는 스트럭쳐를 열어도 브레이크 줄에 영상 고르기가 없다
    const withBreak = (await store.c.from('structure_levels').select('structure_id').eq('kind', 'break').limit(1)).data!
    expect(withBreak.length).toBe(1)
    await page.goto(appUrl(`/store/structures/${withBreak[0].structure_id}`))
    await page.getByTestId('structure-save').waitFor({ timeout: 8000 })
    expect(await page.getByTestId('break-video-select').count()).toBe(0)
    expect(await page.locator('select[aria-label="이 브레이크에 틀 영상"]').count()).toBe(0)
    // 예전 주소로 들어가도 영상 화면은 없다
    await page.goto(appUrl('/store/videos'))
    await page.waitForTimeout(800)
    expect(await page.getByTestId('video-card').count()).toBe(0)
    expect(await page.getByTestId('video-youtube').count()).toBe(0)

    // 화면을 거치지 않고 직접 요청해도 막힌다
    expect((await store.c.from('break_videos').select('id')).data).toEqual([])
    expect((await store.c.from('break_videos').insert({ title: '매장이 넣음', source: 'youtube', youtube_id: YT }).select('id')).error).not.toBeNull()
    expect((await store.c.from('break_videos').update({ is_enabled: false }).eq('id', fileVideoId).select('id')).data).toEqual([])
    expect((await store.c.from('break_videos').delete().eq('id', fileVideoId).select('id')).data).toEqual([])
    expect((await rpc(store.c, 'admin_set_setting', { p_key: 'break_video', p_value: { mode: 'none', loop: true, autoplay: true, sound: false } }).catch((e: Error) => e.message))).toMatch(/super admin required/)
    // 게임에 "영상 없음"을 적어 넣어도 클락이 받는 값은 관리자 설정이다
    await store.c.from('tournaments').update({ break_video: { mode: 'none', ids: [] } }).eq('id', tournamentId)
    expect((await rpc(store.c, 'store_clock', { p_clock_id: clockId })).break_video).toMatchObject({ mode: 'sequence', ids: [fileVideoId, youtubeVideoId] })
    // 관리자 화면의 주소도 매장 계정으로는 열리지 않는다
    await page.goto(appUrl('/admin/videos'))
    await page.waitForTimeout(800)
    expect(await page.getByTestId('video-settings').count()).toBe(0)
    await page.goto(appUrl('/store'))
    await page.getByTestId('store-name').waitFor()
  })

  test('브레이크가 시작되면 관리자가 켜 둔 영상이 자동으로 나오고, 브레이크가 끝나면 클락 화면으로 돌아온다', async () => {
    // 올린 파일 하나만 켜 둔다 (유튜브는 시험 환경에서 재생을 확인할 수 없다)
    await setEnabled(youtubeVideoId, false)

    // 레벨 진행 중에는 영상이 없다
    await guest.page.goto(appUrl(`/c/${clockId}?tv=1`))
    await face(guest.page).waitFor()
    expect((await command('resume')).ok).toBe(true)
    await expect.poll(() => face(guest.page).getAttribute('data-state')).toBe('running')
    expect(await guest.page.getByTestId('break-video').count()).toBe(0)

    // 브레이크 시작 → 소리 없이 자동 재생, 클락은 아래 띠에서 계속 흐른다
    expect((await command('break_start', { duration_sec: 300 })).ok).toBe(true)
    await guest.page.getByTestId('break-video').waitFor({ timeout: 8000 })
    await expect.poll(() => isPlaying(guest.page), { timeout: 10_000, message: '브레이크 영상이 재생 중' }).toBe(true)
    expect(await guest.page.getByTestId('break-video').getAttribute('data-muted')).toBe('1')
    expect(await face(guest.page).getAttribute('data-break')).toBe('1')
    const t1 = await timerSeconds(guest.page)
    expect(t1).toBeGreaterThan(280)
    await expect.poll(() => timerSeconds(guest.page), { timeout: 6000, message: '영상이 나오는 동안에도 남은 시간이 줄어든다' }).toBeLessThan(t1 - 1)
    expect(faceProblems(await faces(guest.page))).toEqual([])

    // 소리 켜기 버튼 (마우스를 움직이면 보인다)
    await guest.page.mouse.move(400, 300)
    await guest.page.getByTestId('break-video-sound').click()
    await expect.poll(() => guest.page.getByTestId('break-video').getAttribute('data-muted')).toBe('0')
    expect(await fileVideo(guest.page).evaluate((v: any) => v.muted)).toBe(false)
    expect(await isPlaying(guest.page)).toBe(true)
    await shot(guest.page, 'video-break-playing')

    // 브레이크 종료 → 영상이 사라지고 클락 화면으로 복귀
    expect((await command('break_end')).ok).toBe(true)
    await guest.page.getByTestId('break-video').waitFor({ state: 'detached', timeout: 8000 })
    expect(await face(guest.page).getAttribute('data-break')).toBe('0')
    expect(await guest.page.locator('.face-media').count()).toBe(0)
    expect(faceProblems(await faces(guest.page))).toEqual([])
  })

  test('영상을 등록하지 않은 다른 매장의 브레이크에도 같은 영상이 나온다', async () => {
    const send = (cmd: string, args: Record<string, unknown> = {}) => rpc(rival.c, 'clock_command', { p_clock_id: rivalClockId, p_cmd: cmd, p_args: args })
    const other = await newPage(browser, { width: 1280, height: 720 })
    try {
      await other.page.goto(appUrl(`/c/${rivalClockId}?tv=1`))
      await face(other.page).waitFor()
      expect((await send('start')).ok).toBe(true)
      await expect.poll(() => face(other.page).getAttribute('data-state')).toBe('running')
      expect((await send('break_start', { duration_sec: 300 })).ok).toBe(true)
      await other.page.getByTestId('break-video').waitFor({ timeout: 8000 })
      await expect.poll(() => isPlaying(other.page), { timeout: 10_000 }).toBe(true)
      expect((await send('break_end')).ok).toBe(true)
      await other.page.getByTestId('break-video').waitFor({ state: 'detached', timeout: 8000 })
      expect(other.errors).toEqual([])
    } finally {
      await other.context.close()
    }
  })

  test('관리자가 반복을 끄면 영상이 끝난 뒤 클락 화면으로 돌아오고, 버튼으로 다시 틀 수 있다. 자동 재생을 끄면 버튼을 눌러야 나온다', async () => {
    // 관리자 화면에서 "끝나면 다시 재생"을 끈다
    const page = boss.page
    const settings = page.getByTestId('video-settings')
    expect(await page.getByTestId('video-settings-save').isDisabled()).toBe(true)
    await settings.getByText('끝나면 다시 재생', { exact: true }).click()
    await shot(page, 'video-admin-settings')
    await page.getByTestId('video-settings-save').click()
    await toast(page, '저장했습니다')
    expect((await adminApi.from('public_settings').select('value').eq('key', 'break_video').single()).data!.value)
      .toEqual({ mode: 'sequence', loop: false, autoplay: true, sound: false })

    expect((await command('break_start', { duration_sec: 300 })).ok).toBe(true)
    await guest.page.getByTestId('break-video').waitFor({ timeout: 8000 })
    // 1.6초짜리 영상이 끝나면 브레이크 중이어도 클락 화면으로 돌아온다
    await guest.page.getByTestId('break-video').waitFor({ state: 'detached', timeout: 15_000 })
    expect(await face(guest.page).getAttribute('data-break')).toBe('1')
    expect(await guest.page.locator('.face-media').count()).toBe(0)
    expect(faceProblems(await faces(guest.page))).toEqual([])

    // 다시 틀기 (직접 눌렀으므로 소리가 켜진 채 시작한다)
    await guest.page.mouse.move(420, 320)
    await guest.page.getByTestId('break-video-open').click()
    await guest.page.getByTestId('break-video').waitFor()
    expect(await guest.page.getByTestId('break-video').getAttribute('data-muted')).toBe('0')
    await guest.page.getByTestId('break-video').waitFor({ state: 'detached', timeout: 15_000 })
    expect((await command('break_end')).ok).toBe(true)
    await expect.poll(() => face(guest.page).getAttribute('data-break')).toBe('0')

    // 자동 재생 끔: 브레이크가 시작돼도 영상이 나오지 않고, 버튼을 눌러야 나온다
    await setPlay({ autoplay: false })
    expect((await command('break_start', { duration_sec: 300 })).ok).toBe(true)
    await expect.poll(() => face(guest.page).getAttribute('data-break')).toBe('1')
    await guest.page.mouse.move(430, 330)
    await guest.page.getByTestId('break-video-open').waitFor()
    expect(await guest.page.getByTestId('break-video').count()).toBe(0)
    await guest.page.getByTestId('break-video-open').click()
    await expect.poll(() => isPlaying(guest.page), { timeout: 10_000 }).toBe(true)
    // 영상 닫기 → 클락만
    await guest.page.mouse.move(440, 340)
    await guest.page.getByTestId('break-video-close').click()
    await guest.page.getByTestId('break-video').waitFor({ state: 'detached' })
    expect(await face(guest.page).getAttribute('data-break')).toBe('1')
    expect((await command('break_end')).ok).toBe(true)
    await setPlay({})
  })

  test('관리자가 영상을 “사용 안 함”으로 바꾸면 나오지 않고, 다시 켜면 진행 중인 브레이크에 바로 나온다', async () => {
    const page = boss.page
    await page.reload()
    const card = page.getByTestId('video-card').filter({ hasText: '스폰서 영상' })
    await card.waitFor({ timeout: 8000 })
    await card.getByText('사용', { exact: true }).click()
    await card.getByText('사용 안 함').waitFor()
    expect((await command('break_start', { duration_sec: 300 })).ok).toBe(true)
    await expect.poll(() => face(guest.page).getAttribute('data-break')).toBe('1')
    await guest.page.waitForTimeout(1500)
    expect(await guest.page.getByTestId('break-video').count()).toBe(0)
    expect(await guest.page.getByTestId('break-video-open').count()).toBe(0)
    // 다시 켜면 열려 있는 매장 화면이 새로 고치지 않아도 따라온다
    await card.getByText('사용', { exact: true }).click()
    await guest.page.getByTestId('break-video').waitFor({ timeout: 10_000 })
    expect((await command('break_end')).ok).toBe(true)
    await guest.page.getByTestId('break-video').waitFor({ state: 'detached', timeout: 8000 })
  })

  test('“틀지 않음”으로 두면 어느 매장의 브레이크에도 영상이 나오지 않는다', async () => {
    const page = boss.page
    await page.locator('select[name="break_video_mode"]').selectOption('none')
    await page.getByTestId('video-settings-save').click()
    await expect.poll(async () => (await rpc(store.c, 'store_clock', { p_clock_id: clockId })).break_video.mode, { timeout: 8000 }).toBe('none')
    expect((await command('break_start', { duration_sec: 300 })).ok).toBe(true)
    await expect.poll(() => face(guest.page).getAttribute('data-break')).toBe('1')
    await guest.page.waitForTimeout(1500)
    expect(await guest.page.getByTestId('break-video').count()).toBe(0)
    expect(await guest.page.getByTestId('break-video-open').count()).toBe(0)
    expect((await command('break_end')).ok).toBe(true)
    await page.locator('select[name="break_video_mode"]').selectOption('sequence')
    await page.getByTestId('video-settings-save').click()
    await expect.poll(async () => (await rpc(store.c, 'store_clock', { p_clock_id: clockId })).break_video.mode, { timeout: 8000 }).toBe('sequence')
  })

  test('영상을 불러오지 못해도 클락은 멈추지 않고, 잠시 뒤 클락 화면으로 돌아온다', async () => {
    // 유튜브에 닿지 못하는 상황을 만든다
    await guest.context.route(/youtube|ytimg/, (route) => route.abort())
    await setEnabled(fileVideoId, false)
    await setEnabled(youtubeVideoId, true)
    expect((await command('break_start', { duration_sec: 300 })).ok).toBe(true)
    const frame = guest.page.getByTestId('break-video-youtube')
    await frame.waitFor({ timeout: 8000 })
    const src = (await frame.getAttribute('src')) ?? ''
    expect(src).toContain(`https://www.youtube-nocookie.com/embed/${YT}?`)
    expect(src).toContain('mute=1')
    expect(src).toContain('autoplay=1')

    const t1 = await timerSeconds(guest.page)
    await guest.page.getByTestId('break-video-note').waitFor({ timeout: 25_000 })
    expect(await guest.page.getByTestId('break-video-note').textContent()).toContain('영상을 재생하지 못해 클락 화면으로 돌아왔습니다')
    expect(await guest.page.getByTestId('break-video').count()).toBe(0)
    // 그동안 클락은 제 시간대로 흘렀다
    const t2 = await timerSeconds(guest.page)
    expect(t1 - t2).toBeGreaterThanOrEqual(10)
    expect(t1 - t2).toBeLessThanOrEqual(22)
    expect(await face(guest.page).getAttribute('data-break')).toBe('1')
    expect(faceProblems(await faces(guest.page))).toEqual([])
    await shot(guest.page, 'video-failed-back-to-clock')
    expect((await command('break_end')).ok).toBe(true)
    await guest.context.unroute(/youtube|ytimg/)
    await setEnabled(fileVideoId, true)
  })

  test('매장은 관리자의 영상 파일을 지울 수 없고, 관리자가 영상을 지우면 파일도 함께 지워진다', async () => {
    const before = (await adminApi.from('break_videos').select('storage_path, thumbnail_path').eq('id', fileVideoId).single()).data!
    // 남의 파일은 지워지지 않는다
    await store.c.storage.from('videos').remove([before.storage_path])
    await rival.c.storage.from('images').remove([before.thumbnail_path])
    const url = adminApi.storage.from('videos').getPublicUrl(before.storage_path).data.publicUrl
    const thumbUrl = adminApi.storage.from('images').getPublicUrl(before.thumbnail_path).data.publicUrl
    expect((await fetch(url, { method: 'HEAD' })).status).toBe(200)
    expect((await fetch(thumbUrl, { method: 'HEAD' })).status).toBe(200)
    // 매장은 영상 파일을 올릴 수도 없다
    const upload = await store.c.storage.from('videos').upload(`${store.storeId}/video-mine.webm`, new Blob([new Uint8Array(100)], { type: 'video/webm' }), { contentType: 'video/webm' })
    expect(upload.error).not.toBeNull()

    const page = boss.page
    await page.reload()
    await page.getByTestId('video-card').filter({ hasText: '스폰서 영상' }).getByRole('button', { name: '삭제' }).click()
    await dialog(page).getByRole('button', { name: '삭제' }).click()
    await toast(page, '삭제했습니다')
    expect(await page.getByTestId('video-card').filter({ hasText: '스폰서 영상' }).count()).toBe(0)
    expect((await adminApi.from('break_videos').select('id').eq('id', fileVideoId)).data).toEqual([])
    expect((await fetch(url, { method: 'HEAD' })).status).toBe(404)
    expect((await fetch(thumbUrl, { method: 'HEAD' })).status).toBe(404)
  })

  test('알림은 잠시 뒤 스스로 사라진다', async () => {
    await expect.poll(() => op.page.locator('[aria-live="polite"] > div').count(), { timeout: 9000 }).toBe(0)
  })

  test('화면에 오류가 없었다', () => {
    // 유튜브를 일부러 막은 시험에서 브라우저가 적는 줄은 뺀다
    const real = (list: string[]) => list.filter((line) => !/youtube|ytimg|ERR_FAILED|ERR_BLOCKED/i.test(line))
    expect(real(op.errors)).toEqual([])
    expect(real(guest.errors)).toEqual([])
    expect(real(boss.errors)).toEqual([])
  })
})
