// 진행 숫자와 프라이즈: 게임 설정에서 바이인·개런티·입상 비율을 넣고, 조작 화면에서 엔트리·탈락을 세면
// 클락·손님 첫 화면·게임 정보 창에 남은 인원·평균 스택·프라이즈 풀·오버레이가 따라 바뀐다.
// 등수별 상금은 직접 적을 수도 있고, 클락의 상금 줄에는 아직 정해지지 않은 등수만 남는다 (7등이 나오면 1~6등).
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
/** 클락의 상금 줄: "1st 500K · 2nd 300K" */
const payText = async (page: Page) => (await page.getByTestId('face-award').evaluateAll(
  (cells) => cells.map((c) => `${c.querySelector('span')!.textContent} ${c.querySelector('b')!.textContent}`),
)).join(' · ')
/** 클락 화면 안의 한 덩어리의 자리 (없으면 null) */
const boxOf = (page: Page, selector: string) => page.locator(`[data-testid="clock-face"] ${selector}`).first().boundingBox()
/**
 * 기본 배치(사용자 스케치): 아래에 정보를 쌓지 않는다.
 * 가운데에 시간·블라인드·다음 레벨, 그 왼쪽 칸과 오른쪽 칸에 상금과 부가 정보가 가운데와 같은 높이 범위에 놓인다.
 */
