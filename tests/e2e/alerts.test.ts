// 알림: 다음 레벨 · 마지막 레벨 · 브레이크 시작/종료 때 알림 띠가 뜨고, 소리를 켠 기기에서는 소리가 난다.
import type { Browser, BrowserContext, Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { adminClient, makeStore, rpc, type ApiStore } from '../api/helpers.ts'
import { appUrl, faceProblems, faces, launch, newPage, overflowX, shot, signIn } from './helpers.ts'

let browser: Browser
let store: ApiStore
let tv: { context: BrowserContext; page: Page; errors: string[] }
let op: { context: BrowserContext; page: Page; errors: string[] }
let clockId = ''
let clockB = ''

const level = (sb: number, bb: number, ante = 0) => ({ kind: 'level', small_blind: sb, big_blind: bb, ante, duration_sec: 600, note: '', is_enabled: true, video_id: null })
const command = (cmd: string, args: Record<string, unknown> = {}, id = clockId) => rpc(store.c, 'clock_command', { p_clock_id: id, p_cmd: cmd, p_args: args })
const alertText = async (page: Page) => (await page.getByTestId('face-alert').first().innerText()).replace(/\s*\n\s*/g, ' | ')
const expectAlert = async (page: Page, kind: string, text: string) => {
  await page.locator(`[data-testid="face-alert"][data-kind="${kind}"]`).first().waitFor({ timeout: 8000 })
  expect(await alertText(page)).toBe(text)
}
/** 알림 띠가 다 내려온 모습을 찍는다 */
const shotAlert = async (page: Page, name: string) => {
  await page.waitForTimeout(600)
  await shot(page, name)
}
/** 이 화면에서 난 알림 소리의 종류 (순서대로) */
const sounds = (page: Page) => page.evaluate('window.__sounds || []') as Promise<string[]>
const listenSounds = (page: Page) => page.evaluate(`(() => {
  window.__sounds = []
  window.addEventListener('pc:alert-sound', (e) => window.__sounds.push(e.detail))
})()`)

beforeAll(async () => {
  browser = await launch()
  store = await makeStore(await adminClient(), 'alert')
  // L1 · L2 · BREAK · L3(마지막)
  const structureId = await rpc<string>(store.c, 'save_structure', {
    p_id: null,
    p: {
      name: '알림 시험', description: '', is_default: false, is_template: false, auto_advance: true, allow_manual: true, after_last: 'hold',
      levels: [level(100, 200), level(200, 400, 400), { ...level(0, 0), kind: 'break', duration_sec: 300, note: '컬러업' }, level(500, 1000, 1000)],
    },
  })
  const made = await rpc(store.c, 'create_tournament', { p: { name: 'ALERT EVENT', clock_label: 'TABLE A', structure_id: structureId } })
  clockId = made.clock_id
  clockB = await rpc<string>(store.c, 'add_clock', { p_tournament_id: made.tournament_id, p_label: 'TABLE B' })

  tv = await newPage(browser, { width: 1280, height: 720 })
  op = await newPage(browser)
  await signIn(op.page, 'store', store.loginId, store.password)
  await op.page.getByTestId('store-name').waitFor()
})

afterAll(async () => {
  await browser?.close()
})

describe('알림', () => {
  test('화면을 처음 열었을 때와 시작·일시정지·재개 때는 알림이 뜨지 않는다', async () => {
    await tv.page.goto(appUrl(`/c/${clockId}`))
    await tv.page.getByTestId('clock-face').waitFor()
    await listenSounds(tv.page)
    expect((await command('start')).ok).toBe(true)
    await expect.poll(() => tv.page.getByTestId('clock-face').getAttribute('data-state')).toBe('running')
    expect((await command('pause')).ok).toBe(true)
    await expect.poll(() => tv.page.getByTestId('clock-face').getAttribute('data-state')).toBe('paused')
    expect((await command('resume')).ok).toBe(true)
    await expect.poll(() => tv.page.getByTestId('clock-face').getAttribute('data-state')).toBe('running')
    await tv.page.waitForTimeout(1200)
    expect(await tv.page.getByTestId('face-alert').count()).toBe(0)
  })

  test('소리를 켜지 않은 기기는 알림 띠만 뜨고 소리는 나지 않는다', async () => {
    expect(await tv.page.getByTestId('alert-sound').getAttribute('data-state')).toBe('off')
    expect((await command('next')).ok).toBe(true)
    await expectAlert(tv.page, 'level', 'LEVEL 2 | 200 / 400 (400)')
    expect(faceProblems(await faces(tv.page))).toEqual([])
    await shotAlert(tv.page, 'alert-level')
    expect(await sounds(tv.page)).toEqual([])
    // 잠시 뒤 스스로 사라진다
    await tv.page.getByTestId('face-alert').waitFor({ state: 'detached', timeout: 9000 })
  })

  test('알림 소리를 켜면 브레이크 시작·종료, 마지막 레벨에서 띠와 함께 소리가 난다', async () => {
    await tv.page.getByTestId('alert-sound').click()
    await expect.poll(() => tv.page.getByTestId('alert-sound').getAttribute('data-state')).toBe('on')
    // 켜는 순간 확인용 소리가 한 번 난다
    await expect.poll(() => sounds(tv.page)).toEqual(['level'])

    expect((await command('next')).ok).toBe(true)
    await expectAlert(tv.page, 'break_start', 'BREAK | 다음은 LEVEL 3 · 500 / 1,000 (1,000)')
    await expect.poll(() => sounds(tv.page)).toEqual(['level', 'break_start'])
    await shotAlert(tv.page, 'alert-break-start')

    expect((await command('next')).ok).toBe(true)
    await expectAlert(tv.page, 'break_end', '브레이크 종료 | LEVEL 3 · 500 / 1,000 (1,000) · 마지막 레벨')
    await expect.poll(() => sounds(tv.page)).toEqual(['level', 'break_start', 'break_end'])
    await shotAlert(tv.page, 'alert-break-end')

    // 운영자가 이전으로 되돌려도 그때의 변화를 알린다
    expect((await command('prev')).ok).toBe(true)
    await expect.poll(() => tv.page.getByTestId('clock-face').getAttribute('data-break')).toBe('1')
    expect((await command('prev')).ok).toBe(true)
    await expectAlert(tv.page, 'break_end', '브레이크 종료 | LEVEL 2 · 200 / 400 (400)')
    expect((await command('next')).ok).toBe(true)
    await expectAlert(tv.page, 'break_start', 'BREAK | 다음은 LEVEL 3 · 500 / 1,000 (1,000)')
  })

  test('즉석 브레이크의 시작과 종료도 알린다', async () => {
    expect((await command('prev')).ok).toBe(true)
    await expectAlert(tv.page, 'break_end', '브레이크 종료 | LEVEL 2 · 200 / 400 (400)')
    expect((await command('break_start', { duration_sec: 120 })).ok).toBe(true)
    await expectAlert(tv.page, 'break_start', 'BREAK | 다음은 LEVEL 2 · 200 / 400 (400)')
    expect((await command('break_end')).ok).toBe(true)
    await expectAlert(tv.page, 'break_end', '브레이크 종료 | LEVEL 2 · 200 / 400 (400)')
  })

  test('소리 설정은 기기에 기억되고, 다시 열면 화면을 한 번 누른 뒤부터 소리가 난다', async () => {
    await tv.page.reload()
    await tv.page.getByTestId('clock-face').waitFor()
    await listenSounds(tv.page)
    // 브라우저는 누르기 전에는 소리를 허용하지 않는다: 버튼이 그 상태를 알려 준다
    expect(await tv.page.getByTestId('alert-sound').getAttribute('data-state')).toBe('waiting')
    expect(await tv.page.getByTestId('alert-sound').innerText()).toContain('눌러서 알림 소리 켜기')
    await tv.page.mouse.click(640, 400)
    await expect.poll(() => tv.page.getByTestId('alert-sound').getAttribute('data-state')).toBe('on')
    // 새로 고친 직후에는 알림이 뜨지 않는다
    expect(await tv.page.getByTestId('face-alert').count()).toBe(0)
    // 끄면 띠만 뜬다
    await tv.page.getByTestId('alert-sound').click()
    await expect.poll(() => tv.page.getByTestId('alert-sound').getAttribute('data-state')).toBe('off')
    expect((await command('next')).ok).toBe(true)
    await expectAlert(tv.page, 'break_start', 'BREAK | 다음은 LEVEL 3 · 500 / 1,000 (1,000)')
    expect(await sounds(tv.page)).toEqual([])
  })

  test('TV 용 화면과 휴대폰에서도 알림 띠가 화면 안에 들어온다', async () => {
    await tv.page.goto(appUrl(`/c/${clockId}?tv=1`))
    await tv.page.getByTestId('clock-face').waitFor()
    const inside = async (where: string) => {
      const box = (await tv.page.getByTestId('face-alert').first().boundingBox())!
      const view = tv.page.viewportSize()!
      expect(box.x, where).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width, where).toBeLessThanOrEqual(view.width + 1)
      expect(box.y, where).toBeGreaterThanOrEqual(0)
      expect(await overflowX(tv.page), where).toBeLessThanOrEqual(0)
    }
    for (const size of [{ width: 1920, height: 1080 }, { width: 390, height: 844 }]) {
      await tv.page.setViewportSize(size)
      // 마지막 레벨 ↔ 브레이크를 오가며 띠를 띄운다
      expect((await command('next')).ok).toBe(true)
      await tv.page.locator('[data-testid="face-alert"][data-kind="break_end"]').first().waitFor({ timeout: 8000 })
      // 띠가 다 내려온 뒤에 잰다
      await tv.page.waitForTimeout(500)
      await inside(`${size.width}`)
      await shot(tv.page, `alert-${size.width}`)
      expect((await command('prev')).ok).toBe(true)
      await tv.page.locator('[data-testid="face-alert"][data-kind="break_start"]').first().waitFor({ timeout: 8000 })
    }
    await tv.page.setViewportSize({ width: 1280, height: 720 })
  })

  test('조작 화면의 미리보기에도 알림이 뜬다. 클락마다 창을 띄워 두고 그룹으로 함께 넘겨도 소리는 한 번만 난다', async () => {
    const page = op.page
    await page.goto(appUrl(`/store/clocks/${clockId}`))
    await page.getByTestId('control-preview').getByTestId('clock-face').waitFor()
    await page.getByTestId('cmd-next').waitFor()
    expect((await command('next')).ok).toBe(true)
    await page.getByTestId('control-preview').locator('[data-testid="face-alert"][data-kind="break_end"]').waitFor({ timeout: 8000 })
    expect(await overflowX(page)).toBeLessThanOrEqual(0)

    // 클락 창 두 개 (같은 브라우저): 두 클락이 같은 순간에 브레이크에 들어간다 (A: 마지막 레벨 → 브레이크, B: LEVEL 2 → 브레이크)
    expect((await command('start', {}, clockB)).ok).toBe(true)
    expect((await command('next', {}, clockB)).ok).toBe(true)
    const winA = await op.context.newPage()
    const winB = await op.context.newPage()
    for (const [w, id] of [[winA, clockId], [winB, clockB]] as const) {
      await w.setViewportSize({ width: 683, height: 384 })
      await w.goto(appUrl(`/c/${id}?tv=1`))
      await w.getByTestId('clock-face').waitFor()
      await listenSounds(w)
    }
    // 한 창에서 켜면 같은 브라우저의 다른 창도 켠 것으로 기억한다. 다른 창은 한 번 누르기만 하면 소리가 난다.
    await winA.mouse.move(300, 200)
    await winA.getByTestId('alert-sound').click()
    await expect.poll(() => sounds(winA)).toEqual(['level'])
    await winB.mouse.click(300, 200)
    await expect.poll(() => winB.getByTestId('alert-sound').getAttribute('data-state')).toBe('on')

    const [a, b] = await Promise.all([command('prev'), command('next', {}, clockB)])
    expect([a.ok, b.ok]).toEqual([true, true])
    for (const w of [winA, winB]) await w.locator('[data-testid="face-alert"][data-kind="break_start"]').waitFor({ timeout: 8000 })
    expect(faceProblems(await faces(winA))).toEqual([])
    await shotAlert(winA, 'alert-window')
    // 알림 띠는 창마다 뜨지만 소리는 PC 에서 한 번만 난다
    expect([...await sounds(winA), ...await sounds(winB)].filter((kind) => kind === 'break_start')).toEqual(['break_start'])
    await winA.close()
    await winB.close()
  })

  test('화면에 오류가 없었다', () => {
    expect(tv.errors).toEqual([])
    expect(op.errors).toEqual([])
  })
})
