// 화면 크기별 점검: 4K TV · 풀HD · 노트북 · 태블릿(가로·세로) · 휴대폰에서
// 가로로 넘치지 않는지, 클락 화면의 글자가 서로 겹치거나 잘리지 않는지, 멀리서도 읽힐 만큼 큰지 본다.
import type { Browser, BrowserContext, Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { adminClient, makeStore, rpc, type ApiStore } from '../api/helpers.ts'
import { appUrl, faceProblems, faces, launch, newPage, overflowX, shot, signIn } from './helpers.ts'

const VIEWPORTS = [
  { name: '4k', width: 3840, height: 2160 },
  { name: 'fhd', width: 1920, height: 1080 },
  { name: 'laptop', width: 1366, height: 768 },
  { name: 'tablet-wide', width: 1024, height: 768 },
  { name: 'tablet-tall', width: 768, height: 1024 },
  { name: 'phone', width: 390, height: 844 },
] as const

let browser: Browser
let store: ApiStore
let guest: { context: BrowserContext; page: Page; errors: string[] }
let op: { context: BrowserContext; page: Page; errors: string[] }
let admin: { context: BrowserContext; page: Page; errors: string[] }
const clocks: string[] = []
let structureId = ''
let tournamentId = ''

beforeAll(async () => {
  browser = await launch()
  store = await makeStore(await adminClient(), 'resp')
  const c = store.c
  structureId = await rpc<string>(c, 'save_structure', {
    p_id: null,
    p: {
      name: '반응형 시험', description: '', is_default: false, is_template: false, auto_advance: true, allow_manual: true, after_last: 'hold',
      levels: [
        { kind: 'level', small_blind: 100, big_blind: 200, ante: 200, duration_sec: 1200, note: '', is_enabled: true, video_id: null },
        { kind: 'level', small_blind: 150000, big_blind: 300000, ante: 300000, duration_sec: 1200, note: '큰 숫자도 잘리지 않아야 한다', is_enabled: true, video_id: null },
        { kind: 'break', small_blind: 0, big_blind: 0, ante: 0, duration_sec: 600, note: '컬러업 · 10분 휴식', is_enabled: true, video_id: null },
        { kind: 'level', small_blind: 2000000, big_blind: 4000000, ante: 4000000, duration_sec: 7200, note: '', is_enabled: true, video_id: null },
      ],
    },
  })
  // 긴 게임 이름, 참가 인원·시작 칩(아랫줄이 4칸이 된다)
  const main = await rpc(c, 'create_tournament', {
    p: { name: 'SUNDAY MILLION DEEPSTACK CHAMPIONSHIP', structure_id: structureId, entries: 128, starting_chips: 50000, clock_label: 'TABLE A' },
  })
  tournamentId = main.tournament_id
  clocks.push(main.clock_id)
  for (const label of ['TABLE B', 'TABLE C', 'FINAL TABLE']) clocks.push(await rpc<string>(c, 'add_clock', { p_tournament_id: main.tournament_id, p_label: label }))
  const cmd = (id: string, p_cmd: string, p_args: Record<string, unknown> = {}) => rpc(c, 'clock_command', { p_clock_id: id, p_cmd, p_args })
  await cmd(clocks[0], 'start')                      // LEVEL 1 진행 중
  await cmd(clocks[1], 'start')
  await cmd(clocks[1], 'goto', { index: 1 })         // 큰 숫자 레벨
  await cmd(clocks[2], 'start')
  await cmd(clocks[2], 'goto', { index: 2 })         // 브레이크
  await cmd(clocks[3], 'start')
  await cmd(clocks[3], 'goto', { index: 3 })         // 1시간이 넘는 레벨 (시:분:초)
  await cmd(clocks[3], 'pause')

  guest = await newPage(browser)
  op = await newPage(browser)
  admin = await newPage(browser)
  await signIn(op.page, 'store', store.loginId, store.password)
  await op.page.getByTestId('store-name').waitFor()
  await signIn(admin.page, 'admin', 'admin', 'admin-pass-1234')
  await admin.page.getByRole('button', { name: '새 매장 발급' }).first().waitFor()
})

afterAll(async () => {
  await browser?.close()
})

describe.each(VIEWPORTS)('화면 크기 $name ($width x $height)', (vp) => {
  const size = { width: vp.width, height: vp.height }
  const landscape = vp.width > vp.height

  test('손님용 클락 화면: 상태별(진행·큰 숫자·브레이크·일시정지)로 겹치거나 잘리지 않고, 타이머가 크다', async () => {
    await guest.page.setViewportSize(size)
    for (const [i, id] of clocks.entries()) {
      for (const tv of [false, true]) {
        await guest.page.goto(appUrl(`/c/${id}${tv ? '?tv=1' : ''}`))
        await guest.page.getByTestId('face-timer').waitFor()
        await guest.page.evaluate('document.fonts.ready')
        await guest.page.waitForTimeout(700)   // 레벨 바뀜 효과가 끝난 뒤에 잰다
        const report = await faces(guest.page)
        expect(faceProblems(report), `클락 ${i + 1}${tv ? ' (TV)' : ''}`).toEqual([])
        expect(await overflowX(guest.page)).toBeLessThanOrEqual(1)
        // 멀리서도 읽히게: 타이머 글자 높이가 화면 높이의 일정 비율 이상
        const ratio = report[0].timer!.h / vp.height
        expect(ratio, `타이머 높이 비율 (클락 ${i + 1})`).toBeGreaterThanOrEqual(landscape ? 0.2 : 0.09)
        if (tv) await shot(guest.page, `resp-${vp.name}-clock${i + 1}-tv`)
      }
    }
  })

  test('손님용 멀티뷰: 4개 클락이 한 화면에 들어가고 각 칸이 겹치지 않는다', async () => {
    await guest.page.setViewportSize(size)
    await guest.page.goto(appUrl(`/multi?ids=${clocks.join(',')}`))
    await expect.poll(() => guest.page.getByTestId('multi-tile').count(), { timeout: 8000 }).toBe(4)
    await guest.page.evaluate('document.fonts.ready')
    await guest.page.waitForTimeout(700)
    const report = await faces(guest.page)
    expect(report.length).toBe(4)
    expect(faceProblems(report)).toEqual([])
    expect(await overflowX(guest.page)).toBeLessThanOrEqual(1)
    await shot(guest.page, `resp-${vp.name}-multi`)
  })

  test('손님 목록 화면과 매장 화면이 가로로 넘치지 않는다', async () => {
    await guest.page.setViewportSize(size)
    for (const [name, path] of [['lobby', '/'], ['store', `/s/${store.slug}`]] as const) {
      await guest.page.goto(appUrl(path))
      await guest.page.getByTestId('clock-row').first().waitFor()
      expect(await overflowX(guest.page), name).toBeLessThanOrEqual(1)
      await shot(guest.page, `resp-${vp.name}-${name}`)
    }
  })

  test('매장 운영 화면(대시보드·클락 조작·토너먼트·스트럭쳐·설정)이 가로로 넘치지 않는다', async () => {
    await op.page.setViewportSize(size)
    const pages: [string, string, string][] = [
      ['dashboard', '/store', '[data-testid="clock-row"]'],
      ['clocks', '/store/clocks', '[data-testid="store-clock"]'],
      ['control', `/store/clocks/${clocks[0]}`, '[data-testid="cmd-pause"]'],
      ['tournaments', '/store/tournaments', '[data-testid="tournament-row"]'],
      ['tournament', `/store/tournaments/${tournamentId}`, '[data-testid="tournament-clock"]'],
      ['structures', '/store/structures', '[data-testid="structure-card"]'],
      ['structure', `/store/structures/${structureId}`, '[data-testid="row-level"]'],
      ['settings', '/store/settings', '[data-testid="storage-usage"]'],
    ]
    for (const [name, path, ready] of pages) {
      await op.page.goto(appUrl(path))
      await op.page.locator(ready).first().waitFor()
      expect(await overflowX(op.page), name).toBeLessThanOrEqual(1)
      await shot(op.page, `resp-${vp.name}-op-${name}`)
      if (name === 'control') {
        // 조작 화면의 미리보기도 겹치지 않고, 주요 버튼이 화면 밖으로 나가지 않는다
        expect(faceProblems(await faces(op.page)), 'control preview').toEqual([])
        const box = await op.page.getByTestId('cmd-pause').boundingBox()
        expect(box!.x).toBeGreaterThanOrEqual(0)
        expect(box!.x + box!.width).toBeLessThanOrEqual(vp.width + 1)
      }
    }
  })

  test('관리자 화면(매장 목록·진행 현황·설정)이 가로로 넘치지 않는다', async () => {
    await admin.page.setViewportSize(size)
    for (const [name, path] of [['stores', '/admin'], ['live', '/admin/live'], ['settings', '/admin/settings']] as const) {
      await admin.page.goto(appUrl(path))
      await admin.page.getByRole('heading', { level: 1 }).first().waitFor()
      await admin.page.waitForTimeout(400)
      expect(await overflowX(admin.page), name).toBeLessThanOrEqual(1)
      await shot(admin.page, `resp-${vp.name}-admin-${name}`)
    }
  })
})

test('화면 오류가 없었다', () => {
  expect(guest.errors).toEqual([])
  expect(op.errors).toEqual([])
  expect(admin.errors).toEqual([])
})
