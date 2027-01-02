// 직원 계정: 운영자가 만들고, 직원은 매장 화면에서 클락 진행만 한다.
import type { Browser, BrowserContext, Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { adminClient, makeStore, rpc, type ApiStore } from '../api/helpers.ts'
import { appUrl, closeNotice, launch, lowContrast, newPage, overflowX, shot, signIn } from './helpers.ts'

type Win = { context: BrowserContext; page: Page; errors: string[] }
let browser: Browser
let a: ApiStore
let op: Win
let st: Win
let clockId = ''
let password = ''
const tag = Math.random().toString(36).slice(2, 8)
const staffLogin = `floor${tag}`
const confirmDialog = (page: Page, label: string) => page.getByRole('dialog').last().getByRole('button', { name: label, exact: true }).click()
const menu = (page: Page) => page.getByRole('navigation', { name: '매장 메뉴' }).getByRole('link').allTextContents()

beforeAll(async () => {
  browser = await launch()
  a = await makeStore(await adminClient(), 'stfe')
  clockId = (await rpc(a.c, 'create_tournament', { p: { name: 'STAFF NIGHT', starting_chips: 20000 } })).clock_id
  op = await newPage(browser)
  st = await newPage(browser)
  await signIn(op.page, 'store', a.loginId, a.password)
  await op.page.getByTestId('store-name').waitFor()
})

afterAll(async () => {
  await browser?.close()
})

describe('직원 계정', () => {
  test('운영자 메뉴에 직원 계정이 있고, 만든 직후에만 비밀번호가 보인다', async () => {
    const page = op.page
    expect(await menu(page)).toContain('직원 계정')
    await page.goto(appUrl('/store/staff'))
    await page.getByText('직원 계정이 없습니다').waitFor()
    await shot(page, 'staff-empty')

    await page.getByTestId('staff-add').click()
    await page.getByTestId('staff-login-id').fill(staffLogin)
    await page.getByTestId('staff-name').fill('박플로어')
    password = await page.getByTestId('staff-password').inputValue()
    expect(password.length).toBeGreaterThanOrEqual(8)
    await page.getByTestId('staff-submit').click()

    await page.getByTestId('staff-issued').waitFor()
    expect(await page.getByTestId('staff-issued-id').textContent()).toBe(staffLogin)
    expect(await page.getByTestId('staff-issued-password').textContent()).toBe(password)
    await shot(page, 'staff-issued')
    await page.getByTestId('staff-issued-close').click()

    const row = page.getByTestId('staff-row')
    await row.waitFor()
    expect(await row.count()).toBe(1)
    expect(await row.textContent()).toContain(staffLogin)
    expect(await row.textContent()).toContain('박플로어')
    expect(await row.textContent()).toContain('사용 중')
    // 비밀번호는 목록 어디에도 남지 않는다
    expect(await page.locator('body').textContent()).not.toContain(password)
    expect(await overflowX(page)).toBeLessThanOrEqual(1)
    expect(await lowContrast(page)).toEqual([])
    await shot(page, 'staff-list')
  })

  test('같은 아이디로는 다시 만들 수 없고, 안내가 창으로 뜬다', async () => {
    const page = op.page
    await page.getByTestId('staff-add').click()
    await page.getByTestId('staff-login-id').fill(staffLogin)
    await page.getByTestId('staff-submit').click()
    await closeNotice(page, '이미 사용 중인 아이디입니다')
    await page.getByRole('dialog').getByRole('button', { name: '취소' }).click()
    expect(await page.getByTestId('staff-row').count()).toBe(1)
  })

  test('직원은 매장 로그인 화면으로 들어와 진행 메뉴만 본다', async () => {
    const page = st.page
    await signIn(page, 'store', staffLogin, password)
    await page.getByTestId('store-name').waitFor()
    expect(await page.getByTestId('store-user').textContent()).toBe('박플로어 · 직원')
    expect(await menu(page)).toEqual(['대시보드', '클락 실행', '멀티 클락', '티켓·참가 등록', '내 계정'])
    await page.getByRole('heading', { name: '대시보드' }).waitFor()
    await page.getByText('STAFF NIGHT').first().waitFor()
    expect(await page.getByRole('button', { name: '새 토너먼트' }).count()).toBe(0)
    expect(await page.getByTestId('usage-card').count()).toBe(0)
    await shot(page, 'staff-dashboard')

    // 운영자만 쓰는 주소를 직접 열어도 대시보드로 돌아온다
    for (const path of ['/store/tournaments', '/store/tournaments/new', '/store/structures', '/store/designs', '/store/promos', '/store/poster', '/store/staff']) {
      await page.goto(appUrl(path))
      await page.waitForURL((url) => url.hash === '#/store', { timeout: 8000 })
      await page.getByRole('heading', { name: '대시보드' }).waitFor()
    }
  })

  test('직원이 클락을 조작하고 인원을 집계한다. 운영자 화면에 바로 보이고 기록에 이름이 남는다', async () => {
    const page = st.page
    await page.goto(appUrl(`/store/clocks/${clockId}`))
    await page.getByTestId('cmd-start').click()
    await page.getByTestId('cmd-pause').waitFor()
    await page.getByTestId('count-entries').getByRole('button', { name: /늘리기/ }).click()
    await expect.poll(() => page.getByTestId('count-entries-value').textContent()).toBe('1')

    // 설정으로 가는 길과 초기화는 없다
    expect(await page.getByTestId('cmd-reset').count()).toBe(0)
    expect(await page.getByTestId('cmd-finish').count()).toBe(1)
    expect(await page.getByRole('link', { name: '토너먼트 설정' }).count()).toBe(0)
    expect(await page.getByRole('link', { name: '바이인·개런티 설정' }).count()).toBe(0)

    await page.getByRole('tab', { name: '운영 기록' }).click()
    const log = page.getByTestId('event-log')
    await log.waitFor()
    expect(await log.textContent()).toContain('박플로어')
    expect(await log.getByRole('button', { name: '이 시점으로' }).count()).toBe(0)
    expect(await overflowX(page)).toBeLessThanOrEqual(1)
    await shot(page, 'staff-control')

    // 운영자 화면은 새로 고치지 않아도 따라온다
    await op.page.goto(appUrl(`/store/clocks/${clockId}`))
    await op.page.getByTestId('cmd-pause').waitFor()
    await page.getByTestId('cmd-pause').click()
    await op.page.getByTestId('cmd-resume').waitFor({ timeout: 8000 })
    // 운영자에게는 초기화와 설정 링크가 그대로 있다
    expect(await op.page.getByTestId('cmd-reset').count()).toBe(1)
    expect(await op.page.getByRole('link', { name: '토너먼트 설정' }).count()).toBe(1)
  })

  test('운영자가 초기화한 것은 직원이 되돌리기로 취소할 수 없고, 까닭이 창으로 뜬다', async () => {
    const page = st.page
    expect((await rpc(a.c, 'clock_command', { p_clock_id: clockId, p_cmd: 'reset' })).ok).toBe(true)
    await page.getByTestId('cmd-start').waitFor({ timeout: 8000 })
    await page.getByTestId('cmd-undo').click()
    await closeNotice(page, '운영자가 한 초기화·스트럭쳐 변경은 직원이 되돌릴 수 없습니다')
    // 클락은 초기화된 그대로다
    expect(await page.getByTestId('cmd-start').count()).toBe(1)
    expect((await rpc(a.c, 'store_clock', { p_clock_id: clockId })).status).toBe('scheduled')
  })

  test('운영자가 만든 그룹은 직원도 조작하지만 고치거나 지울 수는 없다', async () => {
    const made = await a.c.from('clock_groups').insert({ store_id: a.storeId, name: '1층 홀' }).select('id').single()
    expect(made.error).toBeNull()
    expect((await a.c.from('tournament_clocks').update({ group_id: made.data!.id }).eq('id', clockId)).error).toBeNull()
    const page = st.page
    await page.goto(appUrl('/store/clocks'))
    await page.reload()
    const group = page.getByTestId('group-row').filter({ hasText: '1층 홀' })
    await group.waitFor()
    expect(await group.getByRole('button', { name: /편집|삭제|이름/ }).count()).toBe(0)
    expect(await page.getByTestId('group-new').count()).toBe(0)
    await shot(page, 'staff-groups')
    await group.getByTestId('group-start').click()
    await expect.poll(async () => (await rpc(a.c, 'store_clock', { p_clock_id: clockId })).status, { timeout: 8000 }).toBe('running')
    // 운영자 화면에는 편집 버튼이 있다
    await op.page.goto(appUrl('/store/clocks'))
    await op.page.getByTestId('group-row').filter({ hasText: '1층 홀' }).getByRole('button', { name: /편집|삭제|이름/ }).first().waitFor()
    // 다음 시험을 위해 시작 전으로 돌려 둔다
    expect((await rpc(a.c, 'clock_command', { p_clock_id: clockId, p_cmd: 'reset' })).ok).toBe(true)
  })

  test('클락 실행·멀티 클락 화면에도 설정으로 가는 길이 없다', async () => {
    const page = st.page
    await page.goto(appUrl('/store/clocks'))
    await page.getByTestId('store-clock').first().waitFor()
    expect(await page.getByRole('link', { name: '토너먼트 설정' }).count()).toBe(0)
    expect(await page.getByRole('button', { name: '새 토너먼트' }).count()).toBe(0)
    expect(await page.getByTestId('group-new').count()).toBe(0)
    await page.goto(appUrl('/store/multi'))
    await page.getByTestId('multi-pick').waitFor()
    await page.getByTestId('multi-layouts').click()
    await page.getByRole('dialog').getByText('저장한 레이아웃').waitFor()
    expect(await page.getByTestId('layout-save').count()).toBe(0)
    await page.getByRole('dialog').getByRole('button', { name: '닫기' }).last().click()
  })

  test('직원의 설정 화면에는 내 계정만 있다', async () => {
    const page = st.page
    await page.goto(appUrl('/store/settings'))
    await page.getByRole('heading', { name: '내 계정' }).waitFor()
    expect(await page.locator('input[name="display_name"]').inputValue()).toBe('박플로어')
    expect(await page.getByTestId('password-save').count()).toBe(1)
    expect(await page.getByText('저장 공간').count()).toBe(0)
    expect(await page.getByTestId('link-add').count()).toBe(0)
    await shot(page, 'staff-account')

    // 표시 이름과 비밀번호는 직원이 스스로 바꾼다
    await page.locator('input[name="display_name"]').fill('박매니저')
    await page.locator('input[name="display_name"]').locator('xpath=..').getByRole('button', { name: '저장' }).click()
    await expect.poll(() => page.getByTestId('store-user').textContent(), { timeout: 8000 }).toBe('박매니저 · 직원')
    const next = `${password}-new`
    await page.locator('input[autocomplete="current-password"]').fill(password)
    await page.locator('input[autocomplete="new-password"]').nth(0).fill(next)
    await page.locator('input[autocomplete="new-password"]').nth(1).fill(next)
    await page.getByTestId('password-save').click()
    await expect.poll(() => page.locator('input[autocomplete="current-password"]').inputValue(), { timeout: 8000 }).toBe('')
    password = next
  })

  test('운영자가 계정을 중지하면 직원은 바로 나가게 되고, 다시 들어올 수 없다', async () => {
    const page = st.page
    await page.goto(appUrl(`/store/clocks/${clockId}`))
    await page.getByTestId('cmd-start').waitFor()

    await op.page.goto(appUrl('/store/staff'))
    expect(await op.page.getByTestId('staff-row').textContent()).toContain('박매니저')
    await op.page.getByTestId('staff-toggle').click()
    // 확인 창에서 비공개 TV 링크를 새로 만들 수 있다고 알려 준다
    await op.page.getByRole('dialog').last().getByText('링크를 새로 만들어 주세요').waitFor()
    await confirmDialog(op.page, '계정 중지')
    await op.page.getByTestId('staff-row').getByText('중지됨').waitFor()

    // 새로 고치지 않고 열어 둔 화면에서 조작하면 막히고, 까닭을 알려 준다
    await page.getByTestId('cmd-start').click()
    await closeNotice(page, '계정이 중지되었거나')
    expect((await rpc(a.c, 'store_clock', { p_clock_id: clockId })).status).toBe('scheduled')

    await page.reload()
    await page.waitForURL((url) => url.hash.startsWith('#/store/login'), { timeout: 8000 })
    await signIn(page, 'store', staffLogin, password)
    await page.getByRole('alert').filter({ hasText: '사용이 중지된 계정입니다' }).waitFor({ timeout: 8000 })

    await op.page.getByTestId('staff-toggle').click()
    await op.page.getByTestId('staff-row').getByText('사용 중').waitFor()
    await signIn(page, 'store', staffLogin, password)
    await page.getByTestId('store-name').waitFor()
  })

  test('삭제하면 목록에서 사라지고 로그인할 수 없다', async () => {
    await op.page.getByTestId('staff-delete').click()
    await confirmDialog(op.page, '계정 삭제')
    await op.page.getByText('직원 계정이 없습니다').waitFor()
    const page = st.page
    await page.reload()
    await page.waitForURL((url) => url.hash.startsWith('#/store/login'), { timeout: 8000 })
    await signIn(page, 'store', staffLogin, password)
    await page.getByRole('alert').filter({ hasText: '아이디 또는 비밀번호가 맞지 않습니다' }).waitFor({ timeout: 8000 })
    // 같은 아이디로 다시 만들 때의 안내는 일부러 낸 것이다
    // 같은 아이디로 다시 만들기, 직원의 되돌리기 거절, 중지된 뒤의 조작은 일부러 낸 것이다
    expect([...op.errors, ...st.errors].filter((e) => !/이미 사용 중인 아이디|직원 계정으로는 할 수 없는 조작|계정이 중지되었거나|store account required|Failed to load resource/.test(e))).toEqual([])
  })
})
