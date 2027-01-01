// 디자인 관리(만들기·미리보기·적용 순서)와 브레이크 영상(등록·올리기·브레이크 재생·복귀·실패해도 클락 정상).
import type { Browser, BrowserContext, Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { adminClient, makeStore, rpc, type ApiStore } from '../api/helpers.ts'
import { appUrl, faceProblems, faces, launch, newPage, overflowX, seconds, settle, shot, signIn } from './helpers.ts'

let browser: Browser
let store: ApiStore
let rival: ApiStore
let op: { context: BrowserContext; page: Page; errors: string[] }
let guest: { context: BrowserContext; page: Page; errors: string[] }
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
const setBreakVideo = async (value: Record<string, unknown>) => {
  const { error } = await store.c.from('tournaments').update({ break_video: value }).eq('id', tournamentId)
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
  store = await makeStore(admin, 'look')
  rival = await makeStore(admin, 'rival')
  const made = await rpc(store.c, 'create_tournament', { p: { name: 'DESIGN EVENT', clock_label: 'TABLE A', entries: 64, starting_chips: 30000, reg_close_level: 3 } })
  tournamentId = made.tournament_id
  clockId = made.clock_id

  op = await newPage(browser)
  guest = await newPage(browser, { width: 1280, height: 720 })
  await signIn(op.page, 'store', store.loginId, store.password)
  await op.page.getByTestId('store-name').waitFor()
})

