// 티켓: 관리자가 매장 앞으로 발부하고, 매장은 닉네임으로 회원을 찾아 참가를 등록하고, 회원을 골라 티켓을 보낸다(상금도 같은 기능). 관리자는 유통 기록을 본다.
import type { Browser, BrowserContext, Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { adminCall, adminClient, login, makeStore, rpc, type ApiStore } from '../api/helpers.ts'
import { appUrl, closeNotice, launch, lowContrast, newPage, overflowX, shot, signIn } from './helpers.ts'

type Win = { context: BrowserContext; page: Page; errors: string[] }
let browser: Browser
let a: ApiStore
let ad: Win
let op: Win
let st: Win
let guest: Win
let clockId = ''
let tournamentId = ''
const tag = Math.random().toString(36).slice(2, 8)
const staffLogin = `tk${tag}`
const STAFF_PASSWORD = 'ticket-staff-pass-1'
const confirmDialog = (page: Page, label: string) => page.getByRole('dialog').last().getByRole('button', { name: label, exact: true }).click()
const text = (page: Page, id: string) => page.getByTestId(id).first().textContent()
const member = (page: Page, name: string) => page.locator(`[data-testid="ticket-member"][data-name="${name}"]`)
const entry = (page: Page, name: string) => page.locator(`[data-testid="ticket-entry"][data-name="${name}"]`)
const storeRow = (page: Page) => page.locator(`[data-testid="admin-ticket-store"][data-slug="${a.slug}"]`)
const find = async (page: Page, query: string) => {
  await page.getByTestId('ticket-find').fill(query)
}

beforeAll(async () => {
  browser = await launch()
  a = await makeStore(await adminClient(), 'tk')
  const made = await rpc(a.c, 'create_tournament', { p: { name: 'TICKET NIGHT', starting_chips: 20000, is_public: true } })
  clockId = made.clock_id
  tournamentId = made.tournament_id
  expect(await adminCall(a.c, { action: 'staff_create', login_id: staffLogin, password: STAFF_PASSWORD, display_name: '등록담당' })).toMatchObject({ ok: true })
  ad = await newPage(browser)
  op = await newPage(browser)
  st = await newPage(browser, { width: 390, height: 800 })
  guest = await newPage(browser, { width: 390, height: 800 }, 'light')
  await signIn(ad.page, 'admin', 'admin', 'admin-pass-1234')
  await ad.page.getByRole('link', { name: '티켓', exact: true }).waitFor()
  await signIn(op.page, 'store', a.loginId, a.password)
  await op.page.getByTestId('store-name').waitFor()
})

afterAll(async () => {
  await browser?.close()
})

describe('티켓', () => {
  test('발부 전에는 재고가 없어 참가를 받을 수 없다', async () => {
    const page = op.page
    await page.goto(appUrl('/store/clocks'))
    await page.getByTestId('ticket-link').first().click()
    await page.getByRole('heading', { name: '참가 등록' }).waitFor()
    await page.getByTestId('ticket-off').waitFor()
    await shot(page, 'tickets-off')

    await page.getByTestId('ticket-cost-input').fill('2')
    await page.getByTestId('ticket-cost-save').click()
    await expect.poll(() => text(page, 'ticket-cost'), { timeout: 8000 }).toBe('2')
    expect(await text(page, 'ticket-stock')).toBe('0')
    expect(await text(page, 'ticket-hint')).toContain('매장 재고가 모자랍니다')
    expect(await page.getByTestId('ticket-enter-anon').isDisabled()).toBe(true)
    await find(page, '포커왕')
    await page.getByTestId('ticket-add-enter').waitFor({ timeout: 8000 })
    expect(await page.getByTestId('ticket-add-enter').isDisabled()).toBe(true)
  })

  test('관리자가 매장 앞으로 발부하면 매장 화면에 바로 보인다', async () => {
    const page = ad.page
    await page.getByRole('link', { name: '티켓', exact: true }).click()
    await page.getByRole('heading', { name: '티켓', level: 1 }).waitFor()
    await storeRow(page).waitFor({ timeout: 8000 })
    expect(await storeRow(page).getByTestId('admin-ticket-stock').textContent()).toBe('0')
    expect(await storeRow(page).getByTestId('admin-ticket-revoke').isDisabled()).toBe(true)

    await storeRow(page).getByTestId('admin-ticket-issue').click()
    const dialog = page.getByRole('dialog')
    expect(await dialog.getByTestId('admin-ticket-submit').isDisabled()).toBe(true)
    await dialog.getByTestId('admin-ticket-count').fill('20')
    await dialog.getByTestId('admin-ticket-memo').fill('첫 발부')
    await dialog.getByTestId('admin-ticket-submit').click()
    await expect.poll(() => storeRow(page).getByTestId('admin-ticket-stock').textContent(), { timeout: 8000 }).toBe('20')
    const first = page.getByTestId('admin-ledger-row').first()
    await expect.poll(() => first.getAttribute('data-kind'), { timeout: 8000 }).toBe('issue')
    expect(await first.textContent()).toContain('첫 발부')
    expect(await first.textContent()).toContain('+20')

    // 매장 화면은 새로 고치지 않아도 재고가 따라온다
    await expect.poll(() => text(op.page, 'ticket-stock'), { timeout: 8000 }).toBe('20')
    await expect.poll(() => text(op.page, 'ticket-hint'), { timeout: 8000 }).toContain('카운터 참가는 매장 재고에서')
  })

  test('닉네임을 적어 새 회원으로 추가하면서 참가시키고, 다음부터는 찾아서 누른다', async () => {
    const page = op.page
    // 앞에서 적어 둔 "포커왕": 없는 이름이라 새 회원으로 추가하는 줄이 보인다
    await expect.poll(() => page.getByTestId('ticket-add-enter').isDisabled(), { timeout: 8000 }).toBe(false)
    expect(await page.getByTestId('ticket-add-enter').textContent()).toContain('포커왕')
    await page.getByTestId('ticket-add-enter').click()
    await expect.poll(() => text(page, 'ticket-entries'), { timeout: 8000 }).toBe('1')
    expect(await text(page, 'ticket-stock')).toBe('18')
    // 다음 손님을 바로 찾을 수 있게 입력 칸이 비워진다
    expect(await page.getByTestId('ticket-find').inputValue()).toBe('')
    expect(await entry(page, '포커왕').count()).toBe(1)

    // 비회원 참가
    await page.getByTestId('ticket-enter-anon').click()
    await expect.poll(() => text(page, 'ticket-entries'), { timeout: 8000 }).toBe('2')
    expect(await text(page, 'ticket-stock')).toBe('16')

    // 띄어쓰기·대소문자가 달라도 같은 회원을 찾는다. 이미 참가한 회원은 한 번 더 묻는다
    await find(page, '포 커')
    await member(page, '포커왕').waitFor({ timeout: 8000 })
    expect(await member(page, '포커왕').textContent()).toContain('참가 1회')
    expect(await member(page, '포커왕').getByTestId('ticket-enter-own').count()).toBe(0)
    await member(page, '포커왕').getByTestId('ticket-enter-counter').click()
    await page.getByRole('dialog').last().getByText('이미 참가했습니다').waitFor()
    await confirmDialog(page, '한 번 더 참가')
    await expect.poll(() => text(page, 'ticket-entries'), { timeout: 8000 }).toBe('3')
    expect(await text(page, 'ticket-stock')).toBe('14')
    expect(await text(page, 'ticket-active-count')).toBe('3')

    // 클락 화면의 엔트리도 함께 올랐다 (인원 집계가 자동으로 된다)
    const clocks = await rpc<{ id: string; entries: number }[]>(a.c, 'store_clocks', {})
    expect(clocks.find((c) => c.id === clockId)?.entries).toBe(3)
    expect(await overflowX(page)).toBeLessThanOrEqual(1)
    expect(await lowContrast(page)).toEqual([])
    await shot(page, 'tickets-desk')
  })

  test('운영자가 참가자 줄에서 상금을 보낸다. 매장 재고를 넘길 수 없다', async () => {
    const page = op.page
    await entry(page, '포커왕').first().getByTestId('ticket-prize').click()
    const dialog = page.getByRole('dialog')
    await dialog.getByText('포커왕 님에게 상금 보내기').waitFor()
    await dialog.getByText('매장 재고 14장').waitFor()
    await dialog.getByTestId('ticket-prize-count').fill('15')
    expect(await dialog.getByTestId('ticket-prize-save').isDisabled()).toBe(true)
    await dialog.getByTestId('ticket-prize-count').fill('3')
    await shot(page, 'tickets-prize')
    await dialog.getByTestId('ticket-prize-save').click()
    await expect.poll(() => text(page, 'ticket-prize-given'), { timeout: 8000 }).toBe('3')
    expect(await text(page, 'ticket-stock')).toBe('11')
    expect(await page.getByTestId('ticket-prize-row').count()).toBe(1)
    // 비회원 참가에는 상금 버튼이 없고 회원 잇기가 있다
    expect(await entry(page, '').getByTestId('ticket-prize').count()).toBe(0)
    expect(await entry(page, '').getByTestId('ticket-link').count()).toBe(1)

    // 받은 티켓으로 다시 참가한다: 매장 재고는 그대로고 회원의 티켓이 준다
    await find(page, '포커왕')
    await expect.poll(() => member(page, '포커왕').getByTestId('ticket-member-balance').textContent(), { timeout: 8000 }).toBe('3')
    await member(page, '포커왕').getByTestId('ticket-enter-own').click()
    await confirmDialog(page, '한 번 더 참가')
    await expect.poll(() => text(page, 'ticket-entries'), { timeout: 8000 }).toBe('4')
    expect(await text(page, 'ticket-stock')).toBe('11')
    await find(page, '포커왕')
    await expect.poll(() => member(page, '포커왕').getByTestId('ticket-member-balance').textContent(), { timeout: 8000 }).toBe('1')
    // 1장으로는 2장짜리 참가를 할 수 없어 보유 티켓 버튼이 사라진다
    expect(await member(page, '포커왕').getByTestId('ticket-enter-own').count()).toBe(0)
    await find(page, '')
  })

  test('비회원 참가에 회원을 이으면 그 줄에서 상금을 보낼 수 있다', async () => {
    const page = op.page
    await entry(page, '').getByTestId('ticket-link').click()
    const dialog = page.getByRole('dialog')
    await dialog.getByTestId('ticket-find').fill('브라보')
    await dialog.getByTestId('ticket-link-add').click()
    await expect.poll(() => entry(page, '브라보').count(), { timeout: 8000 }).toBe(1)
    expect(await entry(page, '').count()).toBe(0)
    expect(await entry(page, '브라보').getByTestId('ticket-prize').count()).toBe(1)
  })

  test('직원은 참가 등록과 카운터 참가 취소만 한다 (폰 화면)', async () => {
    const page = st.page
    await signIn(page, 'store', staffLogin, STAFF_PASSWORD)
    await page.getByTestId('store-name').waitFor()
    await page.goto(appUrl(`/store/tickets/${tournamentId}`))
    await page.getByTestId('ticket-register').waitFor({ timeout: 8000 })
    expect(await page.getByTestId('ticket-prize').count()).toBe(0)
    expect(await page.getByTestId('ticket-prize-cancel').count()).toBe(0)
    expect(await page.getByTestId('ticket-cost-input').count()).toBe(0)
    expect(await page.getByTestId('ticket-prize-list').textContent()).toContain('상금 보내기는 운영자가 합니다')

    await find(page, '찰리')
    await page.getByTestId('ticket-add-enter').click()
    await expect.poll(() => text(page, 'ticket-entries'), { timeout: 8000 }).toBe('5')
    // 회원의 티켓을 쓴 참가에는 취소 버튼이 없다 (취소하면 회원에게 티켓이 돌아가므로 운영자만 한다)
    const own = page.getByTestId('ticket-entry').filter({ hasText: '보유 티켓' })
    expect(await own.count()).toBe(1)
    expect(await own.getByTestId('ticket-entry-cancel').count()).toBe(0)
    expect(await entry(page, '찰리').getByTestId('ticket-entry-cancel').count()).toBe(1)
    expect(await overflowX(page)).toBeLessThanOrEqual(1)
    expect(await lowContrast(page)).toEqual([])
    await shot(page, 'tickets-staff-phone')

    await entry(page, '찰리').getByTestId('ticket-entry-cancel').click()
    await page.getByRole('dialog').last().getByText('매장 재고로 돌아가고').waitFor()
    await confirmDialog(page, '참가 취소')
    await expect.poll(() => text(page, 'ticket-entries'), { timeout: 8000 }).toBe('4')
    expect(await entry(page, '찰리').count()).toBe(0)
    await page.getByTestId('ticket-canceled-toggle').click()
    expect(await page.getByTestId('ticket-entry-list').textContent()).toContain('등록담당')

    // 직원의 회원·재고 화면에는 보내기와 고치기 버튼이 없다
    await page.goto(appUrl('/store/tickets'))
    await page.locator('[data-testid="tickets-member"][data-name="포커왕"]').waitFor({ timeout: 8000 })
    expect(await page.getByTestId('tickets-member-send').count()).toBe(0)
    expect(await page.getByTestId('tickets-member-edit').count()).toBe(0)

    // 서버도 직원의 티켓 보내기(상금 포함)·티켓 수 변경·회원의 티켓이 돌아가는 취소를 거절한다
    const s = await login(staffLogin, STAFF_PASSWORD)
    const desk = await rpc<{ list: { id: string; member_id: string | null; source: string; canceled: boolean }[]; prizes: { id: string }[] }>(s, 'ticket_desk', { p_tournament_id: tournamentId })
    const ownEntry = desk.list.find((e) => e.source === 'member' && !e.canceled)!
    await expect(rpc(s, 'ticket_send', { p_member_id: ownEntry.member_id, p_count: 1, p_tournament_id: tournamentId })).rejects.toThrow(/store operator required/)
    await expect(rpc(s, 'ticket_send', { p_member_id: ownEntry.member_id, p_count: 1 })).rejects.toThrow(/store operator required/)
    await expect(rpc(s, 'ticket_send_cancel', { p_send_id: desk.prizes[0].id })).rejects.toThrow(/store operator required/)
    await expect(rpc(s, 'ticket_setup', { p_tournament_id: tournamentId, p_cost: 0 })).rejects.toThrow(/store operator required/)
    expect(await rpc(s, 'ticket_entry_cancel', { p_entry_id: ownEntry.id })).toEqual({ ok: false, error: 'forbidden' })
  })

  test('회원 화면: 재고와 회원을 보고, 운영자는 이름을 고치고 회원을 골라 티켓을 보낸다', async () => {
    const page = op.page
    await page.getByRole('link', { name: '회원·재고' }).click()
    await page.getByRole('heading', { name: '티켓', level: 1 }).waitFor()
    await expect.poll(() => text(page, 'tickets-stock'), { timeout: 8000 }).toBe('11장')
    expect(await text(page, 'tickets-held')).toBe('1장')
    expect(await text(page, 'tickets-total')).toBe('3명')
    expect(await page.getByTestId('tickets-games').textContent()).toContain('참가 2장')

    // 같은 이름은 또 만들 수 없다
    await page.getByTestId('tickets-new-name').fill('포커 왕')
    await page.getByTestId('tickets-new-add').click()
    await closeNotice(page, '같은 이름의 회원이 이미 있습니다')

    await page.getByTestId('tickets-find').fill('찰리')
    const row = page.locator('[data-testid="tickets-member"][data-name="찰리"]')
    await row.waitFor({ timeout: 8000 })
    await row.getByTestId('tickets-member-edit').click()
    const dialog = page.getByRole('dialog')
    await dialog.getByTestId('ticket-member-name').fill('찰리2')
    await dialog.getByTestId('ticket-member-memo').fill('뒷자리 5678')
    await dialog.getByTestId('ticket-member-save').click()
    await page.getByTestId('tickets-find').fill('5678')
    await page.locator('[data-testid="tickets-member"][data-name="찰리2"]').waitFor({ timeout: 8000 })
    await page.getByTestId('tickets-find').fill('')
    await expect.poll(() => page.getByTestId('tickets-member').count(), { timeout: 8000 }).toBe(3)

    // 회원을 골라 티켓을 보낸다: 매장 재고에서 나가고, 재고보다 많이는 보낼 수 없다
    const bravo = page.locator('[data-testid="tickets-member"][data-name="브라보"]')
    expect(await page.getByTestId('tickets-sends').count()).toBe(0)
    await bravo.getByTestId('tickets-member-send').click()
    await dialog.getByText('브라보 님에게 티켓 보내기').waitFor()
    await dialog.getByTestId('ticket-send-count').fill('12')
    expect(await dialog.getByTestId('ticket-send-save').isDisabled()).toBe(true)
    await dialog.getByTestId('ticket-send-count').fill('2')
    await dialog.getByTestId('ticket-send-memo').fill('이벤트 당첨')
    await shot(page, 'tickets-send')
    await dialog.getByTestId('ticket-send-save').click()
    await expect.poll(() => bravo.getByTestId('tickets-member-balance').textContent(), { timeout: 8000 }).toBe('2장')
    await expect.poll(() => text(page, 'tickets-stock'), { timeout: 8000 }).toBe('9장')
    expect(await text(page, 'tickets-held')).toBe('3장')
    const sent = page.getByTestId('tickets-send-row')
    await expect.poll(() => sent.count(), { timeout: 8000 }).toBe(1)
    expect(await sent.first().textContent()).toContain('이벤트 당첨')

    // 잘못 보낸 것은 취소하면 재고로 돌아온다
    await bravo.getByTestId('tickets-member-send').click()
    await dialog.getByTestId('ticket-send-save').click()
    await expect.poll(() => sent.count(), { timeout: 8000 }).toBe(2)
    await expect.poll(() => text(page, 'tickets-stock'), { timeout: 8000 }).toBe('8장')
    await sent.first().getByTestId('tickets-send-cancel').click()
    await page.getByRole('dialog').last().getByText('매장 재고로 돌아갑니다').waitFor()
    await confirmDialog(page, '보내기 취소')
    await expect.poll(() => text(page, 'tickets-stock'), { timeout: 8000 }).toBe('9장')
    await expect.poll(() => page.getByTestId('tickets-send-cancel').count(), { timeout: 8000 }).toBe(1)
    expect(await bravo.getByTestId('tickets-member-balance').textContent()).toBe('2장')
    expect(await overflowX(page)).toBeLessThanOrEqual(1)
    expect(await lowContrast(page)).toEqual([])
    await shot(page, 'tickets-members')
  })

  test('관리자는 티켓이 어디로 움직였는지 본다', async () => {
    const page = ad.page
    await page.reload()
    await storeRow(page).waitFor({ timeout: 8000 })
    expect(await storeRow(page).getByTestId('admin-ticket-stock').textContent()).toBe('9')
    expect(await storeRow(page).getByTestId('admin-ticket-held').textContent()).toBe('3')
    expect(await storeRow(page).getByTestId('admin-ticket-used').textContent()).toBe('8')
    // 회원에게 보낸 티켓: 상금 3장 · 게임 없이 2장
    expect((await storeRow(page).getByTestId('admin-ticket-given').textContent())?.replace(/\s+/g, ' ').trim()).toBe('3장 · 2장')
    expect(await page.getByTestId('admin-ticket-broken').count()).toBe(0)

    await storeRow(page).getByTestId('admin-ticket-view').click()
    await page.getByTestId('admin-ticket-members').waitFor({ timeout: 8000 })
    const kinds = async () => page.getByTestId('admin-ledger-row').evaluateAll((els) => els.map((el) => el.getAttribute('data-kind')))
    await expect.poll(async () => (await kinds()).length, { timeout: 8000 }).toBe(13)
    const all = await kinds()
    for (const kind of ['issue', 'entry_stock', 'entry_member', 'prize', 'link', 'cancel_stock', 'rename', 'send', 'send_cancel']) expect(all, kind).toContain(kind)
    expect(all.slice(0, 3)).toEqual(['send_cancel', 'send', 'send'])
    expect(await page.getByTestId('admin-ledger-rows').textContent()).toContain('이벤트 당첨')
    expect(await page.getByTestId('admin-ledger-rows').textContent()).toContain('찰리 → 찰리2')
    expect(await page.getByTestId('admin-ledger-rows').textContent()).toContain('직원 등록담당')

    // 한 회원의 경로만: 카운터 참가 2번 → 상금 3장 → 보유 티켓 참가
    await page.getByTestId('admin-ticket-member').filter({ hasText: '포커왕' }).click()
    await page.getByTestId('admin-ledger-member').waitFor()
    await expect.poll(kinds, { timeout: 8000 }).toEqual(['entry_member', 'prize', 'entry_stock', 'entry_stock'])
    expect(await page.getByTestId('admin-ticket-member').filter({ hasText: '포커왕' }).textContent()).toContain('상금 3장 · 받음 0장 · 씀 2장')
    expect(await page.getByTestId('admin-ticket-member').filter({ hasText: '브라보' }).textContent()).toContain('상금 0장 · 받음 2장 · 씀 0장')
    expect(await overflowX(page)).toBeLessThanOrEqual(1)
    expect(await lowContrast(page)).toEqual([])
    await shot(page, 'tickets-admin')

    // 종류로 거른다
    await page.getByTestId('admin-ledger-kind').selectOption('prize')
    await expect.poll(kinds, { timeout: 8000 }).toEqual(['prize'])
    await page.getByTestId('admin-ledger-kind').selectOption('')

    // 게임 없이 보낸 것만: 브라보에게 간 2장과 취소한 1장
    await page.getByTestId('admin-ledger-member').getByRole('button', { name: '해제' }).click()
    await page.getByTestId('admin-ledger-kind').selectOption('send')
    await expect.poll(kinds, { timeout: 8000 }).toEqual(['send', 'send'])
    await page.getByTestId('admin-ledger-kind').selectOption('')

    // 재고보다 많이는 회수할 수 없다
    await storeRow(page).getByTestId('admin-ticket-revoke').click()
    await page.getByRole('dialog').getByTestId('admin-ticket-count').fill('10')
    expect(await page.getByRole('dialog').getByTestId('admin-ticket-submit').isDisabled()).toBe(true)
    await page.getByRole('dialog').getByTestId('admin-ticket-count').fill('3')
    await page.getByRole('dialog').getByTestId('admin-ticket-submit').click()
    await expect.poll(() => storeRow(page).getByTestId('admin-ticket-stock').textContent(), { timeout: 8000 }).toBe('6')
  })

  test('회원이 이미 쓴 상금은 취소되지 않는다. 티켓을 꺼도 등록한 참가와 상금은 남는다', async () => {
    const page = op.page
    await page.goto(appUrl(`/store/tickets/${tournamentId}`))
    await page.getByTestId('ticket-register').waitFor({ timeout: 8000 })
    await expect.poll(() => text(page, 'ticket-stock'), { timeout: 8000 }).toBe('6')
    await entry(page, '브라보').getByTestId('ticket-entry-cancel').click()
    await confirmDialog(page, '참가 취소')
    await expect.poll(() => text(page, 'ticket-entries'), { timeout: 8000 }).toBe('3')
    expect(await text(page, 'ticket-stock')).toBe('8')

    // 포커왕은 상금 3장 가운데 2장을 참가에 썼다: 3장짜리 상금은 취소할 수 없다
    await page.getByTestId('ticket-prize-cancel').click()
    await confirmDialog(page, '상금 취소')
    await closeNotice(page, '이미 써서 취소할 수 없습니다')
    expect(await text(page, 'ticket-prize-given')).toBe('3')

    // 회원의 티켓을 처음 쓰는 참가는 한 번 확인한다 (브라보는 받아 둔 2장이 있다)
    await find(page, '브라보')
    await expect.poll(() => member(page, '브라보').getByTestId('ticket-member-balance').textContent(), { timeout: 8000 }).toBe('2')
    await member(page, '브라보').getByTestId('ticket-enter-own').click()
    await page.getByRole('dialog').last().getByText('브라보 님의 티켓으로 참가할까요?').waitFor()
    await confirmDialog(page, '보유 티켓으로 참가')
    await expect.poll(() => text(page, 'ticket-entries'), { timeout: 8000 }).toBe('4')
    expect(await text(page, 'ticket-stock')).toBe('8')

    // 비슷한 이름의 회원이 보이는데 새 회원으로 추가하려 하면 한 번 묻는다
    await find(page, '포커')
    await member(page, '포커왕').waitFor({ timeout: 8000 })
    await page.getByTestId('ticket-add-enter').click()
    await page.getByRole('dialog').last().getByText('비슷한 이름의 회원이 이미 있습니다').waitFor()
    await page.getByRole('dialog').last().getByRole('button', { name: '취소', exact: true }).click()
    expect(await text(page, 'ticket-entries')).toBe('4')
    await find(page, '')

    // 클락 화면에서 엔트리를 손으로 바꾸면 티켓 참가 수와의 차이를 보여 준다
    expect(await page.getByTestId('ticket-entries-note').count()).toBe(0)
    await rpc(a.c, 'tournament_count', { p_tournament_id: tournamentId, p_field: 'entries', p_delta: 1 })
    await expect.poll(() => text(page, 'ticket-entries'), { timeout: 8000 }).toBe('5')
    expect(await text(page, 'ticket-entries-note')).toContain('티켓 참가 4')
    expect(await text(page, 'ticket-entries-note')).toContain('+1')
    await rpc(a.c, 'tournament_count', { p_tournament_id: tournamentId, p_field: 'entries', p_delta: -1 })
    await expect.poll(() => page.getByTestId('ticket-entries-note').count(), { timeout: 8000 }).toBe(0)

    // 회원이 아직 갖고 있는 상금은 취소하면 재고로 돌아온다
    await entry(page, '브라보').getByTestId('ticket-prize').click()
    await page.getByRole('dialog').getByTestId('ticket-prize-save').click()
    await expect.poll(() => text(page, 'ticket-prize-given'), { timeout: 8000 }).toBe('4')
    expect(await text(page, 'ticket-stock')).toBe('7')
    await page.getByTestId('ticket-prize-row').filter({ hasText: '브라보' }).getByTestId('ticket-prize-cancel').click()
    await confirmDialog(page, '상금 취소')
    await expect.poll(() => text(page, 'ticket-prize-given'), { timeout: 8000 }).toBe('3')
    expect(await text(page, 'ticket-stock')).toBe('8')

    // 기록이 있는 게임에서 티켓을 끄면 한 번 묻고, 끈 뒤에도 참가자·상금 목록과 취소는 그대로 있다
    await page.getByTestId('ticket-cost-off').click()
    await page.getByRole('dialog').last().getByText('이미 등록한 참가와 상금은 그대로 남고').waitFor()
    await confirmDialog(page, '티켓 쓰지 않기')
    await page.getByTestId('ticket-off').waitFor({ timeout: 8000 })
    expect(await page.getByTestId('ticket-register').count()).toBe(0)
    expect(await text(page, 'ticket-active-count')).toBe('4')
    expect(await page.getByTestId('ticket-prize-row').count()).toBe(1)
    expect(await entry(page, '포커왕').first().getByTestId('ticket-entry-cancel').count()).toBe(1)
    await shot(page, 'tickets-turned-off')
    await page.getByTestId('ticket-cost-input').fill('2')
    await page.getByTestId('ticket-cost-save').click()
    await page.getByTestId('ticket-register').waitFor({ timeout: 8000 })
  })

  test('손님은 게임 정보에서 참가 티켓 수만 본다', async () => {
    const page = guest.page
    await page.goto(appUrl(`/c/${clockId}`))
    await page.getByTestId('game-info-open').click()
    await page.getByTestId('info-ticket').waitFor({ timeout: 8000 })
    expect(await page.getByTestId('info-ticket').textContent()).toContain('2장')
    await shot(page, 'tickets-guest-info')
    // 손님은 티켓 함수를 부를 수 없다
    const anon = (await import('../api/helpers.ts')).client()
    await expect(rpc(anon, 'ticket_desk', { p_tournament_id: tournamentId })).rejects.toThrow(/permission denied/)
    await expect(rpc(anon, 'admin_ticket_ledger', {})).rejects.toThrow(/permission denied/)
    // 일부러 낸 거절(같은 이름·이미 쓴 티켓)은 화면이 안내 창을 띄우면서 콘솔에도 남긴다
    expect([...ad.errors, ...op.errors, ...st.errors, ...guest.errors].filter((e) => !/같은 이름의 회원|이미 써서 취소/.test(e))).toEqual([])
  })
})
