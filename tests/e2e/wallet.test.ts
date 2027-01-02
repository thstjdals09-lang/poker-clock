// 대회사 티켓과 손님 지갑:
// 관리자가 대회사를 만들어 협력 매장 앞으로 발부하고, A 매장이 회원에게 보낸 티켓을 B 매장의 게임에 쓴다.
// 손님은 지갑을 만들어 연결 코드로 매장의 회원 이름에 잇고, 가진 티켓과 쓸 수 있는 곳을 본다. 계정마다 나뉜다.
import type { Browser, BrowserContext, Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { adminClient, makeStore, rpc, type ApiStore } from '../api/helpers.ts'
import { appUrl, closeNotice, launch, lowContrast, newPage, overflowX, shot, signIn } from './helpers.ts'

type Win = { context: BrowserContext; page: Page; errors: string[] }
let browser: Browser
let a: ApiStore
let b: ApiStore
let ad: Win
let opA: Win
let opB: Win
let guest: Win
let other: Win
let gameB = { tournament_id: '', clock_id: '' }
const tag = Math.random().toString(36).slice(2, 8)
const ORG = `와이 대회사 ${tag}`
const NICK = `지갑왕${tag}`
const MEMBER = `혼용왕${tag}`
const PASSWORD = 'wallet-pass-1'
const confirmDialog = (page: Page, label: string) => page.getByRole('dialog').last().getByRole('button', { name: label, exact: true }).click()
const text = (page: Page, id: string) => page.getByTestId(id).first().textContent()
const orgCard = (page: Page) => page.locator(`[data-testid="admin-org"][data-name="${ORG}"]`)
const orgStore = (page: Page, s: ApiStore) => orgCard(page).locator(`[data-testid="admin-org-store"][data-store="${s.slug.split('-')[0]} 매장"]`)
const memberRow = (page: Page, name: string) => page.locator(`[data-testid="tickets-member"][data-name="${name}"]`)
const holding = (page: Page, label: string) => page.locator(`[data-testid="wallet-holding"][data-label="${label}"]`)

beforeAll(async () => {
  browser = await launch()
  const admin = await adminClient()
  a = await makeStore(admin, 'wya')
  b = await makeStore(admin, 'wyb')
  await rpc(a.c, 'create_tournament', { p: { name: 'A NIGHT', starting_chips: 20000, is_public: true } })
  gameB = await rpc(b.c, 'create_tournament', { p: { name: 'B PARTNER CUP', starting_chips: 20000, is_public: true } })
  ad = await newPage(browser)
  opA = await newPage(browser)
  opB = await newPage(browser, { width: 390, height: 800 })
  guest = await newPage(browser, { width: 390, height: 800 })
  other = await newPage(browser, { width: 390, height: 800 }, 'light')
  await signIn(ad.page, 'admin', 'admin', 'admin-pass-1234')
  await ad.page.getByRole('link', { name: '티켓', exact: true }).waitFor()
  await signIn(opA.page, 'store', a.loginId, a.password)
  await opA.page.getByTestId('store-name').waitFor()
  await signIn(opB.page, 'store', b.loginId, b.password)
  await opB.page.getByTestId('store-name').waitFor()
})

afterAll(async () => {
  await browser?.close()
})

describe('대회사 티켓', () => {
  test('협력 대회사가 없는 매장에는 종류 고르기가 보이지 않는다', async () => {
    const page = opA.page
    await page.goto(appUrl('/store/tickets'))
    await page.getByTestId('tickets-stock').waitFor({ timeout: 8000 })
    expect(await page.getByTestId('tickets-kinds').count()).toBe(0)
    expect(await text(page, 'tickets-stock')).toBe('0장')
  })

  test('관리자가 대회사를 만들고, 협력 매장을 넣고, 그 매장 앞으로 발부한다', async () => {
    const page = ad.page
    await page.getByRole('link', { name: '티켓', exact: true }).click()
    await page.getByTestId('admin-orgs').waitFor({ timeout: 8000 })
    await page.getByTestId('admin-org-new').click()
    let dialog = page.getByRole('dialog')
    expect(await dialog.getByTestId('admin-org-save').isDisabled()).toBe(true)
    await dialog.getByTestId('admin-org-name').fill(ORG)
    await dialog.getByTestId('admin-org-save').click()
    await orgCard(page).waitFor({ timeout: 8000 })
    expect(await orgCard(page).textContent()).toContain('아직 협력 매장이 없습니다')

    // 같은 이름으로는 만들 수 없다
    await page.getByTestId('admin-org-new').click()
    dialog = page.getByRole('dialog')
    await dialog.getByTestId('admin-org-name').fill(` ${ORG.toUpperCase()} `)
    await dialog.getByTestId('admin-org-save').click()
    await closeNotice(page, '같은 이름의 대회사가 이미 있습니다')
    await dialog.getByRole('button', { name: '취소' }).click()

    for (const s of [a, b]) {
      await orgCard(page).getByTestId('admin-org-pick').selectOption(s.storeId)
      await orgCard(page).getByTestId('admin-org-add').click()
      await orgStore(page, s).waitFor({ timeout: 8000 })
    }
    expect(await orgStore(page, a).getByTestId('admin-org-revoke').isDisabled()).toBe(true)

    for (const [s, count] of [[a, '20'], [b, '10']] as const) {
      await orgStore(page, s).getByTestId('admin-org-issue').click()
      dialog = page.getByRole('dialog')
      await dialog.getByText(`${ORG} 티켓 발부`).waitFor()
      await dialog.getByTestId('admin-ticket-count').fill(count)
      await dialog.getByTestId('admin-ticket-submit').click()
      await expect.poll(() => orgStore(page, s).getByTestId('admin-org-stock').textContent(), { timeout: 8000 }).toBe(count)
    }
    expect(await orgCard(page).getByTestId('admin-org-sums').textContent()).toContain('발부 30장')
    // 매장 티켓 재고는 그대로다 (종류가 다르다)
    expect(await page.locator(`[data-testid="admin-ticket-store"][data-slug="${a.slug}"]`).getByTestId('admin-ticket-stock').textContent()).toBe('0')
    const first = page.getByTestId('admin-ledger-row').first()
    await expect.poll(() => first.textContent(), { timeout: 8000 }).toContain(`${ORG} 티켓`)
    expect(await overflowX(page)).toBeLessThanOrEqual(1)
    expect(await lowContrast(page)).toEqual([])
    await orgCard(page).scrollIntoViewIfNeeded()
    await shot(page, 'orgs-admin')
  })

  test('A 매장: 종류를 골라 대회사 회원을 만들고 티켓을 보낸다', async () => {
    const page = opA.page
    // 새로 고치지 않아도 종류 단추가 나타난다
    const tab = page.locator(`[data-testid="tickets-kind"][data-kind="${ORG}"]`)
    await tab.waitFor({ timeout: 8000 })
    expect(await tab.textContent()).toContain('20')
    await tab.click()
    await page.getByTestId('tickets-org-note').waitFor({ timeout: 8000 })
    await expect.poll(() => text(page, 'tickets-stock'), { timeout: 8000 }).toBe('20장')
    // 대회사 명단에서는 다른 매장 몫이 섞인 보유 합계를 보여 주지 않는다
    expect(await page.getByTestId('tickets-held').count()).toBe(0)

    await page.getByTestId('tickets-new-name').fill(MEMBER)
    await page.getByTestId('tickets-new-add').click()
    await memberRow(page, MEMBER).waitFor({ timeout: 8000 })
    await memberRow(page, MEMBER).getByTestId('tickets-member-send').click()
    const dialog = page.getByRole('dialog')
    await dialog.getByText(`${ORG} 티켓 보내기`).waitFor()
    await dialog.getByText('협력 매장의 게임 참가에만').waitFor()
    await dialog.getByTestId('ticket-send-count').fill('5')
    await dialog.getByTestId('ticket-send-save').click()
    await expect.poll(() => memberRow(page, MEMBER).getByTestId('tickets-member-balance').textContent(), { timeout: 8000 }).toBe('5장')
    await expect.poll(() => text(page, 'tickets-stock'), { timeout: 8000 }).toBe('15장')
    // 매장 티켓 명단에는 이 회원이 없다
    await page.locator('[data-testid="tickets-kind"][data-kind="store"]').click()
    await expect.poll(() => text(page, 'tickets-stock'), { timeout: 8000 }).toBe('0장')
    expect(await memberRow(page, MEMBER).count()).toBe(0)
    await tab.click()
    await memberRow(page, MEMBER).waitFor({ timeout: 8000 })
    expect(await overflowX(page)).toBeLessThanOrEqual(1)
    expect(await lowContrast(page)).toEqual([])
    await shot(page, 'orgs-store-tickets')
  })

  test('B 매장: 게임이 대회사 티켓을 받게 하고, A 매장이 보낸 티켓으로 참가시킨다', async () => {
    const page = opB.page
    await page.goto(appUrl(`/store/tickets/${gameB.tournament_id}`))
    await page.getByTestId('ticket-off').waitFor({ timeout: 8000 })
    await page.getByTestId('ticket-kind-select').selectOption({ label: `${ORG} 티켓 (협력 매장 공용)` })
    await page.getByTestId('ticket-cost-input').fill('2')
    await page.getByTestId('ticket-cost-save').click()
    await expect.poll(() => text(page, 'ticket-cost'), { timeout: 8000 }).toBe('2')
    expect(await text(page, 'ticket-kind')).toBe(`${ORG} 티켓`)
    expect(await text(page, 'ticket-stock')).toBe('10')

    // A 매장이 만든 회원이 B 매장에서도 찾아진다 (명단을 함께 쓴다)
    await page.getByTestId('ticket-find').fill(MEMBER.slice(0, 3))
    const row = page.locator(`[data-testid="ticket-member"][data-name="${MEMBER}"]`)
    await row.waitFor({ timeout: 8000 })
    expect(await row.getByTestId('ticket-member-balance').textContent()).toBe('5')
    await row.getByTestId('ticket-enter-own').click()
    await confirmDialog(page, '보유 티켓으로 참가')
    await expect.poll(() => text(page, 'ticket-entries'), { timeout: 8000 }).toBe('1')
    // 회원의 티켓에서 쓰였고, B 매장의 재고는 그대로다
    expect(await text(page, 'ticket-stock')).toBe('10')
    expect(await page.locator(`[data-testid="ticket-entry"][data-name="${MEMBER}"]`).textContent()).toContain('보유 티켓 2장')
    // 참가자가 있으면 종류를 바꿀 수 없다
    expect(await page.getByTestId('ticket-kind-select').isDisabled()).toBe(true)
    expect(await overflowX(page)).toBeLessThanOrEqual(1)
    expect(await lowContrast(page)).toEqual([])
    await shot(page, 'orgs-desk-390')

    // A 매장 화면의 회원 보유 수도 따라 줄어든다 (다른 협력 매장에서 쓰인 것이 보인다)
    await expect.poll(() => memberRow(opA.page, MEMBER).getByTestId('tickets-member-balance').textContent(), { timeout: 8000 }).toBe('3장')
  })

  test('관리자는 어느 매장이 보낸 티켓이 어느 매장에서 쓰였는지 본다', async () => {
    const page = ad.page
    await page.getByTestId('admin-ledger-refresh').click()
    await expect.poll(() => orgStore(page, a).getByTestId('admin-org-given').textContent(), { timeout: 8000 }).toBe('5')
    expect(await orgStore(page, a).getByTestId('admin-org-used').textContent()).toBe('0 · 0')
    expect(await orgStore(page, b).getByTestId('admin-org-given').textContent()).toBe('0')
    expect(await orgStore(page, b).getByTestId('admin-org-used').textContent()).toBe('0 · 2')
    expect(await orgCard(page).getByTestId('admin-org-broken').count()).toBe(0)
    expect(await page.getByTestId('admin-orgs-broken').count()).toBe(0)

    // 대회사로 거른 기록과 회원 명단
    await orgCard(page).getByTestId('admin-org-view').click()
    await expect.poll(() => page.getByTestId('admin-ledger-org').inputValue(), { timeout: 8000 }).not.toBe('')
    await expect.poll(() => page.getByTestId('admin-ledger-row').first().getAttribute('data-kind'), { timeout: 8000 }).toBe('entry_member')
    expect(await page.getByTestId('admin-ledger-row').first().textContent()).toContain('wyb 매장')
    await page.getByTestId('admin-ticket-member').filter({ hasText: MEMBER }).waitFor({ timeout: 8000 })
    expect(await page.getByTestId('admin-ticket-member').filter({ hasText: MEMBER }).textContent()).toContain('받음 5장 · 씀 2장')
  })
})

describe('손님 지갑', () => {
  test('닉네임과 비밀번호로 지갑을 만든다. 처음에는 비어 있다', async () => {
    const page = guest.page
    await page.goto(appUrl('/'))
    await page.getByTestId('nav-wallet').click()
    await page.getByTestId('wallet-auth').waitFor({ timeout: 8000 })
    expect(await overflowX(page)).toBeLessThanOrEqual(1)
    expect(await lowContrast(page)).toEqual([])
    await shot(page, 'wallet-auth-390')

    // 없는 닉네임으로 로그인하면 틀린 비밀번호와 같은 안내가 나온다
    await page.getByTestId('wallet-nickname').fill(NICK)
    await page.getByTestId('wallet-password').fill(PASSWORD)
    await page.getByTestId('wallet-submit').click()
    await closeNotice(page, '닉네임이나 비밀번호가 맞지 않습니다')

    await page.getByTestId('wallet-tab-signup').click()
    await page.getByTestId('wallet-password-again').fill('different-1')
    await page.getByTestId('wallet-submit').click()
    await closeNotice(page, '비밀번호 확인이 맞지 않습니다')
    await page.getByTestId('wallet-password').fill('123')
    await page.getByTestId('wallet-password-again').fill('123')
    await page.getByTestId('wallet-submit').click()
    await closeNotice(page, '6자 이상')
    await page.getByTestId('wallet-password').fill(PASSWORD)
    await page.getByTestId('wallet-password-again').fill(PASSWORD)
    await page.getByTestId('wallet-submit').click()

    await page.getByTestId('wallet').waitFor({ timeout: 8000 })
    expect(await text(page, 'wallet-name')).toBe(NICK)
    expect(await text(page, 'wallet-total')).toBe('0')
    await page.getByTestId('wallet-empty').waitFor()
    // 비밀번호는 브라우저에 남기지 않는다 (서버가 준 로그인 토큰만 둔다)
    const saved = await page.evaluate(`localStorage.getItem('oh-wallet')`) as string
    expect(saved).toContain(NICK)
    expect(saved).not.toContain(PASSWORD)
    expect(Object.keys(JSON.parse(saved)).sort()).toEqual(['nickname', 'token'])
  })

  test('연결 코드를 만들어 직원에게 보여 주면, 직원이 회원 이름에 이어 준다', async () => {
    const page = guest.page
    await page.getByTestId('wallet-code-make').click()
    await page.getByTestId('wallet-code').waitFor({ timeout: 8000 })
    const code = (await page.getByTestId('wallet-code').getAttribute('data-code')) ?? ''
    expect(code).toMatch(/^[0-9]{6}$/)
    expect(await text(page, 'wallet-code-left')).toMatch(/^(9분 5\d초|10분 0\d초) 남음/)
    expect(await overflowX(page)).toBeLessThanOrEqual(1)
    await shot(page, 'wallet-code-390')

    // A 매장 직원 화면: 대회사 명단의 그 회원에 코드를 넣는다
    const staff = opA.page
    await memberRow(staff, MEMBER).getByTestId('tickets-member-wallet-link').click()
    const dialog = staff.getByRole('dialog')
    await dialog.getByTestId('ticket-wallet-code').fill('000000')
    await dialog.getByTestId('ticket-wallet-check').click()
    await closeNotice(staff, '연결 코드가 맞지 않거나 시간이 지났습니다')
    await dialog.getByTestId('ticket-wallet-code').fill(`${code.slice(0, 3)} ${code.slice(3)}`)
    await dialog.getByTestId('ticket-wallet-check').click()
    // 먼저 누구의 지갑인지 보여 준다
    await dialog.getByTestId('ticket-wallet-confirm').waitFor({ timeout: 8000 })
    expect(await dialog.getByTestId('ticket-wallet-nickname').textContent()).toBe(NICK)
    await shot(staff, 'wallet-link-confirm')
    await dialog.getByTestId('ticket-wallet-link').click()
    await expect.poll(() => memberRow(staff, MEMBER).getByTestId('tickets-member-wallet').textContent(), { timeout: 8000 }).toBe(`지갑 ${NICK}`)
    // 이어진 회원에는 "지갑 연결" 단추가 없다
    expect(await memberRow(staff, MEMBER).getByTestId('tickets-member-wallet-link').count()).toBe(0)
  })

  test('지갑에 가진 티켓과 쓸 수 있는 매장, 그 티켓을 받는 게임, 내역이 보인다', async () => {
    const page = guest.page
    // 코드를 띄워 둔 화면은 몇 초마다 다시 읽는다: 새로 고치지 않아도 나타난다
    await holding(page, ORG).waitFor({ timeout: 15000 })
    const card = holding(page, ORG)
    expect(await card.getByTestId('wallet-balance').textContent()).toBe('3')
    expect(await text(page, 'wallet-total')).toBe('3')
    expect(await card.textContent()).toContain('대회사 티켓')
    expect(await card.textContent()).toContain(`회원 이름 ${MEMBER}`)
    // 대회사 티켓은 협력 매장 두 곳 어디서나
    expect((await card.getByTestId('wallet-store').allTextContents()).sort()).toEqual(['wya 매장', 'wyb 매장'])
    expect(await card.textContent()).toContain('협력 매장 2곳 어디서나')
    // 이 티켓을 받는 게임은 B 매장의 게임뿐이다 (A 매장의 게임은 티켓을 쓰지 않는다)
    expect(await card.getByTestId('wallet-game').count()).toBe(1)
    expect(await card.getByTestId('wallet-game').textContent()).toContain('B PARTNER CUP')
    expect(await card.getByTestId('wallet-game').textContent()).toContain('wyb 매장')
    expect(await card.getByTestId('wallet-game').textContent()).toContain('참가 2장')
    // 쓴 코드는 없어졌다
    expect(await page.getByTestId('wallet-code').count()).toBe(0)
    // 내역: 어느 매장에서 받았고 어느 매장에서 썼는지
    const rows = await page.getByTestId('wallet-history-row').allTextContents()
    expect(rows).toHaveLength(2)
    expect(rows[0]).toContain('게임 참가 · B PARTNER CUP')
    expect(rows[0]).toContain('wyb 매장')
    expect(rows[0]).toContain('−2')
    expect(rows[1]).toContain('받음')
    expect(rows[1]).toContain('wya 매장')
    expect(rows[1]).toContain('+5')
    expect(await overflowX(page)).toBeLessThanOrEqual(1)
    expect(await lowContrast(page)).toEqual([])
    await shot(page, 'wallet-390')
    await page.screenshot({ path: 'test-results/e2e/wallet-390-full.png', fullPage: true })

    // 게임을 누르면 그 게임 화면으로 가고, 게임 정보에 어떤 티켓인지 나온다
    await card.getByTestId('wallet-game').click()
    await page.getByTestId('game-info-open').click()
    await page.getByTestId('info-ticket').waitFor({ timeout: 8000 })
    expect(await text(page, 'info-ticket')).toContain(`${ORG} 2장`)
  })

  test('계정마다 나뉜다: 다른 손님의 지갑에는 아무것도 없다', async () => {
    const page = other.page
    await page.goto(appUrl('/wallet'))
    await page.getByTestId('wallet-tab-signup').click()
    // 이미 있는 닉네임(띄어쓰기·대소문자만 다른 것)으로는 만들 수 없다
    await page.getByTestId('wallet-nickname').fill(` ${NICK.toUpperCase()} `)
    await page.getByTestId('wallet-password').fill(PASSWORD)
    await page.getByTestId('wallet-password-again').fill(PASSWORD)
    await page.getByTestId('wallet-submit').click()
    await closeNotice(page, '이미 쓰고 있는 닉네임입니다')
    await page.getByTestId('wallet-nickname').fill(`남${tag}`)
    await page.getByTestId('wallet-submit').click()
    await page.getByTestId('wallet-empty').waitFor({ timeout: 8000 })
    expect(await text(page, 'wallet-total')).toBe('0')
    expect(await page.getByTestId('wallet-holding').count()).toBe(0)
    expect(await page.getByTestId('wallet-history').count()).toBe(0)
    expect(await lowContrast(page)).toEqual([])
    await shot(page, 'wallet-empty-light-390')
  })

  test('로그아웃하면 지갑이 닫히고, 다시 로그인하면 그대로 보인다. 매장 로그인과는 따로다', async () => {
    const page = guest.page
    await page.goto(appUrl('/wallet'))
    await page.getByTestId('wallet').waitFor({ timeout: 8000 })
    await page.getByTestId('wallet-logout').click()
    await page.getByTestId('wallet-auth').waitFor({ timeout: 8000 })
    expect(await page.evaluate(`localStorage.getItem('oh-wallet')`)).toBeNull()

    await page.getByTestId('wallet-nickname').fill(NICK)
    await page.getByTestId('wallet-password').fill('wrong-pass')
    await page.getByTestId('wallet-submit').click()
    await closeNotice(page, '닉네임이나 비밀번호가 맞지 않습니다')
    await page.getByTestId('wallet-password').fill(PASSWORD)
    await page.getByTestId('wallet-submit').click()
    await holding(page, ORG).waitFor({ timeout: 8000 })

    // 지갑에 로그인한 브라우저로 매장 화면을 열어도 매장 권한이 없다
    await page.goto(appUrl('/store/tickets'))
    await page.locator('input[name="login_id"]').waitFor({ timeout: 8000 })
    // 매장에 로그인한 브라우저에는 손님 지갑이 없다
    await opA.page.goto(appUrl('/wallet'))
    await opA.page.getByTestId('wallet-auth').waitFor({ timeout: 8000 })
    await opA.page.goto(appUrl('/store/tickets'))
    await opA.page.getByTestId('tickets-stock').waitFor({ timeout: 8000 })
  })

  test('운영자가 연결을 끊으면 지갑에서 사라지고, 티켓은 회원에게 그대로 남는다', async () => {
    const staff = opA.page
    await staff.locator(`[data-testid="tickets-kind"][data-kind="${ORG}"]`).click()
    await memberRow(staff, MEMBER).getByTestId('tickets-member-edit').click()
    await staff.getByRole('dialog').getByTestId('ticket-wallet-unlink').click()
    await confirmDialog(staff, '연결 끊기')
    await expect.poll(() => memberRow(staff, MEMBER).getByTestId('tickets-member-wallet').count(), { timeout: 8000 }).toBe(0)
    expect(await memberRow(staff, MEMBER).getByTestId('tickets-member-balance').textContent()).toBe('3장')

    const page = guest.page
    await page.goto(appUrl('/wallet'))
    await page.getByTestId('wallet-empty').waitFor({ timeout: 8000 })
    expect(await text(page, 'wallet-total')).toBe('0')

    // 관리자의 기록에 연결과 해제가 남는다
    await ad.page.getByTestId('admin-ledger-kind').selectOption('wallet_unlink')
    await expect.poll(() => ad.page.getByTestId('admin-ledger-row').first().textContent(), { timeout: 8000 }).toContain(`지갑: ${NICK}`)
    await ad.page.getByTestId('admin-ledger-kind').selectOption('wallet_link')
    await expect.poll(() => ad.page.getByTestId('admin-ledger-row').first().getAttribute('data-kind'), { timeout: 8000 }).toBe('wallet_link')
    expect(await ad.page.getByTestId('admin-ledger-row').first().textContent()).toContain(MEMBER)
    await ad.page.getByTestId('admin-ledger-kind').selectOption('')
  })

  test('비밀번호를 바꾸고, 지갑을 없앤다', async () => {
    const page = guest.page
    await page.getByTestId('wallet-password-open').click()
    let dialog = page.getByRole('dialog')
    await dialog.getByTestId('wallet-old').fill('not-mine-1')
    await dialog.getByTestId('wallet-new').fill('new-wallet-pass')
    await dialog.getByTestId('wallet-new-again').fill('new-wallet-pass')
    await dialog.getByTestId('wallet-password-save').click()
    await closeNotice(page, '지금 비밀번호가 맞지 않습니다')
    await dialog.getByTestId('wallet-old').fill(PASSWORD)
    await dialog.getByTestId('wallet-password-save').click()
    await dialog.waitFor({ state: 'detached', timeout: 8000 })

    await page.getByTestId('wallet-delete-open').click()
    dialog = page.getByRole('dialog')
    await dialog.getByText('티켓은 없어지지 않습니다').waitFor()
    await dialog.getByTestId('wallet-delete-password').fill(PASSWORD)
    await dialog.getByTestId('wallet-delete-save').click()
    await closeNotice(page, '지금 비밀번호가 맞지 않습니다')
    await dialog.getByTestId('wallet-delete-password').fill('new-wallet-pass')
    await dialog.getByTestId('wallet-delete-save').click()
    await page.getByTestId('wallet-auth').waitFor({ timeout: 8000 })
    // 지운 계정으로는 로그인할 수 없다
    await page.getByTestId('wallet-nickname').fill(NICK)
    await page.getByTestId('wallet-password').fill('new-wallet-pass')
    await page.getByTestId('wallet-submit').click()
    await closeNotice(page, '닉네임이나 비밀번호가 맞지 않습니다')
  })
})

describe('협력 해제', () => {
  test('협력 매장에서 빼면 그 매장은 대회사 티켓으로 새 참가를 받을 수 없다', async () => {
    const page = ad.page
    // B 매장의 다른 창은 대회사 티켓 목록을 보고 있다
    const list = await opB.context.newPage()
    await list.goto(appUrl('/store/tickets'))
    const kind = list.locator(`[data-testid="tickets-kind"][data-kind="${ORG}"]`)
    await kind.click()
    await expect.poll(() => kind.getAttribute('aria-selected'), { timeout: 8000 }).toBe('true')
    await list.getByTestId('tickets-org-note').waitFor({ timeout: 8000 })

    await orgStore(page, b).getByTestId('admin-org-remove').click()
    await page.getByRole('dialog').last().getByText('남은 재고 10장').waitFor()
    await confirmDialog(page, '협력 매장에서 빼기')
    // 기록이 남은 매장은 목록에 남고, 발부는 할 수 없고 회수만 할 수 있다
    await expect.poll(() => orgStore(page, b).textContent(), { timeout: 8000 }).toContain('협력 아님')
    expect(await orgStore(page, b).getByTestId('admin-org-issue').count()).toBe(0)
    expect(await orgStore(page, b).getByTestId('admin-org-revoke').isDisabled()).toBe(false)

    // B 매장의 참가 등록 화면: 새 참가는 막히고 취소는 남는다
    const desk = opB.page
    await desk.getByTestId('ticket-blocked').waitFor({ timeout: 8000 })
    expect(await desk.getByTestId('ticket-enter-anon').isDisabled()).toBe(true)
    expect(await desk.getByTestId('ticket-find').count()).toBe(0)
    expect(await desk.getByTestId('ticket-entry-cancel').count()).toBe(1)
    expect(await overflowX(desk)).toBeLessThanOrEqual(1)
    await shot(desk, 'orgs-desk-blocked-390')

    // 대회사 티켓 목록을 보던 창은 알리고 매장 티켓으로 돌아온다 (종류 단추도 사라진다)
    await closeNotice(list, `${ORG} 티켓을 더는 쓸 수 없어 매장 티켓으로 돌아왔습니다.`, 'info')
    await expect.poll(() => list.getByTestId('tickets-kinds').count(), { timeout: 8000 }).toBe(0)
    expect(await list.getByTestId('tickets-org-note').count()).toBe(0)
    expect(await list.getByTestId('notice').count(), '안내는 한 번만 뜬다').toBe(0)
    await shot(list, 'orgs-store-lost')
    await list.close()

    // 일부러 낸 거절(같은 이름·틀린 코드·틀린 비밀번호)의 안내만 남아야 한다
    const expected = /같은 이름의 대회사|연결 코드가 맞지 않거나|맞지 않습니다|6자 이상|이미 쓰고 있는 닉네임/
    expect([ad, opA, opB, guest, other].flatMap((w) => w.errors).filter((e) => !expected.test(e))).toEqual([])
  })
})