afterAll(async () => {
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
      return { timer: box(blocks[0])!, blinds: box(blocks[1])!, foot: box(el.querySelector('.face-foot'))!, height: f.height, width: f.width }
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
        if (id === 'sidebar') {
          expect(b.foot.x, where).toBeGreaterThanOrEqual(Math.max(b.timer.right, b.blinds.right) - 1)
          expect(b.foot.y, where).toBeLessThan(b.timer.bottom)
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

describe('브레이크 영상', () => {
  test('유튜브 주소로 등록한다 (잘못된 주소는 받지 않는다)', async () => {
    const page = op.page
    await page.getByRole('navigation', { name: '매장 메뉴' }).getByRole('link', { name: '브레이크 영상 관리' }).click()
    await page.getByTestId('video-youtube').first().click()
    await page.locator('input[name="video_url"]').fill('https://example.com/watch?v=' + YT)
    await dialog(page).getByText('유튜브 영상 주소가 아닙니다').waitFor()
    expect(await page.getByTestId('video-save').isDisabled()).toBe(true)
    await page.locator('input[name="video_url"]').fill(`https://youtu.be/${YT}?si=abc`)
    await page.locator('input[name="video_title"]').fill('매장 홍보 영상')
    await page.getByTestId('video-save').click()
    await toast(page, '영상을 등록했습니다')
    const card = page.getByTestId('video-card').filter({ hasText: '매장 홍보 영상' })
    await card.getByText('유튜브', { exact: true }).waitFor()
    const row = (await store.c.from('videos').select('id, source, youtube_id').eq('title', '매장 홍보 영상').single()).data!
    expect(row).toMatchObject({ source: 'youtube', youtube_id: YT })
    youtubeVideoId = row.id
  })

  test('영상 파일을 올린다 (형식이 다른 파일은 받지 않고, 올린 만큼 사용량이 는다)', async () => {
    const page = op.page
    const webm = await makeWebm(page, 1600)
    expect(webm.length).toBeGreaterThan(1000)
    const usageBefore = (await page.getByTestId('video-usage').textContent()) ?? ''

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
    const row = (await store.c.from('videos').select('id, source, storage_path, thumbnail_path, size_bytes').eq('title', '스폰서 영상').single()).data!
    expect(row.source).toBe('upload')
    expect(row.storage_path).toMatch(new RegExp(`^${store.storeId}/video-`))
    expect(row.size_bytes).toBe(webm.length)
    // 영상의 한 장면이 썸네일로 저장된다
    expect(row.thumbnail_path).toMatch(new RegExp(`^${store.storeId}/thumb-`))
    fileVideoId = row.id
    await expect.poll(() => page.getByTestId('video-usage').textContent(), { timeout: 8000 }).not.toBe(usageBefore)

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

  test('토너먼트에 영상을 지정하면 브레이크가 시작될 때 자동으로 나오고, 브레이크가 끝나면 클락 화면으로 돌아온다', async () => {
    const page = op.page
    await page.goto(appUrl(`/store/tournaments/${tournamentId}`))
    await page.locator('select[name="break_video_mode"]').selectOption('single')
    await page.locator('select[name="break_video_single"] option', { hasText: '스폰서 영상' }).waitFor({ state: 'attached' })
    await page.locator('select[name="break_video_single"]').selectOption(fileVideoId)
    await shot(page, 'video-tournament-fields')
    await page.getByTestId('tournament-save').click()
    await toast(page, '저장했습니다')
    expect((await store.c.from('tournaments').select('break_video').eq('id', tournamentId).single()).data!.break_video)
      .toEqual({ mode: 'single', ids: [fileVideoId], loop: true, autoplay: true, sound: false })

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

  test('반복을 끄면 영상이 끝난 뒤 클락 화면으로 돌아오고, 버튼으로 다시 틀 수 있다. 자동 재생을 끄면 버튼을 눌러야 나온다', async () => {
    await setBreakVideo({ mode: 'single', ids: [fileVideoId], loop: false, autoplay: true, sound: false })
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
    await setBreakVideo({ mode: 'single', ids: [fileVideoId], loop: true, autoplay: false, sound: false })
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
  })

  test('영상을 “사용 안 함”으로 바꾸면 브레이크에 나오지 않는다', async () => {
    const page = op.page
    await setBreakVideo({ mode: 'single', ids: [fileVideoId], loop: true, autoplay: true, sound: false })
    await page.goto(appUrl('/store/videos'))
    const card = page.getByTestId('video-card').filter({ hasText: '스폰서 영상' })
    await card.getByText('사용', { exact: true }).click()
    await card.getByText('사용 안 함').waitFor()
    expect((await command('break_start', { duration_sec: 300 })).ok).toBe(true)
    await expect.poll(() => face(guest.page).getAttribute('data-break')).toBe('1')
    await guest.page.waitForTimeout(1500)
    expect(await guest.page.getByTestId('break-video').count()).toBe(0)
    expect(await guest.page.getByTestId('break-video-open').count()).toBe(0)
    // 다시 켜면 진행 중인 브레이크에도 바로 나온다
    await card.getByText('사용', { exact: true }).click()
    await guest.page.getByTestId('break-video').waitFor({ timeout: 10_000 })
    expect((await command('break_end')).ok).toBe(true)
    await guest.page.getByTestId('break-video').waitFor({ state: 'detached', timeout: 8000 })
  })

  test('영상을 불러오지 못해도 클락은 멈추지 않고, 잠시 뒤 클락 화면으로 돌아온다', async () => {
    // 유튜브에 닿지 못하는 상황을 만든다
    await guest.context.route(/youtube|ytimg/, (route) => route.abort())
    await setBreakVideo({ mode: 'single', ids: [youtubeVideoId], loop: true, autoplay: true, sound: false })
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
  })

  test('스트럭쳐에서 브레이크마다 영상을 따로 지정하면, 그 브레이크에는 지정한 영상이 나온다', async () => {
    const page = op.page
    await page.goto(appUrl('/store/structures/new'))
    await page.locator('input[name="structure_name"]').fill('영상 브레이크')
    await page.getByTestId('add-break').click()
    await page.getByTestId('add-level').click()
    const select = page.getByTestId('break-video-select')
    await select.locator('option', { hasText: '매장 홍보 영상' }).waitFor({ state: 'attached' })
    await select.selectOption(youtubeVideoId)
    await page.getByTestId('structure-save').click()
    await toast(page, '스트럭쳐를 저장했습니다')
    await page.waitForURL(/#\/store\/structures\/[0-9a-f-]{36}$/)
    const structureId = page.url().split('/').pop()!
    await page.reload()
    await expect.poll(() => page.getByTestId('break-video-select').inputValue(), { timeout: 8000 }).toBe(youtubeVideoId)
    const rows = (await store.c.from('structure_levels').select('kind, video_id').eq('structure_id', structureId).order('position')).data!
    expect(rows).toEqual([{ kind: 'level', video_id: null }, { kind: 'break', video_id: youtubeVideoId }, { kind: 'level', video_id: null }])

    // 이 스트럭쳐로 게임을 열어 브레이크에 들어가면, 게임 설정의 영상(올린 파일)이 아니라 그 브레이크에 지정한 영상(유튜브)이 나온다
    const made = await rpc(store.c, 'create_tournament', {
      p: { name: 'BREAK VIDEO GAME', structure_id: structureId, break_video: { mode: 'single', ids: [fileVideoId], loop: true, autoplay: true, sound: false } },
    })
    const send = (cmd: string) => rpc(store.c, 'clock_command', { p_clock_id: made.clock_id, p_cmd: cmd })
    await guest.context.route(/youtube|ytimg/, (route) => route.abort())
    await guest.page.goto(appUrl(`/c/${made.clock_id}?tv=1`))
    await face(guest.page).waitFor()
    expect((await send('start')).ok).toBe(true)
    await expect.poll(() => face(guest.page).getAttribute('data-state')).toBe('running')
    expect(await guest.page.getByTestId('break-video').count()).toBe(0)
    expect((await send('next')).ok).toBe(true)
    const frame = guest.page.getByTestId('break-video-youtube')
    await frame.waitFor({ timeout: 8000 })
    expect(await frame.getAttribute('src')).toContain(`/embed/${YT}?`)
    expect(await guest.page.getByTestId('break-video-file').count()).toBe(0)
    expect(await face(guest.page).getAttribute('data-break')).toBe('1')
    // 브레이크가 끝나 다음 레벨로 넘어가면 영상이 사라지고 클락 화면으로 돌아온다
    expect((await send('next')).ok).toBe(true)
    await guest.page.getByTestId('break-video').waitFor({ state: 'detached', timeout: 8000 })
    expect(await face(guest.page).getAttribute('data-break')).toBe('0')
    expect(faceProblems(await faces(guest.page))).toEqual([])
    await guest.context.unroute(/youtube|ytimg/)
  })

  test('다른 매장의 영상은 볼 수도, 지울 수도 없고, 영상을 지우면 파일도 함께 지워진다', async () => {
    expect((await rival.c.from('videos').select('id').eq('id', fileVideoId)).data).toEqual([])
    expect((await rival.c.from('videos').delete().eq('id', fileVideoId).select('id')).data).toEqual([])
    const before = (await store.c.from('videos').select('storage_path, thumbnail_path').eq('id', fileVideoId).single()).data!
    // 남의 파일은 지워지지 않는다
    await rival.c.storage.from('videos').remove([before.storage_path])
    const url = store.c.storage.from('videos').getPublicUrl(before.storage_path).data.publicUrl
    expect((await fetch(url, { method: 'HEAD' })).status).toBe(200)

    const page = op.page
    await page.goto(appUrl('/store/videos'))
    await page.getByTestId('video-card').filter({ hasText: '스폰서 영상' }).getByRole('button', { name: '삭제' }).click()
    await dialog(page).getByRole('button', { name: '삭제' }).click()
    await toast(page, '삭제했습니다')
    expect(await page.getByTestId('video-card').filter({ hasText: '스폰서 영상' }).count()).toBe(0)
    expect((await store.c.from('videos').select('id').eq('id', fileVideoId)).data).toEqual([])
    expect((await fetch(url, { method: 'HEAD' })).status).toBe(404)
    const thumbUrl = store.c.storage.from('images').getPublicUrl(before.thumbnail_path).data.publicUrl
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
  })
})
