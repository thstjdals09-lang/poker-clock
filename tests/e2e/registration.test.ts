// 레지(참가 등록) 마감: 게임 설정에서 마감 레벨을 정하면 클락·목록·멀티 화면에 마감 시점과 남은 시간이 나온다.
import type { Browser, BrowserContext, Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { adminClient, makeStore, rpc, type ApiStore } from '../api/helpers.ts'
import { appUrl, faceProblems, faces, launch, newPage, overflowX, seconds, shot, signIn } from './helpers.ts'

let browser: Browser
let store: ApiStore
let tv: { context: BrowserContext; page: Page; errors: string[] }
let op: { context: BrowserContext; page: Page; errors: string[] }
let clockId = ''
let tournamentId = ''

const level = (sb: number, bb: number) => ({ kind: 'level', small_blind: sb, big_blind: bb, ante: 0, duration_sec: 600, note: '', is_enabled: true, video_id: null })
const command = (cmd: string, args: Record<string, unknown> = {}) => rpc(store.c, 'clock_command', { p_clock_id: clockId, p_cmd: cmd, p_args: args })
const toast = (page: Page, text: string) => page.getByRole('status').filter({ hasText: text }).first().waitFor({ timeout: 8000 })
const reg = (page: Page) => page.getByTestId('face-reg').first()
const regCap = (page: Page) => reg(page).locator('span').innerText()
const regValue = (page: Page) => reg(page).locator('b').innerText()
const regSeconds = async (page: Page) => seconds(await regValue(page))
const regClosed = (page: Page) => reg(page).getAttribute('data-closed')
/** 운영 화면의 게임 설정에서 레지 마감을 고치고 저장한다 */
async function saveReg(levelText: string, throughBreak: boolean | null = null) {
  const page = op.page
  await page.goto(appUrl(`/store/tournaments/${tournamentId}`))
  const input = page.locator('input[name="reg_close_level"]')
  await input.waitFor()
  await input.fill(levelText)
  if (throughBreak !== null) {
    const toggle = page.getByLabel('바로 뒤 브레이크가 끝날 때까지 받기')
    if ((await toggle.isChecked()) !== throughBreak) await page.getByText('바로 뒤 브레이크가 끝날 때까지 받기', { exact: true }).click()
  }
  await page.getByTestId('tournament-save').click()
  await toast(page, '저장했습니다')
}

beforeAll(async () => {
  browser = await launch()
  store = await makeStore(await adminClient(), 'reg')
  // L1 · L2 · BREAK(5분) · L3 · L4  (레벨은 10분씩)
  const structureId = await rpc<string>(store.c, 'save_structure', {
    p_id: null,
    p: {
      name: '레지 시험', description: '', is_default: false, is_template: false, auto_advance: true, allow_manual: true, after_last: 'hold',
      levels: [level(100, 200), level(200, 400), { ...level(0, 0), kind: 'break', duration_sec: 300, note: '' }, level(300, 600), level(500, 1000)],
    },
  })
  const made = await rpc(store.c, 'create_tournament', { p: { name: 'REG EVENT', clock_label: 'TABLE A', structure_id: structureId, entries: 40, starting_chips: 30000 } })
  clockId = made.clock_id
  tournamentId = made.tournament_id

  tv = await newPage(browser, { width: 1280, height: 720 })
  op = await newPage(browser)
  await signIn(op.page, 'store', store.loginId, store.password)
  await op.page.getByTestId('store-name').waitFor()
})

afterAll(async () => {
  await browser?.close()
})

describe('레지 마감', () => {
  test('게임 설정에서 마감 레벨을 정하면 클락에 마감 시점과 남은 시간이 나온다 (잘못된 값은 받지 않는다)', async () => {
    await tv.page.goto(appUrl(`/c/${clockId}`))
    await tv.page.getByTestId('clock-face').waitFor()
    expect(await tv.page.getByTestId('face-reg').count(), '정하지 않은 게임에는 나오지 않는다').toBe(0)

    // 0 은 받지 않고, 스트럭쳐에 없는 레벨은 알려 준다
    const page = op.page
    await page.goto(appUrl(`/store/tournaments/${tournamentId}`))
    const input = page.locator('input[name="reg_close_level"]')
    await input.fill('0')
    await page.getByText('1 이상의 레벨 번호로 입력해 주세요.').waitFor()
    expect(await page.getByTestId('tournament-save').isDisabled()).toBe(true)
    await input.fill('9')
    await page.getByText('지금 스트럭쳐에는 LEVEL 9 이 없어 클락에 표시되지 않습니다.').waitFor()
    await shot(page, 'reg-edit')

    await saveReg('2')
    await reg(tv.page).waitFor({ timeout: 8000 })
    expect(await regCap(tv.page)).toBe('레지 마감 · LEVEL 2 종료')
    // 시작 전: 1레벨 + 2레벨 = 20분
    expect(await regValue(tv.page)).toBe('20:00')
    expect(await regClosed(tv.page)).toBe('0')
    // 다시 열어도 저장한 값이 그대로다
    await page.reload()
    await expect.poll(() => page.locator('input[name="reg_close_level"]').inputValue(), { timeout: 8000 }).toBe('2')
  })

  test('시작하면 남은 시간이 줄어들고, 일시정지하면 함께 멈춘다', async () => {
    expect((await command('start')).ok).toBe(true)
    await expect.poll(() => regSeconds(tv.page), { timeout: 8000 }).toBeLessThan(1200)
    const first = await regSeconds(tv.page)
    expect(first).toBeGreaterThan(1185)
    await expect.poll(() => regSeconds(tv.page), { timeout: 5000 }).toBeLessThan(first)
    await shot(tv.page, 'reg-running')

    expect((await command('pause')).ok).toBe(true)
    await expect.poll(() => tv.page.getByTestId('clock-face').getAttribute('data-state')).toBe('paused')
    const frozen = await regValue(tv.page)
    await tv.page.waitForTimeout(1600)
    expect(await regValue(tv.page)).toBe(frozen)
    expect((await command('resume')).ok).toBe(true)
  })

  test('“브레이크가 끝날 때까지 받기”를 켜면 마감 시점이 브레이크 종료로 바뀐다', async () => {
    await saveReg('2', true)
    await expect.poll(() => regCap(tv.page), { timeout: 8000 }).toBe('레지 마감 · BREAK 1 종료')
    // 1레벨 남은 시간 + 2레벨 10분 + 브레이크 5분
    const left = await regSeconds(tv.page)
    expect(left).toBeLessThan(1500)
    expect(left).toBeGreaterThan(1440)
  })

  test('마감 시점이 지나면 “마감”으로 바뀌고 알림에도 나온다. 레벨을 되돌리면 다시 열린다', async () => {
    expect((await command('next')).ok).toBe(true)   // LEVEL 2
    expect((await command('next')).ok).toBe(true)   // BREAK
    await expect.poll(() => tv.page.getByTestId('clock-face').getAttribute('data-break'), { timeout: 8000 }).toBe('1')
    // 브레이크 동안에도 남은 시간(5분 이내)이 보인다
    expect(await regClosed(tv.page)).toBe('0')
    const left = await regSeconds(tv.page)
    expect(left).toBeLessThanOrEqual(300)
    expect(left).toBeGreaterThan(285)
    expect(faceProblems(await faces(tv.page))).toEqual([])
    await shot(tv.page, 'reg-break')

    expect((await command('next')).ok).toBe(true)   // LEVEL 3: 마감
    await expect.poll(() => regClosed(tv.page), { timeout: 8000 }).toBe('1')
    expect((await reg(tv.page).innerText()).replace(/\s+/g, ' ')).toBe('레지 마감')
    const alert = tv.page.locator('[data-testid="face-alert"][data-kind="break_end"]').first()
    await alert.waitFor({ timeout: 8000 })
    expect((await alert.innerText()).replace(/\s*\n\s*/g, ' | ')).toBe('브레이크 종료 | LEVEL 3 · 300 / 600 · 레지 마감')
    await tv.page.waitForTimeout(600)
    await shot(tv.page, 'reg-closed')

    expect((await command('prev')).ok).toBe(true)   // 다시 BREAK
    await expect.poll(() => regClosed(tv.page), { timeout: 8000 }).toBe('0')

    // 브레이크 끝까지 받기를 끄면 2레벨 끝이 마감이므로, 브레이크 중인 지금은 마감이다
    await saveReg('2', false)
    await expect.poll(() => regClosed(tv.page), { timeout: 8000 }).toBe('1')
  })

  test('손님 목록과 멀티 화면의 작은 칸에도 나온다', async () => {
    const list = await newPage(browser, { width: 1280, height: 800 })
    try {
      await list.page.goto(appUrl('/'))
      const row = list.page.getByTestId('clock-row').filter({ hasText: 'REG EVENT' }).first()
      await row.waitFor({ timeout: 8000 })
      await expect.poll(() => row.innerText(), { timeout: 8000 }).toContain('레지 마감')
      expect(await row.innerText()).not.toContain('레지 마감까지')

      // 1레벨로 돌아가면 남은 시간이 나온다
      expect((await command('goto', { index: 0 })).ok).toBe(true)
      await expect.poll(() => row.innerText(), { timeout: 8000 }).toMatch(/레지 마감까지 (19:5\d|20:00)/)
      await shot(list.page, 'reg-list')

      // 멀티 화면: 클락이 둘 이상이면 작은 칸이 되고, 아랫줄 대신 한 줄로 나온다
      const second = await rpc<string>(store.c, 'add_clock', { p_tournament_id: tournamentId, p_label: 'TABLE B' })
      await list.page.goto(appUrl(`/multi?ids=${clockId},${second}`))
      const tile = (label: string) => list.page.getByTestId('multi-tile').filter({ hasText: label })
      await tile('TABLE B').waitFor({ timeout: 8000 })
      await expect.poll(() => tile('TABLE A').getByTestId('face-reg').innerText(), { timeout: 8000 }).toMatch(/^레지 마감까지 19:\d\d$/)
      expect(await tile('TABLE B').getByTestId('face-reg').innerText(), '시작 전 클락').toBe('레지 마감까지 20:00')
      expect(faceProblems(await faces(list.page))).toEqual([])
      await shot(list.page, 'reg-multi')
      expect(list.errors).toEqual([])
    } finally {
      await list.context.close()
    }
  })

  test('TV·노트북·태블릿·휴대폰 크기에서 레지 마감 칸이 겹치거나 잘리지 않는다', async () => {
    for (const size of [{ width: 1920, height: 1080 }, { width: 1366, height: 768 }, { width: 1024, height: 768 }, { width: 768, height: 1024 }, { width: 390, height: 844 }]) {
      await tv.page.setViewportSize(size)
      await tv.page.waitForTimeout(300)
      const label = `${size.width}x${size.height}`
      expect(await overflowX(tv.page), label).toBeLessThanOrEqual(1)
      expect(faceProblems(await faces(tv.page)), label).toEqual([])
      const box = (await reg(tv.page).boundingBox())!
      expect(box.x, `${label} 왼쪽`).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width, `${label} 오른쪽`).toBeLessThanOrEqual(size.width + 1)
      expect(box.y + box.height, `${label} 아래`).toBeLessThanOrEqual(size.height + 1)
      expect(await regCap(tv.page), label).toBe('레지 마감 · LEVEL 2 종료')
      await shot(tv.page, `reg-${size.width}`)
    }
    await tv.page.setViewportSize({ width: 1280, height: 720 })
  })

  test('디자인의 표시 항목에서 끌 수 있다', async () => {
    const page = op.page
    await page.goto(appUrl('/store/designs/new?template=classic'))
    const preview = page.getByTestId('design-preview')
    await preview.getByTestId('face-reg').first().waitFor({ timeout: 8000 })
    await page.getByText('레지 마감까지', { exact: true }).click()
    await expect.poll(() => preview.getByTestId('face-reg').count(), { timeout: 5000 }).toBe(0)
    await page.getByText('레지 마감까지', { exact: true }).click()
    await expect.poll(() => preview.getByTestId('face-reg').count(), { timeout: 5000 }).toBeGreaterThan(0)
  })

  test('화면에 오류가 없었다', () => {
    expect(tv.errors).toEqual([])
    expect(op.errors).toEqual([])
  })
})
