// 좌석 배치: 명단을 넣고 자리를 뽑고, 게임 중에 옮기고 탈락시키고 테이블을 줄인다. 손님은 공개된 좌석표에서 자기 자리를 찾는다.
import type { Browser, BrowserContext, Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { adminCall, adminClient, makeStore, rpc, type ApiStore } from '../api/helpers.ts'
import { appUrl, closeNotice, launch, lowContrast, newPage, overflowX, shot, signIn } from './helpers.ts'

type Win = { context: BrowserContext; page: Page; errors: string[] }
let browser: Browser
let a: ApiStore
let op: Win
let st: Win
let guest: Win
let clockId = ''
let tournamentId = ''
const tag = Math.random().toString(36).slice(2, 8)
const staffLogin = `seat${tag}`
const STAFF_PASSWORD = 'seat-staff-pass-1'
const confirmDialog = (page: Page, label: string) => page.getByRole('dialog').last().getByRole('button', { name: label, exact: true }).click()
const count = (page: Page, kind: 'waiting' | 'seated' | 'out') => page.getByTestId(`seat-count-${kind}`).textContent()
const tableCounts = async (page: Page) => (await page.getByTestId('seat-table-count').allTextContents()).map((t) => Number(t.split('/')[0]))
const chart = () => rpc<{ players: { id: string; name: string; status: string; table: number | null; seat: number | null }[]; public: boolean }>(a.c, 'seat_chart', { p_tournament_id: tournamentId })

beforeAll(async () => {
  browser = await launch()
  a = await makeStore(await adminClient(), 'seat')
  const made = await rpc(a.c, 'create_tournament', { p: { name: 'SEAT NIGHT', starting_chips: 20000 } })
  clockId = made.clock_id
  tournamentId = made.tournament_id
  expect(await adminCall(a.c, { action: 'staff_create', login_id: staffLogin, password: STAFF_PASSWORD, display_name: '좌석담당' })).toMatchObject({ ok: true })
  op = await newPage(browser)
  st = await newPage(browser, { width: 390, height: 800 })
  guest = await newPage(browser)
  await signIn(op.page, 'store', a.loginId, a.password)
  await op.page.getByTestId('store-name').waitFor()
})

afterAll(async () => {
  await browser?.close()
})

describe('좌석 배치', () => {
  test('테이블을 정하고 명단을 붙여 넣어 자리를 뽑는다', async () => {
    const page = op.page
    await page.goto(appUrl('/store/clocks'))
    await page.getByTestId('seat-link').first().click()
    await page.getByRole('heading', { name: '좌석 배치' }).waitFor()
    expect(await page.getByTestId('seat-hint').textContent()).toContain('먼저 테이블 수를 정해 주세요')
    expect(await page.getByTestId('seat-draw').isDisabled()).toBe(true)
    await shot(page, 'seats-empty')

    await page.getByTestId('seat-tables-input').fill('2')
    await page.getByTestId('seat-size-select').selectOption('6')
    await page.getByTestId('seat-setup-save').click()
    await expect.poll(() => page.getByTestId('seat-table').count(), { timeout: 8000 }).toBe(2)

    // 번호가 붙은 명단, 쉼표로 이어 쓴 명단도 그대로 붙여 넣는다
    await page.getByTestId('seat-names').fill('1. 알파\n2) 브라보\n찰리, 델타\n에코\n폭스트롯\n골프')
    expect(await page.getByTestId('seat-add').textContent()).toBe('7명 추가')
    await page.getByTestId('seat-add').click()
    await expect.poll(() => count(page, 'waiting'), { timeout: 8000 }).toBe('7')
    expect(await page.getByTestId('seat-waiting-player').count()).toBe(7)
    expect(await page.getByTestId('seat-names').inputValue()).toBe('')
    await shot(page, 'seats-waiting')

    await page.getByTestId('seat-draw').click()
    await expect.poll(() => count(page, 'seated'), { timeout: 8000 }).toBe('7')
    expect(await count(page, 'waiting')).toBe('0')
    // 사람이 적은 테이블부터 채우므로 4명·3명으로 나뉜다
    expect((await tableCounts(page)).sort()).toEqual([3, 4])
    expect(await page.getByTestId('seat-waiting').count()).toBe(0)
    expect(await overflowX(page)).toBeLessThanOrEqual(1)
    expect(await lowContrast(page)).toEqual([])
    await shot(page, 'seats-drawn')
  })

  test('탈락시키면 인원이 기울고, 균형 맞추기가 옮길 사람을 알려 준다', async () => {
    const page = op.page
    expect(await page.getByTestId('seat-balance').isDisabled()).toBe(true)
    const small = page.getByTestId('seat-table').filter({ has: page.getByText('3/6', { exact: true }) })
    await small.getByTestId('seat-out').first().click()
    await expect.poll(() => count(page, 'out'), { timeout: 8000 }).toBe('1')
    await page.getByTestId('seat-table').filter({ has: page.getByText('2/6', { exact: true }) }).getByTestId('seat-out').first().click()
    await expect.poll(() => count(page, 'out'), { timeout: 8000 }).toBe('2')
    expect((await tableCounts(page)).sort()).toEqual([1, 4])
    expect(await page.getByTestId('seat-hint').textContent()).toContain('인원 차이가 3명')

    await page.getByTestId('seat-balance').click()
    const moves = page.getByTestId('seat-moves')
    await moves.waitFor()
    expect(await moves.locator('li').count()).toBe(1)
    expect(await moves.textContent()).toMatch(/TABLE \d · \d번.*TABLE \d · \d번/)
    await shot(page, 'seats-moves')
    await page.getByTestId('seat-moves-close').click()
    expect((await tableCounts(page)).sort()).toEqual([2, 3])
    expect(await page.getByTestId('seat-balance').isDisabled()).toBe(true)
  })

  test('잘못 누른 탈락을 되돌리면 앉아 있던 자리로 돌아간다. 자리를 손으로 정할 때 이미 찬 자리는 고를 수 없다', async () => {
    const page = op.page
    // 방금 탈락시킨 사람: 자리가 그대로 비어 있으므로 되돌리면 같은 자리에 다시 앉는다
    const victim = (await chart()).players.find((p) => p.status === 'seated')!
    const seatRow = page.locator(`[data-testid="seat-table"][data-table="${victim.table}"] [data-testid="seat-row"][data-seat="${victim.seat}"]`)
    expect(await seatRow.textContent()).toContain(victim.name)
    await seatRow.getByTestId('seat-out').click()
    await expect.poll(() => count(page, 'out'), { timeout: 8000 }).toBe('3')
    expect(await seatRow.textContent()).toContain('빈 자리')
    const outList = page.getByTestId('seat-out-list')
    await outList.getByRole('button', { name: /탈락/ }).click()
    await outList.locator('li').filter({ hasText: victim.name }).getByTestId('seat-back').click()
    await expect.poll(() => count(page, 'out'), { timeout: 8000 }).toBe('2')
    await expect.poll(() => seatRow.textContent(), { timeout: 8000 }).toContain(victim.name)
    expect(await count(page, 'waiting')).toBe('0')

    // 자리에서 일어나 기다리는 사람의 자리를 손으로 정한다 (다른 화면에서 바꾼 것이 새로 고침 없이 보인다)
    expect((await rpc(a.c, 'seat_player', { p_player_id: victim.id, p_action: 'wait' })).ok).toBe(true)
    await expect.poll(() => count(page, 'waiting'), { timeout: 8000 }).toBe('1')
    await page.getByTestId('seat-waiting-player').getByRole('button', { name: '자리 정하기' }).click()
    const dialog = page.getByRole('dialog')
    const tableNo = Number(await dialog.getByTestId('seat-move-table').inputValue())
    // 고를 수 있는 자리는 빈 자리뿐이다
    const taken = (await chart()).players.filter((p) => p.status === 'seated' && p.table === tableNo).map((p) => String(p.seat))
    const options = await dialog.getByTestId('seat-move-seat').locator('option').evaluateAll((els) => els.map((el) => (el as unknown as { value: string }).value))
    expect(options[0]).toBe('0')
    expect(options.slice(1).some((v) => taken.includes(v))).toBe(false)
    expect(options.length - 1).toBe(6 - taken.length)
    const seatNo = options[1]
    await dialog.getByTestId('seat-move-seat').selectOption(seatNo)
    await dialog.getByTestId('seat-move-save').click()
    await expect.poll(() => count(page, 'waiting'), { timeout: 8000 }).toBe('0')
    expect(await count(page, 'seated')).toBe('5')
    const row = page.locator(`[data-testid="seat-table"][data-table="${tableNo}"] [data-testid="seat-row"][data-seat="${seatNo}"]`)
    expect(await row.textContent()).toContain(victim.name)

    // 앞에서 탈락시킨 사람도 되돌린다. 앉아 있던 자리에 다른 사람이 있으면 대기로 가므로 그때는 자리를 뽑는다
    await outList.getByTestId('seat-back').first().click()
    await expect.poll(() => count(page, 'out'), { timeout: 8000 }).toBe('1')
    if ((await count(page, 'waiting')) === '1') await page.getByTestId('seat-draw').click()
    await expect.poll(() => count(page, 'seated'), { timeout: 8000 }).toBe('6')
    expect(await count(page, 'waiting')).toBe('0')
  })

  test('테이블을 닫으면 앉아 있던 사람을 옮기고, 자리가 모자라면 까닭을 알려 준다', async () => {
    const page = op.page
    await page.locator('[data-testid="seat-table"][data-table="2"]').getByTestId('seat-table-close').click()
    await page.getByRole('dialog').last().getByText('다른 테이블의 빈 자리로 옮깁니다').waitFor()
    await confirmDialog(page, '테이블 닫기')
    const moves = page.getByTestId('seat-moves')
    await moves.waitFor()
    const moved = await moves.locator('li').count()
    expect(moved).toBeGreaterThanOrEqual(2)
    expect(await moves.textContent()).toContain('TABLE 1')
    await page.getByTestId('seat-moves-close').click()
    const closed = page.locator('[data-testid="seat-table"][data-table="2"]')
    expect(await closed.textContent()).toContain('닫음')
    expect(await page.locator('[data-testid="seat-table"][data-table="1"]').getByTestId('seat-table-count').textContent()).toBe('6/6')
    await shot(page, 'seats-closed')

    // 열린 테이블이 꽉 찼는데 사람을 더 넣으면: 뽑기 전에 알려 주고, 눌러도 아무도 앉지 않는다
    await page.getByTestId('seat-names').fill('호텔\n인디아')
    await page.getByTestId('seat-add').click()
    await expect.poll(() => count(page, 'waiting'), { timeout: 8000 }).toBe('2')
    expect(await page.getByTestId('seat-hint').textContent()).toContain('자리가 모자랍니다')
    await page.getByTestId('seat-draw').click()
    await closeNotice(page, '자리가 모자랍니다')
    expect(await count(page, 'seated')).toBe('6')

    // 다시 열면 앉힐 수 있다
    await closed.getByTestId('seat-table-open').click()
    await expect.poll(() => closed.getByTestId('seat-table-close').count(), { timeout: 8000 }).toBe(1)
    await page.getByTestId('seat-draw').click()
    await expect.poll(() => count(page, 'seated'), { timeout: 8000 }).toBe('8')
    expect((await tableCounts(page)).sort()).toEqual([2, 6])

    // 사람이 앉아 있는 테이블은 수를 줄여 없앨 수 없다
    await page.getByTestId('seat-tables-input').fill('1')
    await page.getByTestId('seat-setup-save').click()
    await closeNotice(page, '사람이 앉아 있는 테이블이나 자리는 없앨 수 없습니다')
    await page.getByTestId('seat-tables-input').fill('2')
    await page.getByTestId('seat-balance').click()
    await page.getByTestId('seat-moves').waitFor()
    const shown = await page.getByTestId('seat-moves').textContent()
    await page.getByTestId('seat-moves-close').click()
    expect(await tableCounts(page)).toEqual([4, 4])

    // 창을 닫은 뒤에도 마지막 이동을 다시 볼 수 있다 (누가 언제 했는지와 함께)
    await page.getByTestId('seat-last-moves').click()
    const again = page.getByRole('dialog')
    await again.getByTestId('seat-moves').waitFor()
    expect(await again.getByTestId('seat-moves').textContent()).toBe(shown)
    expect(await again.textContent()).toContain('균형 맞추기')
    await page.getByTestId('seat-moves-close').click()
  })

  test('손님 좌석표는 매장이 공개를 켰을 때만 보이고, 앉은 사람만 나온다', async () => {
    const page = guest.page
    await page.goto(appUrl(`/seats/${tournamentId}`))
    await page.getByText('좌석표가 공개되지 않았습니다').waitFor()
    // 공개 전에는 게임 정보 창에도 링크가 없다
    await page.goto(appUrl(`/c/${clockId}`))
    await page.getByTestId('game-info-open').click()
    await page.getByTestId('game-info').waitFor()
    expect(await page.getByTestId('info-seats').count()).toBe(0)

    await op.page.getByTestId('seat-public').getByText('손님에게 좌석표 공개').click()
    await op.page.getByRole('button', { name: '손님용 좌석표 열기' }).waitFor({ timeout: 8000 })
    await shot(op.page, 'seats-public-on')

    await page.reload()
    await page.getByTestId('game-info-open').click()
    await page.getByTestId('info-seats').click()
    await page.getByTestId('guest-seats').waitFor()
    expect(await page.getByRole('heading', { level: 1 }).textContent()).toContain('SEAT NIGHT')
    expect(await page.getByTestId('guest-seat-table').count()).toBe(2)

    const now = await chart()
    const seated = now.players.filter((p) => p.status === 'seated')
    const gone = now.players.filter((p) => p.status === 'out')
    expect(gone.length).toBe(1)
    const body = (await page.getByTestId('guest-seats').textContent()) ?? ''
    for (const p of seated) expect(body, p.name).toContain(p.name)
    // 탈락한 사람의 이름은 내려오지 않는다
    expect(body).not.toContain(gone[0].name)
    const raw = await rpc<{ players: Record<string, unknown>[] }>(a.c, 'public_seats', { p_tournament_id: tournamentId })
    expect(Object.keys(raw.players[0]).sort()).toEqual(['name', 'seat', 'table'])

    // 내 자리 찾기
    const me = seated[0]
    await page.getByTestId('guest-seat-search').fill(me.name.slice(0, 2).toUpperCase())
    const found = page.getByTestId('guest-seat-found')
    await found.waitFor()
    expect(await found.textContent()).toContain(`TABLE ${me.table} · ${me.seat}번`)
    await page.getByTestId('guest-seat-search').fill('없는사람')
    await found.getByText('이 이름으로 앉은 사람이 없습니다').waitFor()
    await page.getByTestId('guest-seat-search').fill(me.name)
    expect(await overflowX(page)).toBeLessThanOrEqual(1)
    expect(await lowContrast(page)).toEqual([])
    await shot(page, 'seats-guest')

    // 게임 중에 자리가 바뀌면 손님 화면도 따라간다 (화면이 다시 보일 때와 15초마다 새로 읽는다)
    const res = await rpc(a.c, 'seat_player', { p_player_id: me.id, p_action: 'out' })
    expect(res.ok).toBe(true)
    await page.evaluate(`document.dispatchEvent(new Event('visibilitychange'))`)
    await found.getByText('이 이름으로 앉은 사람이 없습니다').waitFor({ timeout: 8000 })

    // 휴대폰 폭 · 밝은 화면
    const phone = await newPage(browser, { width: 390, height: 800 }, 'light')
    await phone.page.goto(appUrl(`/seats/${tournamentId}`))
    await phone.page.getByTestId('guest-seats').waitFor()
    await phone.page.getByTestId('guest-seat-search').fill(seated[1].name)
    await phone.page.getByTestId('guest-seat-found').getByText(`TABLE ${seated[1].table} · ${seated[1].seat}번`).waitFor()
    expect(await overflowX(phone.page)).toBeLessThanOrEqual(1)
    expect(await lowContrast(phone.page)).toEqual([])
    await shot(phone.page, 'seats-guest-phone-light')
    expect(phone.errors).toEqual([])
    await phone.context.close()

    // 공개를 끄면 바로 닫힌다
    await op.page.getByTestId('seat-public').getByText('손님에게 좌석표 공개').click()
    await expect.poll(async () => (await chart()).public, { timeout: 8000 }).toBe(false)
    await page.reload()
    await page.getByText('좌석표가 공개되지 않았습니다').waitFor()
  })

  test('직원도 좌석을 다루지만 공개 설정과 모두 지우기는 없다. 다른 화면에 바로 반영된다', async () => {
    const page = st.page
    await signIn(page, 'store', staffLogin, STAFF_PASSWORD)
    await page.getByTestId('store-name').waitFor()
    await page.goto(appUrl(`/store/clocks/${clockId}`))
    await page.getByTestId('control-seats').click()
    await page.getByRole('heading', { name: '좌석 배치' }).waitFor()
    await expect.poll(() => count(page, 'seated'), { timeout: 8000 }).toBe('7')
    expect(await page.getByTestId('seat-public').count()).toBe(0)
    expect(await page.getByTestId('seat-clear').count()).toBe(0)
    expect(await page.getByTestId('seat-redraw').count()).toBe(0)
    expect(await page.getByTestId('seat-draw').count()).toBe(1)
    // 다른 사람이 한 마지막 이동도 다시 볼 수 있다
    expect(await page.getByTestId('seat-last-moves').count()).toBe(1)
    // 휴대폰 폭에서도 넘치지 않는다
    expect(await overflowX(page)).toBeLessThanOrEqual(1)
    expect(await lowContrast(page)).toEqual([])
    await shot(page, 'seats-staff-phone')

    // 직원이 탈락을 누르면 운영자 화면이 새로 고침 없이 따라온다
    await page.getByTestId('seat-out').first().click()
    await expect.poll(() => count(page, 'seated'), { timeout: 8000 }).toBe('6')
    await expect.poll(() => count(op.page, 'seated'), { timeout: 8000 }).toBe('6')
    expect(await count(op.page, 'out')).toBe('3')

    // 서버도 직원의 공개 설정·모두 지우기를 거절한다
    const client = (await import('../api/helpers.ts')).login
    const s = await client(staffLogin, STAFF_PASSWORD)
    await expect(rpc(s, 'seat_set_public', { p_tournament_id: tournamentId, p_public: true })).rejects.toThrow(/store operator required/)
    await expect(rpc(s, 'seat_clear', { p_tournament_id: tournamentId })).rejects.toThrow(/store operator required/)
    expect(await rpc(s, 'seat_draw', { p_tournament_id: tournamentId, p_all: true })).toEqual({ ok: false, error: 'forbidden' })
    expect((await chart()).public).toBe(false)
  })

  test('전체 다시 뽑기와 모두 지우기는 확인을 받는다', async () => {
    const page = op.page
    await page.getByTestId('seat-redraw').click()
    await page.getByRole('dialog').last().getByText('모두의 자리가 바뀝니다').waitFor()
    await confirmDialog(page, '전체 다시 뽑기')
    // 다시 뽑으면 열린 테이블에 고르게 나뉜다 (뽑기 전에는 2명·4명이었다)
    await expect.poll(async () => (await tableCounts(page)).sort(), { timeout: 8000 }).toEqual([3, 3])
    expect((await chart()).players.filter((p) => p.status === 'seated').length).toBe(6)

    await page.getByTestId('seat-clear').click()
    await page.getByRole('dialog').last().getByText('되돌릴 수 없습니다').waitFor()
    await confirmDialog(page, '모두 지우기')
    await page.getByText('참가자가 없습니다').waitFor({ timeout: 8000 })
    expect(await count(page, 'seated')).toBe('0')
    // 테이블 설정은 남는다
    expect(await page.getByTestId('seat-table').count()).toBe(2)
    await shot(page, 'seats-cleared')
    // 자리 부족과 테이블 줄이기 거절은 일부러 낸 것이다 (화면이 안내 창을 띄우면서 콘솔에도 남긴다)
    expect([...op.errors, ...st.errors, ...guest.errors].filter((e) => !/자리가 모자랍니다|없앨 수 없습니다/.test(e))).toEqual([])
  })
})