async function expectSides(page: Page, left: string, right: string) {
  const main = (await boxOf(page, '.face-main'))!
  const l = (await boxOf(page, left))!
  const r = (await boxOf(page, right))!
  expect(l.x + l.width, `${left} 은 가운데 칸의 왼쪽`).toBeLessThanOrEqual(main.x + 1)
  expect(r.x, `${right} 은 가운데 칸의 오른쪽`).toBeGreaterThanOrEqual(main.x + main.width - 1)
  for (const side of [l, r]) {
    expect(side.y, '옆 칸은 가운데 칸 아래로 내려가지 않는다').toBeLessThan(main.y + main.height / 2)
    expect(Math.abs(side.y + side.height - (main.y + main.height)), '옆 칸과 가운데 칸의 아래 끝이 같다').toBeLessThan(2)
  }
}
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
    expect(await tv.page.getByTestId('face-pay').count()).toBe(0)
    expect(await cellText(tv.page, 'chips')).toBe('STARTING CHIPS | 30,000')
    // 상금이 없으면 부가 정보를 양옆 칸에 나눠 놓고, 다음 레벨은 가운데 블라인드 아래에 둔다
    expect(await tv.page.getByTestId('clock-face').getAttribute('data-sides')).toBe('1')
    expect(await tv.page.getByTestId('face-next').innerText()).toBe('NEXT200 / 300')
    expect(await tv.page.locator('.face-foot').count()).toBe(2)
    await expectSides(tv.page, '.face-foot-l', '.face-foot:not(.face-foot-l)')
    expect(faceProblems(await faces(tv.page))).toEqual([])
    await shot(tv.page, 'prize-face-plain')
    // 휴대폰 세로 화면에서는 위아래로 쌓이고, 부가 정보는 정해 둔 차례(에버 칩스 → 다음 브레이크)로 나온다
    await tv.page.setViewportSize({ width: 390, height: 844 })
    await tv.page.waitForTimeout(250)
    const stacked = await tv.page.locator('.face-foot .face-cell').evaluateAll((cells) => cells
      .map((c) => ({ cap: c.querySelector('span')!.textContent, y: c.getBoundingClientRect().top }))
      .sort((a, b) => a.y - b.y).map((c) => c.cap))
    expect(stacked).toEqual(['STARTING CHIPS', 'NEXT BREAK'])
    const mainBox = (await boxOf(tv.page, '.face-main'))!
    expect((await boxOf(tv.page, '.face-foot-l'))!.y, '세로 화면에서는 가운데 칸 아래에').toBeGreaterThanOrEqual(mainBox.y + mainBox.height - 1)
    expect(faceProblems(await faces(tv.page))).toEqual([])
    await tv.page.setViewportSize({ width: 1280, height: 720 })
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
    // 새 게임은 "직접 적기"부터 보인다. 비율로 계산하려면 방법을 바꾼다
    expect(await page.getByTestId('prize-mode-text').getAttribute('aria-pressed')).toBe('true')
    await page.getByTestId('prize-mode-pct').click()
    await page.locator('select[name="payout_places"]').selectOption('3')
    expect(await page.getByTestId('payout-sum').innerText()).toBe('합계 100%')
    expect(await page.getByLabel('1등 비율(%)').inputValue()).toBe('50')
    // 합이 100 을 넘으면 저장할 수 없다
    await page.getByLabel('1등 비율(%)').fill('70')
    expect(await page.getByTestId('payout-sum').innerText()).toContain('100%를 넘을 수 없습니다')
    expect(await page.getByTestId('tournament-save').isDisabled()).toBe(true)
    await page.getByLabel('1등 비율(%)').fill('50')
    // "자리 추가"·"마지막 자리 빼기"는 고쳐 둔 비율을 건드리지 않고 끝자리만 붙이거나 뺀다
    await page.getByLabel('1등 비율(%)').fill('60')
    await page.getByLabel('2등 비율(%)').fill('25')
    await page.getByLabel('3등 비율(%)').fill('15')
    const places = page.getByTestId('prize-places')
    await places.getByRole('button', { name: '자리 추가' }).click()
    expect(await page.getByLabel('4등 비율(%)').inputValue()).toBe('')
    expect([await page.getByLabel('1등 비율(%)').inputValue(), await page.getByLabel('2등 비율(%)').inputValue(), await page.getByLabel('3등 비율(%)').inputValue()]).toEqual(['60', '25', '15'])
    expect(await page.getByTestId('tournament-save').isDisabled(), '빈 자리가 있으면 저장할 수 없다').toBe(true)
    await places.getByRole('button', { name: '마지막 자리 빼기' }).click()
    expect(await page.getByLabel('4등 비율(%)').count()).toBe(0)
    expect(await page.getByLabel('1등 비율(%)').inputValue()).toBe('60')
    await page.getByLabel('1등 비율(%)').fill('50')
    await page.getByLabel('2등 비율(%)').fill('30')
    await page.getByLabel('3등 비율(%)').fill('20')
    await page.locator('input[name="buy_in"]').fill('-5')
    expect(await page.getByTestId('tournament-save').isDisabled()).toBe(true)
    await page.locator('input[name="buy_in"]').fill('50000')
    await shot(page, 'prize-edit')
    await page.getByTestId('tournament-save').click()
    await toast(page, '저장했습니다')
    const row = (await store.c.from('tournaments').select('buy_in, guarantee, prize_unit, payouts, prize_labels').eq('id', tournamentId).single()).data
    expect(row).toEqual({ buy_in: 50000, guarantee: 1000000, prize_unit: 'P', payouts: [50, 30, 20], prize_labels: [] })
    // 다시 열면 비율 방법이 골라져 있다
    await page.reload()
    await expect.poll(() => page.getByTestId('prize-mode-pct').getAttribute('aria-pressed'), { timeout: 8000 }).toBe('true')
    expect(await page.getByLabel('2등 비율(%)').inputValue()).toBe('30')
  })

  test('엔트리가 없을 때는 개런티 전부가 오버레이다: 클락에는 GTD 와 입상 금액, 손님 첫 화면에는 오버레이 게임', async () => {
    await expect.poll(() => cellText(tv.page, 'pool').catch(() => ''), { timeout: 8000 }).toBe('GTD | 1M P')
    expect(await payText(tv.page)).toBe('1st 500K · 2nd 300K · 3rd 200K')
    // 프라이즈 풀과 상금 목록은 왼쪽 칸, 나머지 정보는 오른쪽 칸 (아래에 쌓지 않는다)
    expect(await tv.page.locator('.face-foot').count()).toBe(2)
    await expectSides(tv.page, '.face-foot-l', '.face-foot:not(.face-foot-l)')
    expect(await tv.page.locator('.face-foot-l > *').evaluateAll((els) => els.map((el) => el.getAttribute('data-testid'))), '왼쪽 칸: 프라이즈 풀 · 오버레이 아래에 상금 목록').toEqual(['face-pool', 'face-overlay', 'face-pay'])
    await expect.poll(() => myOverlay().count(), { timeout: 8000 }).toBe(1)
    expect(await myOverlay().getByTestId('overlay-percent').innerText()).toBe('100%')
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
    expect(await stat('overlay'), '조작 화면: 퍼센트와 매장이 채울 금액').toBe('40% · 400,000P')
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
    await expect.poll(() => myOverlay().getByTestId('overlay-percent').innerText(), { timeout: 8000 }).toBe('40%')
    expect(await myOverlay().count(), '테이블이 두 개여도 게임은 한 번만').toBe(1)
    const row = guest.page.getByTestId('clock-row').filter({ hasText: 'PRIZE EVENT' }).first()
    expect(await row.locator('[data-tag="players"]').innerText()).toBe('남은 9 / 12명')
    expect(await row.locator('[data-tag="overlay"]').innerText()).toBe('오버레이 40%')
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
    expect(await page.getByTestId('info-overlay').locator('dd').innerText()).toBe('40%')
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
    expect(await payText(tv.page)).toBe('1st 550K · 2nd 330K · 3rd 220K')
    await guest.page.goto(appUrl('/'))
    await guest.page.getByTestId('lobby-summary').waitFor()
    const row = guest.page.getByTestId('clock-row').filter({ hasText: 'PRIZE EVENT' }).first()
    await row.waitFor()
    expect(await row.locator('[data-tag="pool"]').innerText()).toBe('프라이즈 1.1M P')
    expect(await row.locator('[data-tag="overlay"]').count()).toBe(0)
    expect(await myOverlay().count()).toBe(0)
  })

  test('상금을 직접 적으면 클락·조작 화면·게임 정보에 적은 그대로 나온다', async () => {
    const page = op.page
    const labels = ['300만', '150만', '80만', '50만', '30만', '티켓 10장', '티켓 5장']
    await page.goto(appUrl(`/store/tournaments/${tournamentId}`))
    await expect.poll(() => page.getByTestId('prize-mode-pct').getAttribute('aria-pressed'), { timeout: 8000 }).toBe('true')
    // 방법 버튼만 눌러 보고 저장해도 비율로 넣어 둔 값은 지워지지 않는다 (지금 무엇이 나오는지 알려 준다)
    await page.getByTestId('prize-mode-text').click()
    expect(await page.getByTestId('prize-other-note').innerText()).toContain('지금은 비율로 계산한 금액이 나옵니다')
    await page.getByTestId('tournament-save').click()
    await toast(page, '저장했습니다')
    expect((await store.c.from('tournaments').select('payouts, prize_labels').eq('id', tournamentId).single()).data).toEqual({ payouts: [50, 30, 20], prize_labels: [] })
    await expect.poll(() => page.getByTestId('prize-mode-pct').getAttribute('aria-pressed'), { timeout: 8000 }).toBe('true')
    await page.getByTestId('prize-mode-text').click()
    await page.locator('select[name="payout_places"]').selectOption('6')
    // 자리 추가는 적어 둔 글자를 남기고 빈 칸만 붙인다
    await page.getByLabel('1등 상금', { exact: true }).fill('미리 적음')
    await page.getByTestId('prize-places').getByRole('button', { name: '자리 추가' }).click()
    expect(await page.getByLabel('1등 상금', { exact: true }).inputValue()).toBe('미리 적음')
    expect(await page.getByLabel('7등 상금', { exact: true }).inputValue()).toBe('')
    // 빈 등수가 있으면 저장할 수 없다
    await page.getByTestId('prize-label-error').waitFor()
    expect(await page.getByTestId('tournament-save').isDisabled()).toBe(true)
    for (const [i, label] of labels.entries()) await page.getByLabel(`${i + 1}등 상금`, { exact: true }).fill(label)
    expect(await page.getByTestId('prize-label-error').count()).toBe(0)
    expect(await page.getByLabel('1등 상금', { exact: true }).getAttribute('maxlength')).toBe('12')
    await shot(page, 'prize-edit-labels')
    await page.setViewportSize({ width: 390, height: 844 })
    expect(await overflowX(page)).toBeLessThanOrEqual(0)
    await page.getByTestId('prize-places').scrollIntoViewIfNeeded()
    await shot(page, 'prize-edit-labels-390')
    await page.setViewportSize({ width: 1366, height: 768 })
    await page.getByTestId('tournament-save').click()
    // (이 시험에서 이미 한 번 저장했으므로 알림 글이 아니라 저장된 값으로 끝난 것을 확인한다)
    await expect.poll(async () => (await store.c.from('tournaments').select('payouts, prize_labels').eq('id', tournamentId).single()).data, { timeout: 8000 })
      .toEqual({ payouts: [], prize_labels: labels })

    // 클락: 일곱 칸이 두 줄로 (남은 인원이 입상 자리보다 많아 전부 보인다)
    const all = '1st 300만 · 2nd 150만 · 3rd 80만 · 4th 50만 · 5th 30만 · 6th 티켓 10장 · 7th 티켓 5장'
    await expect.poll(() => payText(tv.page), { timeout: 8000 }).toBe(all)
    expect(await cellText(tv.page, 'pool'), '프라이즈 풀은 그대로 나온다').toBe('PRIZE POOL | 1.1M P')
    for (const [name, size] of [['1920', { width: 1920, height: 1080 }], ['1280', { width: 1280, height: 720 }], ['1024', { width: 1024, height: 768 }], ['390', { width: 390, height: 844 }]] as const) {
      await tv.page.setViewportSize(size)
      await tv.page.waitForTimeout(250)
      expect(faceProblems(await faces(tv.page)), `${name}: 클락 화면의 겹침·잘림`).toEqual([])
      await shot(tv.page, `prize-awards-${name}`)
    }
    await tv.page.setViewportSize({ width: 1280, height: 720 })

    // 조작 화면과 손님의 게임 정보 창에는 전체 등수가 그대로 (비율 칸은 없다)
    await page.goto(appUrl(`/store/clocks/${clockId}`))
    await page.getByTestId('payout-list').waitFor()
    expect((await page.getByTestId('payout-list').innerText()).replace(/\s+/g, ' ')).toBe('1st 300만 2nd 150만 3rd 80만 4th 50만 5th 30만 6th 티켓 10장 7th 티켓 5장')
    await guest.page.goto(appUrl(`/c/${clockId}`))
    await guest.page.getByTestId('game-info-open').click()
    await guest.page.getByTestId('game-info').waitFor()
    expect((await guest.page.getByTestId('info-payouts').innerText()).replace(/\s+/g, ' ')).toBe('1st 300만 2nd 150만 3rd 80만 4th 50만 5th 30만 6th 티켓 10장 7th 티켓 5장')
    await guest.page.waitForTimeout(300)
    await shot(guest.page, 'prize-info-labels')
    await guest.page.keyboard.press('Escape')
  })

  test('입상권에서 탈락이 나오면 클락에는 남은 등수만 보인다: 7등이 나오면 1~6등, 5등까지 나오면 1~4등', async () => {
    const bust = (delta: number) => rpc(store.c, 'tournament_count', { p_tournament_id: tournamentId, p_field: 'busts', p_delta: delta })
    const awards = () => tv.page.getByTestId('face-award').count()
    // 22명 중 3명 탈락 → 15명 탈락(7명 남음): 아직 일곱 자리 전부
    await bust(12)
    await expect.poll(() => cellText(tv.page, 'players'), { timeout: 8000 }).toBe('PLAYERS | 7 / 22')
    expect(await awards()).toBe(7)
    // 7등이 나왔다 (6명 남음)
    await bust(1)
    await expect.poll(awards, { timeout: 8000 }).toBe(6)
    expect(await payText(tv.page)).toBe('1st 300만 · 2nd 150만 · 3rd 80만 · 4th 50만 · 5th 30만 · 6th 티켓 10장')
    expect(faceProblems(await faces(tv.page))).toEqual([])
    await shot(tv.page, 'prize-awards-left-6')
    // 5등까지 나왔다 (4명 남음)
    await bust(2)
    await expect.poll(awards, { timeout: 8000 }).toBe(4)
    expect(await payText(tv.page)).toBe('1st 300만 · 2nd 150만 · 3rd 80만 · 4th 50만')
    await tv.page.waitForTimeout(250)
    expect(faceProblems(await faces(tv.page))).toEqual([])
    await shot(tv.page, 'prize-awards-left-4')
    // 조작 화면에는 지급할 상금을 확인할 수 있게 전체가 남아 있다
    expect(await op.page.getByTestId('payout-list').locator('li').count()).toBe(7)

    // 레지가 아직 열려 있는 게임은 줄이지 않는다 (리엔트리로 인원이 다시 늘 수 있다). 마감되면 남은 등수만
    expect((await store.c.from('tournaments').update({ reg_close_level: 1 }).eq('id', tournamentId).select('id')).error).toBeNull()
    await expect.poll(awards, { timeout: 8000 }).toBe(7)
    expect((await store.c.from('tournaments').update({ reg_close_level: null }).eq('id', tournamentId).select('id')).error).toBeNull()
    await expect.poll(awards, { timeout: 8000 }).toBe(4)

    // 탈락을 되돌리면 다시 늘어난다 (잘못 눌렀을 때). 다음 시험을 위해 처음 숫자로 돌려놓는다
    await bust(-2)
    await expect.poll(awards, { timeout: 8000 }).toBe(6)
    await bust(-13)
    await expect.poll(awards, { timeout: 8000 }).toBe(7)
    await expect.poll(() => cellText(tv.page, 'players'), { timeout: 8000 }).toBe('PLAYERS | 19 / 22')
  })

  test('가장 긴 상금 글자(12자)를 열두 칸 채워도 클락에서 잘리지 않고, 13자리부터는 마지막 칸에 묶인다', async () => {
    const long = '가나다라마바사아자차카타'
    const made = await rpc(store.c, 'create_tournament', { p: { name: 'LONG PRIZE', clock_label: 'MAIN', starting_chips: 30000, entries: 40, prize_labels: Array(12).fill(long) } })
    await tv.page.goto(appUrl(`/c/${made.clock_id}?tv=1`))
    await tv.page.getByTestId('face-pay').waitFor()
    expect(await tv.page.getByTestId('face-award').count()).toBe(12)
    for (const [name, size] of [['1920', { width: 1920, height: 1080 }], ['1280', { width: 1280, height: 720 }], ['1024', { width: 1024, height: 768 }], ['390', { width: 390, height: 844 }]] as const) {
      await tv.page.setViewportSize(size)
      await tv.page.waitForTimeout(250)
      expect(faceProblems(await faces(tv.page)), `${name}: 긴 상금 글자의 겹침·잘림`).toEqual([])
      expect(await tv.page.getByTestId('face-award').first().locator('b').innerText()).toBe(long)
      await shot(tv.page, `prize-awards-long-${name}`)
    }
    // 아주 넓은 띠 모양 화면
    await tv.page.setViewportSize({ width: 1600, height: 500 })
    await tv.page.waitForTimeout(250)
    expect(faceProblems(await faces(tv.page)), '넓은 띠 모양').toEqual([])
    await expectSides(tv.page, '.face-pay', '.face-foot')
    await shot(tv.page, 'prize-awards-long-strip')
    await tv.page.setViewportSize({ width: 1280, height: 720 })
    // 빛 번짐 효과: 목록 칸 전체에 한 번만 번진다 (줄마다 번지지 않는다)
    expect((await store.c.from('tournaments').update({ design_config: { animation: 'glow' } }).eq('id', made.tournament_id).select('id')).error).toBeNull()
    await expect.poll(() => tv.page.getByTestId('clock-face').getAttribute('data-anim'), { timeout: 8000 }).toBe('glow')
    const shadow = (selector: string) => tv.page.evaluate(`getComputedStyle(document.querySelector(${JSON.stringify(selector)})).boxShadow`) as Promise<string>
    expect(await shadow('.face-pay .face-cell')).toBe('none')
    expect(await shadow('.face-pay')).not.toBe('none')
    expect(faceProblems(await faces(tv.page)), '빛 번짐').toEqual([])
    await shot(tv.page, 'prize-awards-glow')
    // 디자인에서 부가 정보 글자를 가장 크게(1.5배) 키워도 잘리지 않는다
    expect((await store.c.from('tournaments').update({ design_config: { infoScale: 1.5 } }).eq('id', made.tournament_id).select('id')).error).toBeNull()
    await expect.poll(() => tv.page.getByTestId('clock-face').getAttribute('style').then((css) => /--f-info-scale:\s*1\.5\b/.test(css ?? '') ? '1.5' : ''), { timeout: 8000 }).toBe('1.5')
    for (const [name, size] of [['1280', { width: 1280, height: 720 }], ['1024', { width: 1024, height: 768 }], ['390', { width: 390, height: 844 }]] as const) {
      await tv.page.setViewportSize(size)
      await tv.page.waitForTimeout(250)
      expect(faceProblems(await faces(tv.page)), `${name}: 부가 정보 1.5배`).toEqual([])
    }
    await shot(tv.page, 'prize-awards-long-big-390')
    await tv.page.setViewportSize({ width: 1280, height: 720 })
    // 한 줄에 여섯 칸을 놓는 가장 긴 글자(한글 다섯 자) × 열두 칸
    expect((await store.c.from('tournaments').update({ prize_labels: Array(12).fill('가나다라마') }).eq('id', made.tournament_id).select('id')).error).toBeNull()
    await expect.poll(() => tv.page.getByTestId('face-award').first().locator('b').innerText(), { timeout: 8000 }).toBe('가나다라마')
    for (const [name, size] of [['1280', { width: 1280, height: 720 }], ['1024', { width: 1024, height: 768 }]] as const) {
      await tv.page.setViewportSize(size)
      await tv.page.waitForTimeout(250)
      expect(faceProblems(await faces(tv.page)), `${name}: 여섯 칸 두 줄`).toEqual([])
    }
    await shot(tv.page, 'prize-awards-six-1024')
    await tv.page.setViewportSize({ width: 1280, height: 720 })
    expect((await store.c.from('tournaments').update({ prize_labels: Array(12).fill(long) }).eq('id', made.tournament_id).select('id')).error).toBeNull()
    await expect.poll(() => tv.page.getByTestId('face-award').first().locator('b').innerText(), { timeout: 8000 }).toBe(long)
    // 옆줄 배치(sidebar)에서도 상금 줄은 맨 아래에 가로로 놓인다
    expect((await store.c.from('tournaments').update({ design_config: { layout: 'sidebar' } }).eq('id', made.tournament_id).select('id')).error).toBeNull()
    await expect.poll(() => tv.page.getByTestId('clock-face').getAttribute('data-layout'), { timeout: 8000 }).toBe('sidebar')
    await tv.page.waitForTimeout(250)
    expect(faceProblems(await faces(tv.page)), 'sidebar 배치').toEqual([])
    const box = async (id: string) => (await tv.page.getByTestId(id).first().boundingBox())!
    expect((await box('face-pay')).width, '상금 줄은 화면 폭을 다 쓴다').toBeGreaterThan(1100)
    expect((await box('face-pay')).y).toBeGreaterThan((await box('face-timer')).y + (await box('face-timer')).height)
    await shot(tv.page, 'prize-awards-sidebar')
    // 13자리: 11칸 + 나머지를 묶은 칸
    const many = Array.from({ length: 13 }, (_, i) => `${13 - i}0만`)
    expect((await store.c.from('tournaments').update({ prize_labels: many }).eq('id', made.tournament_id).select('id')).error).toBeNull()
    await expect.poll(() => payText(tv.page), { timeout: 8000 }).toContain('12th–13th +2')
    expect(await tv.page.getByTestId('face-award').count()).toBe(12)
    expect(await payText(tv.page)).toContain('11th 30만')
    await tv.page.waitForTimeout(250)
    expect(faceProblems(await faces(tv.page))).toEqual([])
    await shot(tv.page, 'prize-awards-13')

    // 게임이 끝난 화면: 상금 목록은 그대로 옆 칸에 남는다
    expect((await store.c.from('tournaments').update({ design_config: null }).eq('id', made.tournament_id).select('id')).error).toBeNull()
    await rpc(store.c, 'clock_command', { p_clock_id: made.clock_id, p_cmd: 'start', p_args: {} })
    await rpc(store.c, 'clock_command', { p_clock_id: made.clock_id, p_cmd: 'finish', p_args: {} })
    await expect.poll(() => tv.page.getByTestId('clock-face').getAttribute('data-state'), { timeout: 8000 }).toBe('finished')
    await expect.poll(() => tv.page.getByTestId('clock-face').getAttribute('data-layout'), { timeout: 8000 }).toBe('center')
    await tv.page.waitForTimeout(700)
    expect(await tv.page.getByTestId('face-award').count()).toBe(12)
    expect(await tv.page.getByTestId('face-next').count(), '끝난 게임에는 다음 레벨이 없다').toBe(0)
    expect(faceProblems(await faces(tv.page)), '종료 화면').toEqual([])
    await shot(tv.page, 'prize-awards-finished')

    // 작은 칸(템플릿 고르기의 미리보기: 입상 비율이 든 예시 게임)에는 상금 줄이 없다
    await op.page.goto(appUrl('/store/designs'))
    await op.page.getByTestId('design-new').click()
    await expect.poll(() => op.page.locator('[data-testid="clock-face"][data-compact="1"]').count(), { timeout: 8000 }).toBeGreaterThan(0)
    expect(await op.page.locator('[data-testid="clock-face"][data-compact="0"]').count(), '이 화면에는 작은 칸만 있다').toBe(0)
    expect(await op.page.getByTestId('face-pay').count()).toBe(0)
    await op.page.keyboard.press('Escape')

    // 다음 시험을 위해 TV 를 처음 게임으로 돌려놓는다
    await tv.page.goto(appUrl(`/c/${clockId}?tv=1`))
    await expect.poll(() => cellText(tv.page, 'players').catch(() => ''), { timeout: 8000 }).toBe('PLAYERS | 19 / 22')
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
    expect(await tv.page.getByTestId('face-pay').count()).toBe(0)
    expect(await cellText(tv.page, 'players')).toBe('PLAYERS | 19 / 22')
    // 예전 스위치(showPrize)로 저장된 디자인은 왼쪽 칸이 빈 배치로 읽힌다: 오른쪽 칸만 쓰고 가운데가 넓어진다
    expect(await tv.page.getByTestId('clock-face').getAttribute('data-only')).toBe('r')
    await tv.page.waitForTimeout(250)
    expect(faceProblems(await faces(tv.page)), '오른쪽 칸만 쓰는 화면').toEqual([])
    await shot(tv.page, 'prize-off-right-only')
  })

  test('화면 오류가 없다', async () => {
    void closeNotice
    expect(op.errors).toEqual([])
    expect(guest.errors).toEqual([])
    expect(tv.errors).toEqual([])
  })
})
