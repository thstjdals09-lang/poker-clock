// 정보 배치: 클락의 옆 칸에 보여 줄 정보와 그 자리.
// 기본은 오른쪽 칸 위에서부터 인원(현재/총 엔트리) · 토탈 칩스 · 에버 칩스 · 다음 브레이크 · 레지 마감, 왼쪽 칸에 프라이즈 풀 · 오버레이 · 상금 목록.
// 디자인 편집기의 "정보 배치" 탭에서 골라 옮기면(버튼·끌어다 놓기) 미리보기와 실제 클락에 그대로 나온다.
import type { Browser, BrowserContext, Locator, Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { adminClient, makeStore, rpc, type ApiStore } from '../api/helpers.ts'
import { appUrl, faceProblems, faces, launch, newPage, overflowX, shot, signIn } from './helpers.ts'

type Win = { context: BrowserContext; page: Page; errors: string[] }
let browser: Browser
let store: ApiStore
let op: Win
let tv: Win
let clockId = ''
let tournamentId = ''

const level = (sb: number, bb: number) => ({ kind: 'level', small_blind: sb, big_blind: bb, ante: 0, duration_sec: 600, note: '', is_enabled: true, video_id: null })
const face = (page: Page) => page.getByTestId('clock-face').first()
/** 옆 칸 하나에 위에서부터 놓인 것 (화면에 보이는 위치 차례) */
const column = (root: Locator, side: 'l' | 'r') => root.locator(`.face-foot[data-side="${side}"] > *`).evaluateAll((els) => els
  .map((el) => ({ id: (el.getAttribute('data-testid') ?? '').replace('face-', ''), y: el.getBoundingClientRect().top }))
  .sort((a, b) => a.y - b.y).map((x) => x.id))
const cellText = async (page: Page, id: string) => {
  const cell = page.getByTestId(`face-${id}`).first()
  return `${await cell.locator('span').innerText()} | ${await cell.locator('b').innerText()}`
}
/** 편집 도구의 한 목록에 놓인 정보 */
const listed = (page: Page, slot: 'left' | 'right' | 'off') => page.getByTestId(`info-list-${slot}`).locator('[data-info]').evaluateAll((els) => els.map((el) => el.getAttribute('data-info')))
const setDesign = async (config: Record<string, unknown> | null) => {
  expect((await store.c.from('tournaments').update({ design_config: config }).eq('id', tournamentId).select('id')).error).toBeNull()
}
const savedDesign = async () => (await store.c.from('tournaments').select('design_config').eq('id', tournamentId).single()).data!.design_config as Record<string, unknown>
const boxOf = async (page: Page, selector: string) => (await page.locator(`[data-testid="clock-face"] ${selector}`).first().boundingBox())!

beforeAll(async () => {
  browser = await launch()
  store = await makeStore(await adminClient(), 'info')
  // L1 · L2 · BREAK · L3 · L4
  const structureId = await rpc<string>(store.c, 'save_structure', {
    p_id: null,
    p: {
      name: '정보 배치 시험', description: '', is_default: false, is_template: false, auto_advance: true, allow_manual: true, after_last: 'hold',
      levels: [level(100, 200), level(200, 400), { ...level(0, 0), kind: 'break', duration_sec: 300, note: '' }, level(300, 600), level(500, 1000)],
    },
  })
  const made = await rpc(store.c, 'create_tournament', { p: { name: 'INFO EVENT', clock_label: 'MAIN', structure_id: structureId, entries: 40, starting_chips: 30000 } })
  clockId = made.clock_id
  tournamentId = made.tournament_id
  const filled = await store.c.from('tournaments')
    .update({ buy_in: 50000, guarantee: 3000000, prize_unit: 'P', payouts: [50, 30, 20], reg_close_level: 2 }).eq('id', tournamentId).select('id')
  expect(filled.error).toBeNull()
  await rpc(store.c, 'clock_command', { p_clock_id: clockId, p_cmd: 'start', p_args: {} })
  tv = await newPage(browser, { width: 1280, height: 720 })
  op = await newPage(browser)
  await signIn(op.page, 'store', store.loginId, store.password)
  await op.page.getByTestId('store-name').waitFor()
})

afterAll(async () => {
  await browser?.close()
})

describe('클락의 정보 배치', () => {
  test('기본 자리: 오른쪽 칸에 인원 · 토탈 칩스 · 에버 칩스 · 다음 브레이크 · 레지 마감, 왼쪽 칸에 프라이즈 풀 · 오버레이 · 상금 목록', async () => {
    await tv.page.goto(appUrl(`/c/${clockId}?tv=1`))
    await tv.page.getByTestId('face-players').waitFor({ timeout: 8000 })
    expect(await column(face(tv.page), 'r')).toEqual(['players', 'total', 'avg', 'break', 'reg'])
    expect(await column(face(tv.page), 'l')).toEqual(['pool', 'overlay', 'pay'])
    // 오버레이: 개런티 3M 에 엔트리 40 × 50,000 = 2M 이 모여 3분의 1 이 모자란다 (금액이 아니라 퍼센트로만 보여 준다)
    expect(await cellText(tv.page, 'overlay')).toBe('OVERLAY | 33%')
    // 인원은 탈락을 세기 전에도 "현재 인원 / 총 엔트리"
    expect(await cellText(tv.page, 'players')).toBe('PLAYERS | 40 / 40')
    expect(await cellText(tv.page, 'total')).toBe('TOTAL CHIPS | 1,200,000')
    expect(await cellText(tv.page, 'avg')).toBe('AVG STACK | 30,000')
    expect(await tv.page.getByTestId('face-break').locator('span').innerText()).toBe('NEXT BREAK')
    expect(await tv.page.getByTestId('face-reg').locator('span').innerText()).toBe('레지 마감 · LEVEL 2 종료')
    expect(await cellText(tv.page, 'pool')).toBe('GTD | 3M P')
    expect(await face(tv.page).getAttribute('data-sides')).toBe('1')
    expect(await face(tv.page).getAttribute('data-only')).toBeNull()
    // 옆 칸은 가운데 칸의 양옆에, 같은 높이 범위에 놓인다 (아래에 쌓지 않는다)
    const main = await boxOf(tv.page, '.face-main')
    const l = await boxOf(tv.page, '.face-foot[data-side="l"]')
    const r = await boxOf(tv.page, '.face-foot[data-side="r"]')
    expect(l.x + l.width).toBeLessThanOrEqual(main.x + 1)
    expect(r.x).toBeGreaterThanOrEqual(main.x + main.width - 1)
    for (const side of [l, r]) expect(Math.abs(side.y + side.height - (main.y + main.height))).toBeLessThan(2)
    await tv.page.waitForTimeout(250)
    expect(faceProblems(await faces(tv.page))).toEqual([])
    await shot(tv.page, 'info-default-1280')

    // 탈락이 나오면 현재 인원과 에버 칩스가 따라 바뀌고, 토탈 칩스는 그대로다
    await rpc(store.c, 'tournament_count', { p_tournament_id: tournamentId, p_field: 'busts', p_delta: 10 })
    await expect.poll(() => cellText(tv.page, 'players'), { timeout: 8000 }).toBe('PLAYERS | 30 / 40')
    expect(await cellText(tv.page, 'avg')).toBe('AVG STACK | 40,000')
    expect(await cellText(tv.page, 'total')).toBe('TOTAL CHIPS | 1,200,000')
  })

  test('여러 화면 크기에서 겹치거나 잘리지 않는다', async () => {
    for (const size of [{ width: 1920, height: 1080 }, { width: 1024, height: 768 }, { width: 1600, height: 500 }]) {
      await tv.page.setViewportSize(size)
      await tv.page.waitForTimeout(250)
      expect(faceProblems(await faces(tv.page)), `${size.width}×${size.height}`).toEqual([])
      expect(await column(face(tv.page), 'r'), `${size.width}×${size.height}`).toEqual(['players', 'total', 'avg', 'break', 'reg'])
      await shot(tv.page, `info-default-${size.width}`)
    }
    // 휴대폰 세로 화면: 위아래 한 줄로 쌓이고, 인원이 가장 위, 상금 목록이 맨 아래
    await tv.page.setViewportSize({ width: 390, height: 844 })
    await tv.page.waitForTimeout(250)
    const stacked = await face(tv.page).locator('.face-foot > *').evaluateAll((els) => els
      .map((el) => ({ id: (el.getAttribute('data-testid') ?? '').replace('face-', ''), y: el.getBoundingClientRect().top }))
      .sort((a, b) => a.y - b.y).map((x) => x.id))
    expect(stacked).toEqual(['players', 'total', 'avg', 'break', 'reg', 'pool', 'overlay', 'pay'])
    expect(faceProblems(await faces(tv.page)), '세로 화면').toEqual([])
    expect(await overflowX(tv.page)).toBeLessThanOrEqual(0)
    await shot(tv.page, 'info-default-390')
    await tv.page.setViewportSize({ width: 1280, height: 720 })
  })

  test('편집기의 정보 배치 탭: 버튼으로 차례를 바꾸고, 다른 칸으로 옮기고, 숨긴다 (미리보기에 바로 보인다)', async () => {
    const page = op.page
    await page.goto(appUrl(`/store/tournaments/${tournamentId}/design`))
    const preview = page.getByTestId('design-preview')
    await preview.getByTestId('face-players').waitFor({ timeout: 8000 })
    // 처음에는 모양 탭이고, 정보 배치 도구는 탭을 눌러야 나온다
    expect(await page.getByTestId('design-tab-look').getAttribute('aria-selected')).toBe('true')
    expect(await page.getByTestId('info-placer').count()).toBe(0)
    await page.getByTestId('design-tab-info').click()
    await page.getByTestId('info-placer').waitFor()
    expect(await page.getByTestId('design-tab-info').getAttribute('aria-selected')).toBe('true')
    expect(await listed(page, 'left')).toEqual(['pool', 'overlay', 'prizes'])
    expect(await listed(page, 'right')).toEqual(['players', 'total', 'avg', 'break', 'reg'])
    expect(await listed(page, 'off')).toEqual([])
    expect(await column(preview, 'l'), '미리보기의 예시 게임에도 오버레이가 나온다').toEqual(['pool', 'overlay', 'pay'])
    expect(await page.getByTestId('info-reset').isDisabled(), '기본 배치일 때는 되돌릴 것이 없다').toBe(true)
    expect(await page.getByTestId('info-flat-note').count(), '옆 칸이 있는 배치에는 안내가 없다').toBe(0)
    await shot(page, 'info-editor')

    // 위로 · 아래로
    expect(await page.getByTestId('info-up-players').isDisabled(), '맨 위는 더 올릴 수 없다').toBe(true)
    expect(await page.getByTestId('info-down-reg').isDisabled(), '맨 아래는 더 내릴 수 없다').toBe(true)
    await page.getByTestId('info-up-total').click()
    expect(await listed(page, 'right')).toEqual(['total', 'players', 'avg', 'break', 'reg'])
    await expect.poll(() => column(preview, 'r'), { timeout: 5000 }).toEqual(['total', 'players', 'avg', 'break', 'reg'])
    await page.getByTestId('info-down-avg').click()
    expect(await listed(page, 'right')).toEqual(['total', 'players', 'break', 'avg', 'reg'])
    // 다른 칸으로 (맨 끝에 놓인다)
    await page.getByTestId('info-right-pool').click()
    expect(await listed(page, 'left')).toEqual(['overlay', 'prizes'])
    expect(await listed(page, 'right')).toEqual(['total', 'players', 'break', 'avg', 'reg', 'pool'])
    await expect.poll(() => column(preview, 'l'), { timeout: 5000 }).toEqual(['overlay', 'pay'])
    // 숨기기 → 미리보기에서 사라진다 → 숨김에서 왼쪽 칸으로 다시 꺼낸다
    await page.getByTestId('info-hide-avg').click()
    expect(await listed(page, 'off')).toEqual(['avg'])
    await expect.poll(() => preview.getByTestId('face-avg').count(), { timeout: 5000 }).toBe(0)
    await page.getByTestId('info-list-off').getByTestId('info-left-avg').click()
    expect(await listed(page, 'left')).toEqual(['overlay', 'prizes', 'avg'])
    expect(await listed(page, 'off')).toEqual([])
    await expect.poll(() => column(preview, 'l'), { timeout: 5000 }).toEqual(['overlay', 'pay', 'avg'])
    expect(await page.getByTestId('info-reset').isDisabled()).toBe(false)
    // 키보드로 옮겨도 초점을 잃지 않는다: 같은 버튼이 눌릴 수 있으면 그 버튼, 아니면 옮긴 항목
    await page.getByTestId('info-down-total').focus()
    await page.keyboard.press('Enter')
    expect(await listed(page, 'right')).toEqual(['players', 'total', 'break', 'reg', 'pool'])
    expect(await page.evaluate('document.activeElement.getAttribute("data-testid")')).toBe('info-down-total')
    expect(await page.getByTestId('info-said').innerText()).toBe('토탈 칩스: 오른쪽 칸 2번째')
    await page.getByTestId('info-up-total').focus()
    await page.keyboard.press('Enter')
    expect(await listed(page, 'right')).toEqual(['total', 'players', 'break', 'reg', 'pool'])
    expect(await page.evaluate('document.activeElement.getAttribute("data-testid")'), '맨 위에 닿아 버튼이 꺼지면 항목으로').toBe('info-item-total')
    // 탭은 좌우 화살표로 옮긴다
    await page.getByTestId('design-tab-info').focus()
    await page.keyboard.press('ArrowLeft')
    expect(await page.getByTestId('design-tab-look').getAttribute('aria-selected')).toBe('true')
    expect(await page.evaluate('document.activeElement.getAttribute("data-testid")')).toBe('design-tab-look')
    await page.keyboard.press('ArrowRight')
    expect(await page.getByTestId('design-tab-info').getAttribute('aria-selected')).toBe('true')
    expect(await listed(page, 'right'), '탭을 오가도 옮긴 자리는 그대로').toEqual(['total', 'players', 'break', 'reg', 'pool'])
    expect(faceProblems(await faces(page)), '미리보기').toEqual([])
  })

  test('끌어다 놓아 원하는 자리에 놓고, 저장하면 실제 클락에 그대로 나온다', async () => {
    const page = op.page
    const preview = page.getByTestId('design-preview')
    // 끄는 동안 화면이 스크롤되면 잡은 항목이 바뀌므로, 도구 전체가 한 화면에 들어오게 창을 키운다
    await page.setViewportSize({ width: 1366, height: 1500 })
    await page.getByTestId('info-list-off').scrollIntoViewIfNeeded()
    // 레지 마감을 왼쪽 칸의 상금 목록 바로 앞으로 끌어다 놓는다
    await page.getByTestId('info-item-reg').dragTo(page.getByTestId('info-item-prizes'), { targetPosition: { x: 40, y: 4 } })
    expect(await listed(page, 'left')).toEqual(['overlay', 'reg', 'prizes', 'avg'])
    expect(await listed(page, 'right')).toEqual(['total', 'players', 'break', 'pool'])
    // 같은 칸 안에서 위로: 프라이즈 풀을 인원 앞으로
    await page.getByTestId('info-item-pool').dragTo(page.getByTestId('info-item-players'), { targetPosition: { x: 40, y: 4 } })
    expect(await listed(page, 'right')).toEqual(['total', 'pool', 'players', 'break'])
    // 같은 칸 안에서 아래로: 토탈 칩스를 인원의 아래쪽 절반에 놓으면 인원 뒤로
    const playersBox = (await page.getByTestId('info-item-players').boundingBox())!
    await page.getByTestId('info-item-total').dragTo(page.getByTestId('info-item-players'), { targetPosition: { x: 40, y: playersBox.height - 4 } })
    expect(await listed(page, 'right')).toEqual(['pool', 'players', 'total', 'break'])
    // 목록의 빈 자리(맨 아래)에 놓으면 맨 끝으로, 그리고 다시 맨 위로 되돌린다
    const listBox = (await page.getByTestId('info-list-right').boundingBox())!
    await page.getByTestId('info-item-pool').dragTo(page.getByTestId('info-list-right'), { targetPosition: { x: 40, y: listBox.height - 3 } })
    expect(await listed(page, 'right')).toEqual(['players', 'total', 'break', 'pool'])
    await page.getByTestId('info-item-total').dragTo(page.getByTestId('info-item-players'), { targetPosition: { x: 40, y: 4 } })
    await page.getByTestId('info-item-pool').dragTo(page.getByTestId('info-item-players'), { targetPosition: { x: 40, y: 4 } })
    expect(await listed(page, 'right')).toEqual(['total', 'pool', 'players', 'break'])
    // 숨김 칸에 끌어다 놓으면 숨겨진다
    await page.getByTestId('info-item-break').dragTo(page.getByTestId('info-list-off'))
    expect(await listed(page, 'off')).toEqual(['break'])
    expect(await listed(page, 'right')).toEqual(['total', 'pool', 'players'])
    await expect.poll(() => column(preview, 'l'), { timeout: 5000 }).toEqual(['overlay', 'reg', 'pay', 'avg'])
    await expect.poll(() => column(preview, 'r'), { timeout: 5000 }).toEqual(['total', 'pool', 'players'])
    await shot(page, 'info-editor-moved')
    await page.setViewportSize({ width: 1366, height: 768 })

    await page.getByTestId('design-save').click()
    await expect.poll(async () => (await savedDesign())?.infoLeft, { timeout: 8000 }).toEqual(['overlay', 'reg', 'prizes', 'avg'])
    const saved = await savedDesign()
    expect(saved.infoRight).toEqual(['total', 'pool', 'players'])
    expect(Object.keys(saved).filter((k) => /^show(NextBreak|Reg|Info|Prize)$/.test(k)), '예전 스위치는 저장하지 않는다').toEqual([])
    // 실제 클락 (다른 창)
    await expect.poll(() => column(face(tv.page), 'l'), { timeout: 8000 }).toEqual(['overlay', 'reg', 'pay', 'avg'])
    expect(await column(face(tv.page), 'r')).toEqual(['total', 'pool', 'players'])
    expect(await tv.page.getByTestId('face-break').count(), '숨긴 정보는 나오지 않는다').toBe(0)
    await tv.page.waitForTimeout(250)
    expect(faceProblems(await faces(tv.page))).toEqual([])
    await shot(tv.page, 'info-moved-1280')

    // 다시 열면 저장한 자리 그대로이고, "기본 배치로"를 누르면 처음 자리로 돌아간다
    await page.reload()
    await page.getByTestId('design-tab-info').click()
    await expect.poll(() => listed(page, 'left'), { timeout: 8000 }).toEqual(['overlay', 'reg', 'prizes', 'avg'])
    expect(await listed(page, 'off')).toEqual(['break'])
    await page.getByTestId('info-reset').click()
    expect(await listed(page, 'left')).toEqual(['pool', 'overlay', 'prizes'])
    expect(await listed(page, 'right')).toEqual(['players', 'total', 'avg', 'break', 'reg'])
    expect(await listed(page, 'off')).toEqual([])
  })

  test('옆 칸이 없는 배치를 고르면 한 줄로 놓인다는 안내가 나온다', async () => {
    const page = op.page
    await page.getByTestId('design-tab-look').click()
    await page.getByTestId('layout-split').click()
    await page.getByTestId('design-tab-info').click()
    expect(await page.getByTestId('info-flat-note').innerText()).toContain('좌우 배치')
    const preview = page.getByTestId('design-preview')
    // 한 줄: 다음 레벨 다음에 오른쪽 칸 정보 → 왼쪽 칸 정보(상금 목록을 둔 칸이 뒤), 상금 목록은 맨 아래
    await expect.poll(() => preview.locator('.face-foot > .face-cell').evaluateAll((els) => els.map((el) => el.getAttribute('data-testid'))), { timeout: 5000 })
      .toEqual(['face-next', 'face-players', 'face-total', 'face-avg', 'face-break', 'face-reg', 'face-pool', 'face-overlay'])
    expect(await preview.locator('.face-in > .face-pay').count()).toBe(1)
    expect(faceProblems(await faces(page)), '좌우 배치 미리보기').toEqual([])
    // 좁은 화면에서도 도구가 화면 밖으로 나가지 않는다
    await page.setViewportSize({ width: 390, height: 844 })
    await page.waitForTimeout(200)
    expect(await overflowX(page)).toBeLessThanOrEqual(0)
    await page.getByTestId('info-placer').scrollIntoViewIfNeeded()
    await shot(page, 'info-editor-390')
    await page.setViewportSize({ width: 1366, height: 768 })
  })

  test('한쪽 칸을 비워 두면 그 칸 없이 가운데가 넓어지고, 한 칸에 전부 놓아도 넘치지 않는다', async () => {
    await setDesign({ infoLeft: [], infoRight: ['players', 'total', 'avg', 'break', 'reg', 'pool', 'overlay', 'prizes'] })
    await expect.poll(() => face(tv.page).getAttribute('data-only'), { timeout: 8000 }).toBe('r')
    expect(await column(face(tv.page), 'r')).toEqual(['players', 'total', 'avg', 'break', 'reg', 'pool', 'overlay', 'pay'])
    expect(await face(tv.page).locator('.face-foot').count()).toBe(1)
    const main = await boxOf(tv.page, '.face-main')
    const r = await boxOf(tv.page, '.face-foot[data-side="r"]')
    expect(main.x, '가운데 칸이 왼쪽 끝부터 쓴다').toBeLessThan(60)
    expect(r.x).toBeGreaterThanOrEqual(main.x + main.width - 1)
    // 놓인 것이 많은 칸은 그 칸의 글자만 줄인다 (화면 전체를 줄이지 않는다)
    const scale = Number(/--col-k:\s*([\d.]+)/.exec((await face(tv.page).locator('.face-foot').getAttribute('style')) ?? '')?.[1])
    expect(scale).toBeGreaterThan(0.45)
    expect(scale).toBeLessThan(1)
    for (const size of [{ width: 1280, height: 720 }, { width: 1024, height: 768 }, { width: 1920, height: 1080 }]) {
      await tv.page.setViewportSize(size)
      await tv.page.waitForTimeout(250)
      const reports = await faces(tv.page)
      expect(faceProblems(reports), `${size.width}×${size.height}`).toEqual([])
      const k = Number(/--k:\s*([\d.]+)/.exec((await face(tv.page).locator('.face-in').getAttribute('style')) ?? '')?.[1] ?? '1')
      expect(k, `${size.width}×${size.height}: 화면 전체는 줄이지 않는다`).toBeGreaterThan(0.95)
    }
    await tv.page.setViewportSize({ width: 1280, height: 720 })
    await tv.page.waitForTimeout(250)
    await shot(tv.page, 'info-right-only-1280')

    // 왼쪽 칸만
    await setDesign({ infoLeft: ['prizes', 'players', 'pool'], infoRight: [] })
    await expect.poll(() => face(tv.page).getAttribute('data-only'), { timeout: 8000 }).toBe('l')
    expect(await column(face(tv.page), 'l')).toEqual(['pay', 'players', 'pool'])
    const main2 = await boxOf(tv.page, '.face-main')
    const l = await boxOf(tv.page, '.face-foot[data-side="l"]')
    expect(l.x + l.width).toBeLessThanOrEqual(main2.x + 1)
    expect(main2.x + main2.width, '가운데 칸이 오른쪽 끝까지 쓴다').toBeGreaterThan(1220)
    await tv.page.waitForTimeout(250)
    expect(faceProblems(await faces(tv.page)), '왼쪽 칸만').toEqual([])
    await shot(tv.page, 'info-left-only-1280')

    // 전부 숨기면 옆 칸 없이 가운데만 남는다
    await setDesign({ infoLeft: [], infoRight: [] })
    await expect.poll(() => face(tv.page).getAttribute('data-sides'), { timeout: 8000 }).toBe('0')
    expect(await face(tv.page).locator('.face-foot, .face-pay').count()).toBe(0)
    await tv.page.waitForTimeout(250)
    expect(faceProblems(await faces(tv.page)), '전부 숨김').toEqual([])
  })

  test('이 게임에 보여 줄 것이 없어 빈 칸은 다른 칸의 정보로 채운다', async () => {
    // 왼쪽 칸에는 레지 마감만 두었는데 이 게임에 레지 마감이 없는 경우: 오른쪽 칸 정보의 앞쪽 절반이 왼쪽으로
    expect((await store.c.from('tournaments').update({ reg_close_level: null }).eq('id', tournamentId).select('id')).error).toBeNull()
    await setDesign({ infoLeft: ['reg'], infoRight: ['players', 'total', 'avg', 'break'] })
    await expect.poll(() => column(face(tv.page), 'l'), { timeout: 8000 }).toEqual(['players', 'total'])
    expect(await column(face(tv.page), 'r')).toEqual(['avg', 'break'])
    expect(await face(tv.page).getAttribute('data-only')).toBeNull()
    // 상금 목록과 같은 칸에 있던 정보는 빈 칸으로 옮겨, 상금 목록과 마주 보게 한다
    await setDesign({ infoLeft: ['reg'], infoRight: ['pool', 'prizes', 'players'] })
    await expect.poll(() => column(face(tv.page), 'r'), { timeout: 8000 }).toEqual(['pay'])
    expect(await column(face(tv.page), 'l')).toEqual(['pool', 'players'])
    await tv.page.waitForTimeout(250)
    expect(faceProblems(await faces(tv.page))).toEqual([])
    // 놓을 것이 하나뿐이면 옆 칸을 만들지 않고 아래 한 칸으로 둔다
    await setDesign({ infoLeft: ['reg'], infoRight: ['players'] })
    await expect.poll(() => face(tv.page).getAttribute('data-sides'), { timeout: 8000 }).toBe('0')
    expect(await face(tv.page).locator('.face-foot > .face-cell').count()).toBe(1)
    expect((await store.c.from('tournaments').update({ reg_close_level: 2 }).eq('id', tournamentId).select('id')).error).toBeNull()
  })

  test('옆 칸이 없는 배치(좌우 · 정보 옆줄 · 아래 띠)에서도 고른 정보가 차례대로 나온다', async () => {
    for (const layout of ['split', 'sidebar', 'lower', 'mirror']) {
      await setDesign({ layout, infoLeft: ['pool', 'prizes'], infoRight: ['players', 'total', 'avg', 'break', 'reg'] })
      await expect.poll(() => face(tv.page).getAttribute('data-layout'), { timeout: 8000 }).toBe(layout)
      await tv.page.waitForTimeout(300)
      expect(await face(tv.page).locator('.face-foot > .face-cell').evaluateAll((els) => els.map((el) => (el.getAttribute('data-testid') ?? '').replace('face-', ''))), layout)
        .toEqual(['next', 'players', 'total', 'avg', 'break', 'reg', 'pool'])
      expect(await face(tv.page).locator('.face-in > .face-pay').count(), layout).toBe(1)
      expect(await face(tv.page).getAttribute('data-sides'), layout).toBe('0')
      for (const size of [{ width: 1280, height: 720 }, { width: 1024, height: 768 }]) {
        await tv.page.setViewportSize(size)
        await tv.page.waitForTimeout(250)
        expect(faceProblems(await faces(tv.page)), `${layout} ${size.width}`).toEqual([])
      }
      await tv.page.setViewportSize({ width: 1280, height: 720 })
      await tv.page.waitForTimeout(250)
      await shot(tv.page, `info-${layout}-1280`)
    }
    // 상금 목록을 오른쪽 칸에 둔 디자인은 왼쪽 칸 정보가 먼저 나온다
    // 기본 자리(오버레이 포함)로 여덟 칸이 한 줄에 놓여도 잘리지 않는다: 한 줄의 글자를 고르게 줄인다
    await setDesign({ layout: 'split' })
    await expect.poll(() => tv.page.getByTestId('face-overlay').count(), { timeout: 8000 }).toBe(1)
    await tv.page.waitForTimeout(300)
    expect(await face(tv.page).locator('.face-foot > .face-cell').count()).toBe(8)
    expect(faceProblems(await faces(tv.page)), '좌우 배치, 여덟 칸').toEqual([])
    const sizes = await tv.page.evaluate(`[...document.querySelectorAll('[data-testid="clock-face"] .face-foot > .face-cell b')].map((el) => parseFloat(getComputedStyle(el).fontSize))`) as number[]
    expect(Math.max(...sizes) / Math.min(...sizes), '칸마다 글자 크기가 크게 다르지 않다').toBeLessThan(1.35)
    await shot(tv.page, 'info-split-8-1280')
    // 숫자가 길고(엔트리 1,234명) 부가 정보 글자를 1.5배로 키운 경우에도 잘리지 않는다
    expect((await store.c.from('tournaments').update({ entries: 1234 }).eq('id', tournamentId).select('id')).error).toBeNull()
    for (const layout of ['split', 'lower', 'sidebar']) {
      await setDesign({ layout, infoScale: 1.5 })
      await expect.poll(() => face(tv.page).getAttribute('data-layout'), { timeout: 8000 }).toBe(layout)
      await expect.poll(() => cellText(tv.page, 'total'), { timeout: 8000 }).toBe('TOTAL CHIPS | 37,020,000')
      for (const size of [{ width: 1280, height: 720 }, { width: 1024, height: 768 }]) {
        await tv.page.setViewportSize(size)
        await tv.page.waitForTimeout(250)
        expect(faceProblems(await faces(tv.page)), `${layout} 1.5배 ${size.width}`).toEqual([])
      }
      await tv.page.setViewportSize({ width: 1280, height: 720 })
    }
    await tv.page.waitForTimeout(250)
    await shot(tv.page, 'info-sidebar-big-1280')
    // 양옆 칸 배치도 같은 조건에서
    await setDesign({ infoScale: 1.5 })
    await expect.poll(() => face(tv.page).getAttribute('data-sides'), { timeout: 8000 }).toBe('1')
    await tv.page.waitForTimeout(300)
    expect(faceProblems(await faces(tv.page)), '가운데 배치 1.5배').toEqual([])
    await shot(tv.page, 'info-center-big-1280')
    expect((await store.c.from('tournaments').update({ entries: 40 }).eq('id', tournamentId).select('id')).error).toBeNull()
    await setDesign({ layout: 'split', infoLeft: ['players', 'avg'], infoRight: ['pool', 'prizes'] })
    await expect.poll(() => face(tv.page).locator('.face-foot > .face-cell').evaluateAll((els) => els.map((el) => (el.getAttribute('data-testid') ?? '').replace('face-', ''))), { timeout: 8000 })
      .toEqual(['next', 'players', 'avg', 'pool'])
  })

  test('예전 표시 항목 스위치로 저장된 디자인도 그대로 읽힌다', async () => {
    await setDesign({ showInfo: false, showNextBreak: false })
    await expect.poll(() => column(face(tv.page), 'r'), { timeout: 8000 }).toEqual(['reg'])
    expect(await column(face(tv.page), 'l')).toEqual(['pool', 'overlay', 'pay'])
    expect(await tv.page.getByTestId('face-players').count()).toBe(0)
    expect(await tv.page.getByTestId('face-total').count()).toBe(0)
    // 편집기에서 열면 꺼 두었던 정보가 숨김 칸에 있다
    // (주소가 같으면 새로 읽지 않으므로 다시 읽는다)
    await op.page.goto(appUrl(`/store/tournaments/${tournamentId}/design`))
    await op.page.reload()
    await op.page.getByTestId('design-tab-info').click()
    await expect.poll(() => listed(op.page, 'off'), { timeout: 8000 }).toEqual(['players', 'total', 'avg', 'break'])
    expect(await listed(op.page, 'right')).toEqual(['reg'])
    await setDesign(null)
  })

  test('다른 매장은 이 게임의 디자인을 고칠 수 없다', async () => {
    const rival = await makeStore(await adminClient(), 'info-rival')
    const tried = await rival.c.from('tournaments').update({ design_config: { infoLeft: [], infoRight: [] } }).eq('id', tournamentId).select('id')
    expect(tried.data ?? []).toEqual([])
    expect(await savedDesign()).toBeNull()
  })

  test('화면 오류가 없다', () => {
    expect(op.errors).toEqual([])
    expect(tv.errors).toEqual([])
  })
})
