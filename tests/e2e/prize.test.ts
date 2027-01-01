// 진행 숫자와 프라이즈: 게임 설정에서 바이인·개런티·입상 비율을 넣고, 조작 화면에서 엔트리·탈락을 세면
// 클락·손님 첫 화면·게임 정보 창에 남은 인원·평균 스택·프라이즈 풀·오버레이가 따라 바뀐다.
import type { Browser, BrowserContext, Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { adminClient, makeStore, rpc, type ApiStore } from '../api/helpers.ts'
import { appUrl, closeNotice, faceProblems, faces, launch, lowContrast, newPage, overflowX, shot, signIn } from './helpers.ts'

type Win = { context: BrowserContext; page: Page; errors: string[] }
let browser: Browser
let store: ApiStore
let op: Win
let guest: Win
let tv: Win
let clockId = ''
let tournamentId = ''

const toast = (page: Page, text: string) => page.getByRole('status').filter({ hasText: text }).first().waitFor({ state: 'attached', timeout: 8000 })
const cell = (page: Page, id: string) => page.getByTestId(`face-${id}`).first()
const cellText = async (page: Page, id: string) => `${await cell(page, id).locator('span').innerText()} | ${await cell(page, id).locator('b').innerText()}`
const value = (id: string) => op.page.getByTestId(`count-${id}-value`).innerText()
const press = async (id: string, label: '+1' | '−', times = 1) => {
  for (let i = 0; i < times; i++) {
    const before = await value(id)
    await op.page.getByTestId(`count-${id}`).getByRole('button', { name: label === '+1' ? /늘리기/ : /줄이기/ }).click()
    await expect.poll(() => value(id), { timeout: 6000 }).not.toBe(before)
  }
}
const stat = (id: string) => op.page.getByTestId(`stat-${id}`).locator('dd').innerText()
const myOverlay = () => guest.page.getByTestId('overlay-card').filter({ hasText: 'PRIZE EVENT' })

beforeAll(async () => {
  browser = await launch()
  store = await makeStore(await adminClient(), 'prize')
  const made = await rpc(store.c, 'create_tournament', { p: { name: 'PRIZE EVENT', clock_label: 'TABLE A', starting_chips: 30000 } })
  clockId = made.clock_id
  tournamentId = made.tournament_id
  // 같은 게임의 두 번째 테이블: 오버레이 목록에는 게임이 한 번만 나와야 한다
  await rpc(store.c, 'add_clock', { p_tournament_id: tournamentId, p_label: 'TABLE B' })
  op = await newPage(browser)
  guest = await newPage(browser)
  tv = await newPage(browser, { width: 1280, height: 720 })
  await signIn(op.page, 'store', store.loginId, store.password)
  await op.page.getByTestId('store-name').waitFor()
})

afterAll(async () => {
  await browser?.close()
})

describe('진행 숫자와 프라이즈', () => {
  test('아무것도 넣지 않은 게임에는 프라이즈가 나오지 않는다', async () => {
    await tv.page.goto(appUrl(`/c/${clockId}?tv=1`))
    await tv.page.getByTestId('clock-face').waitFor()
    expect(await tv.page.getByTestId('face-pool').count()).toBe(0)
    expect(await tv.page.getByTestId('face-payouts').count()).toBe(0)
    expect(await cellText(tv.page, 'chips')).toBe('STARTING CHIPS | 30,000')
    await guest.page.goto(appUrl('/'))
    await guest.page.getByTestId('lobby-summary').waitFor()
    expect(await myOverlay().count()).toBe(0)
  })

  test('게임 설정: 바이인·개런티·단위·입상 비율을 넣는다 (잘못된 값은 저장되지 않는다)', async () => {
    const page = op.page
    await page.goto(appUrl(`/store/tournaments/${tournamentId}`))
    await page.locator('input[name="buy_in"]').fill('50000')
    await page.locator('input[name="guarantee"]').fill('1000000')
    await page.locator('input[name="prize_unit"]').fill('P')
    await page.locator('select[name="payout_places"]').selectOption('3')
    expect(await page.getByTestId('payout-sum').innerText()).toBe('합계 100%')
    expect(await page.getByLabel('1등 비율(%)').inputValue()).toBe('50')
    // 합이 100 을 넘으면 저장할 수 없다
    await page.getByLabel('1등 비율(%)').fill('70')
    expect(await page.getByTestId('payout-sum').innerText()).toContain('100%를 넘을 수 없습니다')
    expect(await page.getByTestId('tournament-save').isDisabled()).toBe(true)
    await page.getByLabel('1등 비율(%)').fill('50')
    await page.locator('input[name="buy_in"]').fill('-5')
    expect(await page.getByTestId('tournament-save').isDisabled()).toBe(true)
    await page.locator('input[name="buy_in"]').fill('50000')
    await shot(page, 'prize-edit')
    await page.getByTestId('tournament-save').click()
    await toast(page, '저장했습니다')
    const row = (await store.c.from('tournaments').select('buy_in, guarantee, prize_unit, payouts').eq('id', tournamentId).single()).data
    expect(row).toEqual({ buy_in: 50000, guarantee: 1000000, prize_unit: 'P', payouts: [50, 30, 20] })
  })

  test('엔트리가 없을 때는 개런티 전부가 오버레이다: 클락에는 GTD 와 입상 금액, 손님 첫 화면에는 오버레이 게임', async () => {
    await expect.poll(() => cellText(tv.page, 'pool').catch(() => ''), { timeout: 8000 }).toBe('GTD | 1M P')
    expect(await cellText(tv.page, 'payouts')).toBe('PAYOUTS | 1. 500K · 2. 300K · 3. 200K')
    await expect.poll(() => myOverlay().count(), { timeout: 8000 }).toBe(1)
    expect(await myOverlay().getByTestId('overlay-amount').innerText()).toBe('1M P')
  })

  test('조작 화면에서 엔트리·탈락을 누르는 대로 남은 인원·평균 스택·오버레이가 바뀐다', async () => {
    const page = op.page
    await page.goto(appUrl(`/store/clocks/${clockId}`))
    await page.getByTestId('count-pad').waitFor()
    expect(await value('entries')).toBe('0')
    // 탈락은 엔트리보다 많을 수 없다
    expect(await page.getByTestId('count-busts').getByRole('button', { name: /늘리기/ }).isDisabled()).toBe(true)
    await press('entries', '+1', 12)
    expect(await value('entries')).toBe('12')
    expect(await stat('pool')).toBe('1,000,000P')
    expect(await stat('overlay')).toBe('400,000P')
    expect(await stat('chips')).toBe('360,000')
    await press('busts', '+1', 4)
    await press('busts', '−')
    expect(await value('busts')).toBe('3')
    expect(await stat('avg')).toBe('40,000')
    expect(await page.getByTestId('payout-list').innerText()).toContain('500,000P')
    await shot(page, 'prize-control')

    // TV 클락: 시작 전이라 평균 스택 대신 시작 칩, 남은 인원은 바로 보인다
    await expect.poll(() => cellText(tv.page, 'players'), { timeout: 8000 }).toBe('PLAYERS | 9 / 12')
    // 손님 첫 화면의 오버레이 카드와 게임 줄
    await expect.poll(() => myOverlay().getByTestId('overlay-amount').innerText(), { timeout: 8000 }).toBe('400K P')
    expect(await myOverlay().count(), '테이블이 두 개여도 게임은 한 번만').toBe(1)
    const row = guest.page.getByTestId('clock-row').filter({ hasText: 'PRIZE EVENT' }).first()
    expect(await row.locator('[data-tag="players"]').innerText()).toBe('남은 9 / 12명')
    expect(await row.locator('[data-tag="overlay"]').innerText()).toBe('오버레이 400K P')
    expect(await row.locator('[data-tag="pool"]').innerText()).toBe('GTD 1M P')
    expect(await lowContrast(guest.page)).toEqual([])
    await shot(guest.page, 'prize-lobby')
    await guest.page.setViewportSize({ width: 390, height: 844 })
    expect(await overflowX(guest.page)).toBeLessThanOrEqual(0)
    await shot(guest.page, 'prize-lobby-390')
    await guest.page.setViewportSize({ width: 1366, height: 768 })
  })

  test('게임을 시작하면 클락에 평균 스택이 나오고, 화면 크기가 달라도 겹치거나 잘리지 않는다', async () => {
    await rpc(store.c, 'clock_command', { p_clock_id: clockId, p_cmd: 'start', p_args: {} })
    await expect.poll(() => cellText(tv.page, 'avg').catch(() => ''), { timeout: 8000 }).toBe('AVG STACK | 40,000')
    for (const [name, size] of [['1920', { width: 1920, height: 1080 }], ['1280', { width: 1280, height: 720 }], ['1024', { width: 1024, height: 768 }], ['390', { width: 390, height: 844 }]] as const) {
      await tv.page.setViewportSize(size)
      await tv.page.waitForTimeout(250)
      expect(faceProblems(await faces(tv.page)), `${name}: 클락 화면의 겹침·잘림`).toEqual([])
      await shot(tv.page, `prize-face-${name}`)
    }
    await tv.page.setViewportSize({ width: 1280, height: 720 })
  })

  test('손님 게임 화면의 "게임 정보" 창: 숫자·입상 금액·스트럭쳐', async () => {
    const page = guest.page
    await page.goto(appUrl(`/c/${clockId}`))
    await page.getByTestId('game-info-open').click()
    const info = page.getByTestId('game-info')
    await info.waitFor()
    expect(await page.getByTestId('info-left').locator('dd').innerText()).toBe('9명')
    expect(await page.getByTestId('info-avg').locator('dd').innerText()).toBe('40,000')
    expect(await page.getByTestId('info-gtd').locator('dd').innerText()).toBe('1,000,000P')
    expect(await page.getByTestId('info-overlay').locator('dd').innerText()).toBe('400,000P')
    expect((await page.getByTestId('info-payouts').innerText()).replace(/\s+/g, ' ')).toBe('1st 500,000P 50% 2nd 300,000P 30% 3rd 200,000P 20%')
    expect(await page.getByTestId('info-structure').locator('li').count()).toBeGreaterThan(3)
    expect(await page.getByTestId('info-structure').locator('[aria-current="step"]').count(), '지금 레벨 표시').toBe(1)
    await page.waitForTimeout(300)   // 창이 뜨는 효과가 끝난 뒤에 찍는다
    await shot(page, 'prize-info')
    await page.setViewportSize({ width: 390, height: 844 })
    expect(await overflowX(page)).toBeLessThanOrEqual(0)
    await shot(page, 'prize-info-390')
    await page.setViewportSize({ width: 1366, height: 768 })
    await page.keyboard.press('Escape')
    await info.waitFor({ state: 'detached' })
  })

  test('엔트리가 늘어 개런티를 넘으면 오버레이가 사라지고 프라이즈 풀과 입상 금액이 커진다', async () => {
    await press('entries', '+1', 10)   // 22 × 50,000 = 1,100,000
    expect(await stat('pool')).toBe('1,100,000P')
    expect(await op.page.getByTestId('stat-overlay').count()).toBe(0)
    await expect.poll(() => cellText(tv.page, 'pool'), { timeout: 8000 }).toBe('PRIZE POOL | 1.1M P')
    expect(await cellText(tv.page, 'payouts')).toBe('PAYOUTS | 1. 550K · 2. 330K · 3. 220K')
    await guest.page.goto(appUrl('/'))
    await guest.page.getByTestId('lobby-summary').waitFor()
    const row = guest.page.getByTestId('clock-row').filter({ hasText: 'PRIZE EVENT' }).first()
    await row.waitFor()
    expect(await row.locator('[data-tag="pool"]').innerText()).toBe('프라이즈 1.1M P')
    expect(await row.locator('[data-tag="overlay"]').count()).toBe(0)
    expect(await myOverlay().count()).toBe(0)
  })

  test('게임 설정에서 엔트리를 탈락 수보다 적게 고칠 수 없고, 디자인에서 프라이즈 표시를 끌 수 있다', async () => {
    const page = op.page
    await page.goto(appUrl(`/store/tournaments/${tournamentId}`))
    const entries = page.locator('input[name="entries"]')
    await expect.poll(() => entries.inputValue(), { timeout: 8000 }).toBe('22')
    await entries.fill('2')
    await page.getByText('이미 탈락 3명을 입력했습니다. 그보다 적게 고칠 수 없습니다.').waitFor()
    expect(await page.getByTestId('tournament-save').isDisabled()).toBe(true)
    // 서버도 막는다
    const bad = await store.c.from('tournaments').update({ entries: 2 }).eq('id', tournamentId).select('id')
    expect(bad.error?.message).toContain('tournaments_busts_le_entries')
    // 전용 디자인에서 프라이즈 표시를 끄면 클락에서 사라진다
    const off = await store.c.from('tournaments').update({ design_config: { showPrize: false } }).eq('id', tournamentId).select('id')
    expect(off.error).toBeNull()
    await expect.poll(() => tv.page.getByTestId('face-pool').count(), { timeout: 8000 }).toBe(0)
    expect(await tv.page.getByTestId('face-payouts').count()).toBe(0)
    expect(await cellText(tv.page, 'players')).toBe('PLAYERS | 19 / 22')
  })

  test('화면 오류가 없다', async () => {
    void closeNotice
    expect(op.errors).toEqual([])
    expect(guest.errors).toEqual([])
    expect(tv.errors).toEqual([])
  })
})
