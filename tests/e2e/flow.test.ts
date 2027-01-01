// 실제 브라우저로 처음부터 끝까지: 관리자가 매장을 발급 → 매장 로그인 → 스트럭쳐·토너먼트 작성 → 클락 조작 → 손님 화면 실시간 반영.
import { randomUUID } from 'node:crypto'
import type { Browser, BrowserContext, Locator, Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { adminClient, makeStore } from '../api/helpers.ts'
import { appUrl, closeNotice, launch, newPage, seconds, shot, signIn } from './helpers.ts'

const tag = randomUUID().slice(0, 6)
const S = { name: `강남 홀덤 ${tag}`, slug: `gangnam-${tag}`, id: `gangnam${tag}`, pw: `pw-${tag}-12345` }
const STRUCTURE = `E2E 터보 ${tag}`
const GAME = `E2E MAIN ${tag}`

let browser: Browser
let admin: { context: BrowserContext; page: Page; errors: string[] }
let op: { context: BrowserContext; page: Page; errors: string[] }
let guest: { context: BrowserContext; page: Page; errors: string[] }
let clockId = ''

const timerOf = async (scope: Page | Locator) => seconds((await scope.getByTestId('face-timer').first().textContent()) ?? '')
const toast = (page: Page, text: string) => page.getByRole('status').filter({ hasText: text }).first().waitFor({ timeout: 8000 })
const dialog = (page: Page) => page.getByRole('dialog')
/** 손님 화면 목록에서 우리 게임 줄 */
const guestRow = () => guest.page.getByTestId('store-card').filter({ hasText: S.name }).getByTestId('clock-row').filter({ hasText: GAME }).first()
const guestStatus = () => guestRow().getAttribute('data-status')
const expectGuest = (status: string, timeout = 6000) =>
  expect.poll(guestStatus, { timeout, message: `손님 화면이 ${status} 상태가 되어야 한다` }).toBe(status)

beforeAll(async () => {
  browser = await launch()
  admin = await newPage(browser)
  op = await newPage(browser)
  guest = await newPage(browser)
})

afterAll(async () => {
  await browser?.close()
})

describe('화면 전체 흐름', () => {
  test('손님은 로그인 없이 첫 화면을 보고, 운영 화면 주소를 넣어도 로그인 화면만 나온다', async () => {
    await guest.page.goto(appUrl('/'))
    await guest.page.getByRole('searchbox').or(guest.page.getByLabel('매장 이름 또는 게임 이름 검색')).first().waitFor()
    for (const [path, login, heading] of [
      ['/store', '/store/login', '매장 로그인'], ['/store/clocks', '/store/login', '매장 로그인'], ['/store/settings', '/store/login', '매장 로그인'],
      ['/admin', '/admin/login', '관리자 로그인'], ['/admin/settings', '/admin/login', '관리자 로그인'],
    ] as const) {
      await guest.page.goto(appUrl(path))
      // 로그인 화면으로 돌려보내진 것을 주소로도 확인한다. 앞 주소에서 이미 떠 있던 로그인 화면만 보고
      // 다음 주소로 넘어가면, 늦게 도착한 앞 주소의 돌려보내기가 다음 주소를 덮어쓴다
      await guest.page.waitForURL((url) => url.hash === `#${login}`, { timeout: 10_000 })
      await guest.page.getByRole('heading', { name: heading }).waitFor()
    }
    // 손님 브라우저에는 로그인 정보가 저장돼 있지 않다
    const keys = await guest.page.evaluate(() => Object.keys(localStorage))
    expect(keys.filter((k) => k.startsWith('pc-staff') || k.startsWith('sb-'))).toEqual([])
  })

  test('관리자: 틀린 비밀번호는 거절되고, 로그인해서 매장과 계정을 발급한다', async () => {
    await signIn(admin.page, 'admin', 'admin', 'wrong-password')
    await admin.page.getByRole('alert').filter({ hasText: '아이디 또는 비밀번호가 맞지 않습니다' }).waitFor()

    await admin.page.locator('input[name="password"]').fill('admin-pass-1234')
    await admin.page.getByRole('button', { name: '로그인' }).click()
    await admin.page.getByRole('button', { name: '새 매장 발급' }).first().click()
    await admin.page.locator('input[name="store_name"]').fill(S.name)
    await admin.page.locator('input[name="store_slug"]').fill(S.slug)
    await admin.page.locator('input[name="store_login_id"]').fill(S.id)
    await admin.page.locator('input[name="store_password"]').fill(S.pw)
    await admin.page.getByRole('button', { name: '매장과 계정 만들기' }).click()
    const issued = admin.page.getByTestId('issued-account')
    await issued.waitFor()
    expect(await issued.textContent()).toContain(S.id)
    await dialog(admin.page).getByRole('button', { name: '확인' }).click()
    await admin.page.getByTestId('admin-store-row').filter({ hasText: S.name }).waitFor()
    await shot(admin.page, 'flow-admin-stores')
  })

  test('매장 로그인: 관리자 계정은 매장 화면에 못 들어가고, 발급받은 계정은 들어간다', async () => {
    await signIn(op.page, 'store', 'admin', 'admin-pass-1234')
    await op.page.getByRole('alert').filter({ hasText: '매장 계정이 아닙니다' }).waitFor()

    await signIn(op.page, 'store', S.id, S.pw)
    await op.page.getByTestId('store-name').waitFor()
    expect(await op.page.getByTestId('store-name').textContent()).toBe(S.name)
    // 메뉴가 실제로 열린다
    for (const label of ['토너먼트 관리', '클락 실행', '스트럭쳐 관리', '매장·계정 설정', '대시보드']) {
      await op.page.getByRole('navigation', { name: '매장 메뉴' }).getByRole('link', { name: label }).click()
      await op.page.getByRole('heading', { level: 1 }).first().waitFor()
    }
  })

  test('스트럭쳐 빌더: 레벨·브레이크 추가, 순서 변경, 일괄 설정, 저장 후 다시 열어도 그대로', async () => {
    const page = op.page
    await page.goto(appUrl('/store/structures/new'))
    await page.locator('input[name="structure_name"]').fill(STRUCTURE)
    await page.getByTestId('add-level').click()
    await page.getByTestId('add-level').click()
    const levels = page.getByTestId('row-level')
    expect(await levels.count()).toBe(3)
    await levels.nth(1).getByLabel('SMALL BLIND').fill('200')
    await levels.nth(1).getByLabel('BIG BLIND').fill('400')
    await levels.nth(2).getByLabel('SMALL BLIND').fill('300')
    await levels.nth(2).getByLabel('BIG BLIND').fill('600')
    await levels.nth(2).getByLabel('ANTE').fill('600')

    // 브레이크는 맨 끝에 생긴다 → 한 칸 위로 올려 2레벨과 3레벨 사이에 둔다
    await page.getByTestId('add-break').click()
    await page.getByTestId('row-break').getByRole('button', { name: '위로' }).click()
    const order = () => page.locator('[data-testid="level-table"] tbody tr').evaluateAll((rows) => rows.map((r) => r.getAttribute('data-testid')))
    expect(await order()).toEqual(['row-level', 'row-level', 'row-break', 'row-level'])

    // 레벨 시간 일괄 설정: 모든 레벨 1분 (브레이크 10분은 그대로)
    await page.getByRole('button', { name: '시간 일괄 설정' }).click()
    await dialog(page).locator('input').fill('1')
    await dialog(page).getByRole('button', { name: '적용' }).click()
    // 적용 직후 한 박자 늦게 다시 그려질 수 있어 잠깐 기다리며 확인한다 (느린 CI 에서 한 번 어긋난 적이 있다)
    await expect.poll(() => page.getByTestId('structure-summary').textContent(), { timeout: 5000 }).toContain('레벨 3개 · 브레이크 1회 · 전체 13분')

    // 레벨 번호를 고치면 그 순서로 옮겨진다 (3 → 1 → 다시 3)
    const numberOf = (row: Locator) => row.getByLabel('레벨 번호 (바꾸면 그 순서로 이동)')
    await numberOf(levels.nth(2)).fill('1')
    await numberOf(levels.nth(2)).blur()
    expect(await levels.nth(0).getByLabel('BIG BLIND').inputValue()).toBe('600')
    await numberOf(levels.nth(0)).fill('3')
    await numberOf(levels.nth(0)).blur()
    expect(await order()).toEqual(['row-level', 'row-level', 'row-break', 'row-level'])
    expect(await levels.nth(2).getByLabel('BIG BLIND').inputValue()).toBe('600')

    await shot(page, 'flow-structure-edit')
    await page.getByTestId('structure-save').click()
    await toast(page, '스트럭쳐를 저장했습니다')
    await page.waitForURL(/#\/store\/structures\/[0-9a-f-]{36}$/)

    await page.reload()
    await page.getByTestId('row-break').waitFor()
    expect(await order()).toEqual(['row-level', 'row-level', 'row-break', 'row-level'])
    expect(await levels.nth(1).getByLabel('BIG BLIND').inputValue()).toBe('400')
    expect(await levels.nth(2).getByLabel('ANTE').inputValue()).toBe('600')
    expect(await page.getByTestId('structure-summary').textContent()).toContain('레벨 3개 · 브레이크 1회 · 전체 13분')
    expect(await page.getByTestId('structure-save').isDisabled()).toBe(true)

    // 저장하지 않고 나가려 하면 물어본다
    await page.locator('input[name="structure_name"]').fill(`${STRUCTURE} 수정`)
    await page.getByRole('link', { name: '‹ 스트럭쳐 관리' }).click()
    await dialog(page).getByRole('heading', { name: '저장하지 않고 나갈까요?' }).waitFor()
    await dialog(page).getByRole('button', { name: '취소' }).click()
    expect(page.url()).toMatch(/structures\/[0-9a-f-]{36}$/)
    await page.getByRole('link', { name: '‹ 스트럭쳐 관리' }).click()
    await dialog(page).getByRole('button', { name: '나가기' }).click()
    await page.getByTestId('structure-card').filter({ hasText: STRUCTURE }).waitFor()
    expect(await page.getByTestId('structure-card').count()).toBeGreaterThanOrEqual(2)   // 발급 때 생긴 기본 스트럭쳐들 + 방금 만든 것
  })

  test('토너먼트 만들기: 스트럭쳐를 골라 저장하고 클락을 하나 더 추가한다', async () => {
    const page = op.page
    await page.goto(appUrl('/store/tournaments/new'))
    await page.locator('input[name="tournament_name"]').fill(GAME)
    const select = page.locator('select[name="structure_id"]')
    await select.locator('option', { hasText: STRUCTURE }).waitFor({ state: 'attached' })
    const value = await select.locator('option').evaluateAll((options, name) => (options as unknown as { text: string; value: string }[]).find((o) => o.text.includes(name))?.value ?? '', STRUCTURE)
    expect(value).not.toBe('')
    await select.selectOption(value)
    await page.getByTestId('tournament-save').click()
    // 만들면 바로 조작 화면으로 간다
    await page.waitForURL(/#\/store\/clocks\/[0-9a-f-]{36}$/)
    clockId = page.url().split('/').pop()!
    await page.getByTestId('cmd-start').waitFor()

    // 토너먼트 설정에서 같은 게임의 클락을 하나 더 만든다 (TABLE B)
    await page.goto(appUrl('/store/tournaments'))
    await page.getByTestId('tournament-row').filter({ hasText: GAME }).getByRole('link', { name: '설정' }).click()
    await page.getByTestId('tournament-clock').first().waitFor()
    expect(await page.getByTestId('tournament-clock').count()).toBe(1)
    await page.getByLabel('새 클락 이름').fill('TABLE B')
    await page.getByRole('button', { name: '클락 추가' }).click()
    await expect.poll(() => page.getByTestId('tournament-clock').count(), { timeout: 6000 }).toBe(2)

    await page.goto(appUrl(`/store/clocks/${clockId}`))
    await page.getByTestId('cmd-start').waitFor()
  })

  test('클락 조작이 손님 화면에 실시간으로 반영된다 (시작·일시정지·재개·레벨 이동·브레이크·되돌리기)', async () => {
    const page = op.page
    await guest.page.goto(appUrl('/'))
    await expectGuest('scheduled')

    await page.getByTestId('cmd-start').click()
    await page.getByTestId('cmd-pause').waitFor()
    const preview = page.getByTestId('control-preview')
    const first = await timerOf(preview)
    expect(first).toBeLessThanOrEqual(60)
    expect(first).toBeGreaterThan(50)
    await expect.poll(() => timerOf(preview), { timeout: 4000 }).toBeLessThan(first)
    await expectGuest('running')
    // 손님 화면의 남은 시간이 운영 화면과 같다 (서버 시각 기준으로 각자 계산)
    const [a, b] = await Promise.all([timerOf(preview), guestRow().getByTestId('row-time').textContent().then((t) => seconds(t ?? ''))])
    expect(Math.abs(a - b)).toBeLessThanOrEqual(1)

    await page.getByTestId('cmd-pause').click()
    await expectGuest('paused')
    const frozen = await guestRow().getByTestId('row-time').textContent()
    await guest.page.waitForTimeout(1500)
    expect(await guestRow().getByTestId('row-time').textContent()).toBe(frozen)

    await page.getByTestId('cmd-resume').click()
    await expectGuest('running')

    await page.getByTestId('cmd-next').click()
    await expect.poll(() => preview.getByTestId('face-blinds').textContent(), { timeout: 4000 }).toMatch(/200\D+400/)
    await expect.poll(() => guestRow().textContent(), { timeout: 6000 }).toMatch(/200\D+400/)

    // 남은 시간을 0 으로 만들면 다음 차례(브레이크)로 자동으로 넘어간다
    await page.getByRole('button', { name: '−1분' }).click()
    await expectGuest('break')
    await page.getByTestId('cmd-break-end').click()
    await expectGuest('running')
    await expect.poll(() => preview.getByTestId('face-blinds').textContent(), { timeout: 4000 }).toMatch(/300\D+600/)

    // 즉석 브레이크 → 종료 → 되돌리기
    await page.getByTestId('cmd-break-start').click()
    await dialog(page).getByRole('button', { name: '5분', exact: true }).click()
    await dialog(page).getByRole('button', { name: '브레이크 시작' }).click()
    await expectGuest('break')
    await shot(page, 'flow-control-break')
    await page.getByTestId('cmd-break-end').click()
    await expectGuest('running')
    await page.getByTestId('cmd-undo').click()
    await toast(page, '되돌렸습니다')
    await expectGuest('break')
    await page.getByTestId('cmd-break-end').click()
    await expectGuest('running')
  })

  test('새로고침해도, 손님 쪽 연결이 끊겼다 이어져도 시간이 맞는다', async () => {
    const page = op.page
    const preview = page.getByTestId('control-preview')
    const before = await timerOf(preview)
    const t0 = Date.now()
    await page.reload()
    await page.getByTestId('cmd-pause').waitFor()
    const after = await timerOf(preview)
    const passed = (Date.now() - t0) / 1000
    expect(before - after).toBeGreaterThanOrEqual(0)
    expect(Math.abs(before - after - passed)).toBeLessThanOrEqual(1.5)

    // 손님 기기의 네트워크가 끊겨도 마지막 상태로 계속 흐른다
    const rowTime = async () => seconds((await guestRow().getByTestId('row-time').textContent()) ?? '')
    await guest.context.setOffline(true)
    const offlineStart = await rowTime()
    await expect.poll(rowTime, { timeout: 5000 }).toBeLessThan(offlineStart)
    // 끊긴 사이에 운영자가 일시정지 → 다시 이어지면 따라잡는다
    await page.getByTestId('cmd-pause').click()
    await page.getByTestId('cmd-resume').waitFor()
    const pausedAt = await timerOf(preview)
    await guest.context.setOffline(false)
    await expectGuest('paused', 20000)
    expect(Math.abs((await rowTime()) - pausedAt)).toBeLessThanOrEqual(1)
    await page.getByTestId('cmd-resume').click()
    await expectGuest('running')
  })

  test('손님용 클락 화면에는 조작 버튼이 없고, 종료하면 종료로 보인다', async () => {
    const watch = await newPage(browser)
    try {
      await watch.page.goto(appUrl(`/c/${clockId}`))
      await watch.page.getByTestId('face-timer').waitFor()
      expect(await watch.page.getByTestId('face-title').textContent()).toContain(GAME)
      expect(await watch.page.locator('[data-testid^="cmd-"], [data-testid="quick-start"]').count()).toBe(0)
      await shot(watch.page, 'flow-guest-clock')

      await op.page.getByTestId('cmd-finish').click()
      await dialog(op.page).getByRole('button').last().click()
      await expectGuest('finished')
      await expect.poll(() => watch.page.getByTestId('clock-face').getAttribute('data-state'), { timeout: 6000 }).toBe('finished')

      // 운영 기록이 남아 있다
      await op.page.getByRole('tab', { name: '운영 기록' }).click()
      await op.page.getByTestId('event-log').waitFor()
      expect(await op.page.getByTestId('event-log').locator('li, tr').count()).toBeGreaterThanOrEqual(8)
      expect(watch.errors).toEqual([])
    } finally {
      await watch.context.close()
    }
  })

  test('다른 매장 운영자는 이 매장의 게임을 볼 수도 조작할 수도 없다', async () => {
    const other = await makeStore(await adminClient(), 'other')
    const b = await newPage(browser)
    try {
      await signIn(b.page, 'store', other.loginId, other.password)
      await b.page.getByTestId('store-name').waitFor()
      await b.page.goto(appUrl('/store/tournaments'))
      await b.page.getByRole('heading', { level: 1 }).first().waitFor()
      await b.page.waitForTimeout(800)
      expect(await b.page.getByTestId('tournament-row').count()).toBe(0)
      expect(await b.page.getByText(GAME).count()).toBe(0)

      await b.page.goto(appUrl(`/store/clocks/${clockId}`))
      await b.page.getByText('클락을 찾을 수 없습니다').waitFor()
      expect(await b.page.locator('[data-testid^="cmd-"]').count()).toBe(0)
    } finally {
      await b.context.close()
    }
  })

  test('매장·계정 설정: 매장 이름을 바꾸면 손님 화면에 반영되고, 비밀번호 변경은 지금 비밀번호를 확인한다', async () => {
    const page = op.page
    const renamed = `${S.name} 본점`
    await page.goto(appUrl('/store/settings'))
    await page.getByTestId('storage-usage').waitFor()
    await page.locator('input[name="store_name"]').fill(renamed)
    await page.getByTestId('store-save').click()
    await toast(page, '매장 정보를 저장했습니다')
    expect(await page.getByTestId('store-name').textContent()).toBe(renamed)
    await expect.poll(() => guest.page.getByTestId('store-card').filter({ hasText: renamed }).count(), { timeout: 8000 }).toBe(1)
    S.name = renamed

    const fields = page.locator('input[type="password"]')
    await fields.nth(0).fill('not-my-password')
    await fields.nth(1).fill('new-pass-98765')
    await fields.nth(2).fill('new-pass-98765')
    await page.getByTestId('password-save').click()
    await closeNotice(page, '지금 비밀번호가 맞지 않습니다')

    await fields.nth(0).fill(S.pw)
    await page.getByTestId('password-save').click()
    await toast(page, '비밀번호를 바꿨습니다')

    // 새 비밀번호로만 로그인된다
    const again = await newPage(browser)
    try {
      await signIn(again.page, 'store', S.id, S.pw)
      await again.page.getByRole('alert').filter({ hasText: '아이디 또는 비밀번호가 맞지 않습니다' }).waitFor()
      await again.page.locator('input[name="password"]').fill('new-pass-98765')
      await again.page.getByRole('button', { name: '로그인' }).click()
      await again.page.getByTestId('store-name').waitFor()
    } finally {
      await again.context.close()
    }
  })

  test('로그아웃하면 운영 화면이 닫히고, 화면 오류가 없었다', async () => {
    await op.page.getByRole('button', { name: '로그아웃' }).click()
    await op.page.getByRole('heading', { name: '매장 로그인' }).waitFor()
    await op.page.goto(appUrl('/store/clocks'))
    await op.page.getByRole('heading', { name: '매장 로그인' }).waitFor()

    const ignore = /WebSocket|ERR_INTERNET_DISCONNECTED|ERR_NETWORK|Failed to fetch/   // 일부러 네트워크를 끊은 구간
    expect(admin.errors).toEqual([])
    expect(guest.errors.filter((e) => !ignore.test(e))).toEqual([])
    // 운영 화면은 일부러 틀린 비밀번호를 넣은 안내만 남는다
    expect(op.errors.filter((e) => !/지금 비밀번호가 맞지 않습니다/.test(e))).toEqual([])
  })
})
