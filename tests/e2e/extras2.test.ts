// 덧붙은 기능(운영·관리 쪽): 매주 반복 게임, 스트럭쳐 공유, 매장 색, 매장 등록 신청, 홍보물 신고, 이용 통계, 화면 오류 기록, 공지·이용 안내.
import type { Browser, BrowserContext, Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { adminClient, client as guestApi, makeStore, rpc, type ApiStore } from '../api/helpers.ts'
import { kstDate } from '../../src/engine/schedule.ts'
import { appUrl, closeNotice, faceProblems, faces, launch, lowContrast, newPage, overflowX, shot, signIn } from './helpers.ts'

type Win = { context: BrowserContext; page: Page; errors: string[] }
let browser: Browser
let a: ApiStore
let b: ApiStore
let opA: Win
let opB: Win
let admin: Win
let guest: Win
let phone: Win
let promoId = ''
let clockId = ''
const A = 'extwoa 매장'
const B = 'extwob 매장'
const today = kstDate(Date.now())
const toast = (page: Page, text: string) => page.getByRole('status').filter({ hasText: text }).first().waitFor({ state: 'attached', timeout: 8000 })
const confirmDialog = (page: Page, label: string) => page.getByRole('dialog').last().getByRole('button', { name: label, exact: true }).click()

beforeAll(async () => {
  browser = await launch()
  const adminApi = await adminClient()
  a = await makeStore(adminApi, 'extwoa')
  b = await makeStore(adminApi, 'extwob')
  const made = await rpc(a.c, 'create_tournament', { p: { name: 'EXTRA LIVE', starting_chips: 20000 } })
  clockId = made.clock_id
  const { data, error } = await a.c.from('promos').insert({ store_id: a.storeId, title: '신고 시험 이벤트', body: '무조건 당첨! 지금 바로 연락하세요' }).select('id').single()
  if (error) throw error
  promoId = data.id
  opA = await newPage(browser)
  opB = await newPage(browser)
  admin = await newPage(browser)
  guest = await newPage(browser)
  phone = await newPage(browser, { width: 390, height: 844 })
  await signIn(opA.page, 'store', a.loginId, a.password)
  await opA.page.getByTestId('store-name').waitFor()
  await signIn(opB.page, 'store', b.loginId, b.password)
  await opB.page.getByTestId('store-name').waitFor()
  await signIn(admin.page, 'admin', 'admin', 'admin-pass-1234')
  await admin.page.getByRole('navigation', { name: '관리자 메뉴' }).waitFor()
})

afterAll(async () => {
  await rpc(await adminClient(), 'admin_set_setting', { p_key: 'notice', p_value: '' }).catch(() => {})
  await browser?.close()
})

describe('매주 반복 게임', () => {
  test('요일을 고르고 저장하면 앞으로 7일 안의 그 요일마다 같은 게임이 만들어진다', async () => {
    const page = opA.page
    await page.goto(appUrl('/store/tournaments/new'))
    await page.locator('input[name="tournament_name"]').fill('DAILY TURBO')
    await page.locator('input[type="date"]').fill(today)
    await page.locator('input[type="time"]').fill('20:00')
    const field = page.getByTestId('repeat-field')
    expect(await field.innerText()).toContain('요일을 고르면 같은 설정의 게임이')
    for (const day of ['일', '월', '화', '수', '목', '금', '토']) await field.getByRole('button', { name: `${day}요일` }).click()
    expect(await field.getByRole('button', { pressed: true }).count()).toBe(7)
    expect(await field.innerText()).toContain('매주 일·월·화·수·목·금·토요일 20:00에')
    await shot(page, 'extras2-repeat')
    await page.getByTestId('tournament-save').click()
    await page.waitForURL(/#\/store\/clocks\//, { timeout: 10000 })

    const { data } = await a.c.from('tournaments').select('id, name, event_date, start_at, repeat_source_id, repeat_days').eq('name', 'DAILY TURBO').order('event_date')
    const rows = data ?? []
    expect(rows.length).toBe(7)
    const source = rows.find((r) => r.repeat_source_id === null)!
    expect(source.repeat_days).toEqual([0, 1, 2, 3, 4, 5, 6])
    const made = rows.filter((r) => r.repeat_source_id === source.id)
    expect(made.map((r) => r.event_date)).toEqual([1, 2, 3, 4, 5, 6].map((n) => kstDate(Date.now() + n * 86400_000)))
    // 같은 시각(한국 시간 20:00)
    expect(new Set(made.map((r) => new Date(Date.parse(r.start_at) + 9 * 3600_000).toISOString().slice(11, 16)))).toEqual(new Set(['20:00']))

    // 목록: 원본에는 요일, 만들어진 게임에는 "반복" 표시
    await page.goto(appUrl('/store/tournaments'))
    const list = page.getByTestId('tournament-row').filter({ hasText: 'DAILY TURBO' })
    await expect.poll(() => list.count(), { timeout: 8000 }).toBe(7)
    expect(await list.filter({ hasText: '매주 일·월·화·수·목·금·토' }).count()).toBe(1)
    expect(await list.getByText('반복', { exact: true }).count()).toBe(6)

    // 만들어진 게임의 설정 화면: 요일은 원본에서 바꾼다
    await page.goto(appUrl(`/store/tournaments/${made[0].id}`))
    await page.getByTestId('repeat-field').getByText('반복 게임으로 만들어진 게임입니다').waitFor({ timeout: 8000 })
    expect(await page.getByTestId('repeat-field').getByRole('button').count()).toBe(0)
    expect(await page.getByTestId('repeat-field').getByRole('link', { name: '원본 게임' }).getAttribute('href')).toBe(`#/store/tournaments/${source.id}`)
  })

  test('손님 첫 화면·매장 화면에는 오늘 게임만, 나머지는 일정표에 7일 모두 나온다', async () => {
    const page = guest.page
    await page.goto(appUrl('/'))
    const card = page.getByTestId('store-card').filter({ hasText: A })
    await card.waitFor({ timeout: 10000 })
    expect(await card.getByTestId('clock-row').filter({ hasText: 'DAILY TURBO' }).count(), '오늘 것 하나만').toBe(1)
    expect(await card.getByTestId('store-later').innerText()).toContain('이후 일정의 게임 6개')
    await page.goto(appUrl(`/s/${a.slug}`))
    await page.getByTestId('store-games').getByTestId('clock-row').first().waitFor({ timeout: 10000 })
    expect(await page.getByTestId('store-games').getByTestId('clock-row').filter({ hasText: 'DAILY TURBO' }).count()).toBe(1)
    // "일정표에서 보기"를 누르면 그 매장만 골라진 일정표가 열린다
    await page.getByTestId('store-later').click()
    await page.getByTestId('schedule-summary').waitFor({ timeout: 10000 })
    expect(await page.getByLabel('매장 선택').evaluate((el: any) => el.selectedOptions[0].textContent)).toBe(A)
    const days = page.getByTestId('schedule-day')
    await expect.poll(() => days.filter({ hasText: '게임' }).count(), { timeout: 8000 }).toBe(7)
    await days.nth(3).click()
    const row = page.getByTestId('schedule-list').getByTestId('schedule-game').filter({ hasText: 'DAILY TURBO' })
    await row.waitFor()
    expect(await row.getByTestId('schedule-time').innerText()).toBe('20:00')
  })
})

describe('스트럭쳐 공유', () => {
  test('한 매장이 공유하면 다른 매장이 미리 보고 가져올 수 있다', async () => {
    const pa = opA.page
    await pa.goto(appUrl('/store/structures'))
    const card = pa.getByTestId('structure-card').first()
    await card.waitFor({ timeout: 8000 })
    const name = await card.getByRole('link').first().innerText()
    await card.getByTestId('structure-share').click()
    await card.getByText('공유 중').waitFor({ timeout: 8000 })
    expect(await card.getByTestId('structure-share').innerText()).toBe('공유 끄기')

    const pb = opB.page
    await pb.goto(appUrl('/store/structures'))
    await pb.getByTestId('structure-import-open').click()
    const shared = pb.getByTestId('shared-structure').filter({ hasText: A }).filter({ hasText: name })
    await shared.waitFor({ timeout: 8000 })
    expect(await pb.getByTestId('shared-structure').filter({ hasText: B }).count(), '자기 매장 것은 목록에 없다').toBe(0)
    await shared.getByRole('button', { name: '미리 보기' }).click()
    expect(await shared.getByTestId('shared-rows').locator('li').count()).toBeGreaterThan(5)
    await pb.waitForTimeout(300)
    await shot(pb, 'extras2-import')
    await shared.getByRole('button', { name: '가져오기' }).click()
    await pb.waitForURL(/#\/store\/structures\/[0-9a-f-]{36}$/, { timeout: 10000 })
    const { data } = await b.c.from('structures').select('name').like('name', `%(${A})`)
    expect((data ?? []).map((r) => r.name)).toEqual([`${name} (${A})`])

    // 공유를 끄면 목록에서 사라진다
    await card.getByTestId('structure-share').click()
    await expect.poll(() => card.getByText('공유 중').count(), { timeout: 8000 }).toBe(0)
    expect(((await rpc(b.c, 'shared_structures')) as any[]).filter((s) => s.store_name === A)).toEqual([])
  })
})

describe('매장 색', () => {
  test('매장 설정에서 고른 색이 손님 화면의 매장 칸과 매장 화면에 띠로 보인다', async () => {
    const page = opA.page
    await page.goto(appUrl('/store/settings'))
    const field = page.getByTestId('accent-field')
    await field.waitFor({ timeout: 8000 })
    expect(await field.getByRole('radio', { checked: true }).innerText()).toBe('기본')
    await field.getByRole('radio', { name: '보라' }).click()
    await shot(page, 'extras2-accent-setting')
    await page.getByTestId('store-save').click()
    await toast(page, '매장 정보를 저장했습니다')

    const g = guest.page
    await g.goto(appUrl('/'))
    const card = g.getByTestId('store-card').filter({ hasText: A })
    await card.waitFor({ timeout: 10000 })
    expect(await card.getByTestId('store-accent').getAttribute('data-accent')).toBe('purple')
    expect(await card.getByTestId('store-accent').evaluate((el: any) => el.ownerDocument.defaultView.getComputedStyle(el).backgroundColor)).toBe('rgb(139, 127, 214)')
    expect(await g.getByTestId('store-card').filter({ hasText: B }).getByTestId('store-accent').evaluate((el: any) => el.ownerDocument.defaultView.getComputedStyle(el).backgroundColor)).toBe('rgb(240, 162, 58)')
    await g.goto(appUrl(`/s/${a.slug}`))
    await g.getByTestId('store-accent').waitFor({ timeout: 10000 })
    expect(await g.getByTestId('store-accent').evaluate((el: any) => el.ownerDocument.defaultView.getComputedStyle(el).borderBottomColor)).toBe('rgb(139, 127, 214)')
    await shot(g, 'extras2-accent-store')
  })

  test('색만 바꿔도 열려 있는 손님 화면이 새로 고치지 않고 따라온다', async () => {
    const g = guest.page
    const page = opA.page
    await page.getByTestId('accent-field').getByRole('radio', { name: '파랑' }).click()
    await page.getByTestId('store-save').click()
    await toast(page, '매장 정보를 저장했습니다')
    await expect.poll(() => g.getByTestId('store-accent').getAttribute('data-accent'), { timeout: 8000 }).toBe('blue')
    await g.goto(appUrl('/'))
    const card = g.getByTestId('store-card').filter({ hasText: A })
    await card.waitFor({ timeout: 10000 })
    await page.getByTestId('accent-field').getByRole('radio', { name: '보라' }).click()
    await page.getByTestId('store-save').click()
    await toast(page, '매장 정보를 저장했습니다')
    await expect.poll(() => card.getByTestId('store-accent').getAttribute('data-accent'), { timeout: 8000 }).toBe('purple')
  })
})

describe('매장 등록 신청', () => {
  test('손님 화면 아래의 링크로 들어가 신청하면 접수 화면이 나온다. 같은 신청을 다시 보내도 답은 같고 한 번만 쌓인다', async () => {
    const page = phone.page
    await page.goto(appUrl('/'))
    await page.getByTestId('lobby-summary').waitFor()
    await page.getByRole('link', { name: '매장 등록 신청' }).click()
    const form = page.getByTestId('apply-form')
    await form.waitFor()
    expect(await page.getByTestId('apply-submit').isDisabled()).toBe(true)
    await form.locator('input[name="store_name"]').fill('E2E 신청 매장')
    await form.locator('input[name="contact"]').fill('kakao: e2e-apply')
    await form.locator('input[name="region"]').fill('대전 서구')
    await form.locator('textarea[name="message"]').fill('TV 두 대로 쓰고 싶습니다')
    expect(await overflowX(page)).toBeLessThanOrEqual(0)
    expect(await lowContrast(page)).toEqual([])
    await shot(page, 'extras2-apply-390')
    await page.getByTestId('apply-submit').click()
    await page.getByTestId('apply-done').waitFor({ timeout: 8000 })
    expect(await page.getByTestId('apply-done').innerText()).toContain('신청이 접수되었습니다')

    // 접수 화면에서 새로 열면 다시 빈 양식이다
    await page.reload()
    await page.getByTestId('apply-form').locator('input[name="store_name"]').fill('e2e 신청 매장')
    await page.getByTestId('apply-form').locator('input[name="contact"]').fill('KAKAO: E2E-APPLY')
    await page.getByTestId('apply-submit').click()
    // 이미 접수된 연락처인지 알려 주지 않는다: 처음과 같은 접수 화면이 나온다
    await page.getByTestId('apply-done').waitFor({ timeout: 8000 })
    const list = (await rpc(await adminClient(), 'admin_applications')) as { contact: string }[]
    expect(list.filter((x) => x.contact.toLowerCase() === 'kakao: e2e-apply').length).toBe(1)
  })

  test('관리자 접수함에 신청이 보이고, 처리 상태를 바꾸고 지울 수 있다', async () => {
    const page = admin.page
    await page.getByRole('navigation', { name: '관리자 메뉴' }).getByRole('link', { name: '접수함' }).click()
    const item = page.getByTestId('application').filter({ hasText: 'E2E 신청 매장' })
    await item.waitFor({ timeout: 8000 })
    expect(await item.innerText()).toContain('kakao: e2e-apply')
    expect(await item.innerText()).toContain('대전 서구')
    expect(await item.innerText()).toContain('TV 두 대로 쓰고 싶습니다')
    expect(await item.innerText()).toContain('새 신청')
    await item.getByRole('button', { name: '처리함으로' }).click()
    await item.getByText('처리함', { exact: true }).waitFor({ timeout: 8000 })
    await item.getByRole('button', { name: '지우기' }).click()
    await confirmDialog(page, '지우기')
    await expect.poll(() => page.getByTestId('application').filter({ hasText: 'E2E 신청 매장' }).count(), { timeout: 8000 }).toBe(0)

    // 끝난 신청을 한꺼번에 지운다. 처리 전인 것은 남는다
    const api = await adminClient()
    for (const name of ['묶음 하나', '묶음 둘', '묶음 셋']) await rpc(guestApi(), 'apply_store', { p: { store_name: name, contact: `bulk ${name}` } })
    const rows = ((await rpc(api, 'admin_applications')) as { id: string; store_name: string }[]).filter((x) => x.store_name.startsWith('묶음'))
    await rpc(api, 'admin_set_application', { p_id: rows.find((x) => x.store_name === '묶음 하나')!.id, p_status: 'done' })
    await rpc(api, 'admin_set_application', { p_id: rows.find((x) => x.store_name === '묶음 둘')!.id, p_status: 'rejected' })
    await page.getByTestId('inbox-refresh').click()
    await page.getByTestId('application').filter({ hasText: '묶음 셋' }).waitFor({ timeout: 8000 })
    expect(await page.getByTestId('applications-clear-new').count(), '처리 전 신청이 몇 건 없을 때는 전부 지우기를 내놓지 않는다').toBe(0)
    await page.getByTestId('applications-clear-closed').click()
    await confirmDialog(page, '모두 지우기')
    await expect.poll(() => page.getByTestId('application').filter({ hasText: '묶음' }).allInnerTexts().then((t) => t.length), { timeout: 8000 }).toBe(1)
    expect(await page.getByTestId('application').filter({ hasText: '묶음 셋' }).count()).toBe(1)
    await rpc(api, 'admin_clear_applications', { p_scope: 'new' })
  })
})

describe('홍보물 신고', () => {
  test('손님이 홍보물을 열어 신고하면 관리자 접수함에 쌓이고, 관리자가 내리면 손님에게 보이지 않는다', async () => {
    const g = guest.page
    await g.goto(appUrl('/'))
    const poster = g.getByTestId('promo-card').filter({ hasText: '신고 시험 이벤트' })
    await poster.first().waitFor({ timeout: 10000 })
    await poster.first().click()
    await g.getByTestId('promo-report').click()
    const form = g.getByTestId('promo-report-form')
    await form.locator('select[name="report_reason"]').selectOption('wrong')
    await form.locator('textarea[name="report_detail"]').fill('당첨을 보장한다고 적혀 있습니다')
    await g.waitForTimeout(300)
    await shot(g, 'extras2-report')
    await g.getByTestId('promo-report-send').click()
    await closeNotice(g, '신고가 접수되었습니다', 'info')
    expect(await g.getByTestId('promo-report-form').count()).toBe(0)

    // 운영 화면의 미리 보기에는 신고가 없다
    await opA.page.goto(appUrl('/store/promos'))
    await opA.page.getByText('신고 시험 이벤트').first().waitFor({ timeout: 8000 })
    expect(await opA.page.getByTestId('promo-report').count()).toBe(0)

    const page = admin.page
    // 접수함을 열어 둔 채로 새 신고가 들어왔다: 새로 고침을 누르면 보인다
    await page.goto(appUrl('/admin/inbox'))
    await page.getByTestId('inbox-refresh').click()
    const report = page.getByTestId('report').filter({ hasText: '신고 시험 이벤트' })
    await report.waitFor({ timeout: 8000 })
    expect(await report.innerText()).toContain('신고 1건')
    expect(await report.innerText()).toContain(A)
    expect(await report.innerText()).toContain('사실과 다름')
    expect(await report.innerText()).toContain('당첨을 보장한다고 적혀 있습니다')
    await shot(page, 'extras2-inbox')
    await report.getByTestId('report-block').click()
    await report.getByText('내림', { exact: true }).waitFor({ timeout: 8000 })
    await g.keyboard.press('Escape')
    await expect.poll(async () => {
      await g.reload()
      await g.getByTestId('lobby-summary').waitFor()
      return g.getByTestId('promo-card').filter({ hasText: '신고 시험 이벤트' }).count()
    }, { timeout: 10000 }).toBe(0)
    await report.getByTestId('report-close').click()
    await expect.poll(() => page.getByTestId('report').filter({ hasText: '신고 시험 이벤트' }).count(), { timeout: 8000 }).toBe(0)
    const { data } = await a.c.from('promos').select('is_blocked').eq('id', promoId).single()
    expect(data?.is_blocked).toBe(true)
  })
})

describe('이용 통계와 화면 오류', () => {
  test('손님이 연 화면이 세어져 관리자 통계와 매장 대시보드에 나온다', async () => {
    const fresh = await newPage(browser)
    const g = fresh.page
    await g.goto(appUrl('/'))
    await g.getByTestId('lobby-summary').waitFor()
    await g.goto(appUrl('/schedule'))
    await g.getByTestId('schedule-summary').waitFor()
    await g.goto(appUrl(`/s/${a.slug}`))
    await g.getByTestId('store-accent').waitFor()
    await g.goto(appUrl(`/c/${clockId}`))
    await g.getByTestId('clock-face').waitFor()
    // 같은 탭에서 같은 화면을 다시 열어도 한 번만 센다
    await g.goto(appUrl(`/s/${a.slug}`))
    await g.getByTestId('store-accent').waitFor()
    // TV 화면은 세지 않는다
    await g.goto(appUrl(`/c/${clockId}?tv=1`))
    await g.getByTestId('clock-face').waitFor()
    await g.waitForTimeout(500)
    await fresh.context.close()

    const mine = (await rpc(a.c, 'my_usage')) as { day: string; store: number; clock: number }[]
    expect(mine[6].day).toBe(today)
    expect(mine[6].store).toBeGreaterThanOrEqual(1)
    const clockViews = mine[6].clock
    expect(clockViews).toBeGreaterThanOrEqual(1)

    const page = admin.page
    await page.getByRole('navigation', { name: '관리자 메뉴' }).getByRole('link', { name: '이용 통계' }).click()
    await page.getByTestId('usage-days').waitFor({ timeout: 8000 })
    expect(await page.getByTestId('usage-days').locator('tbody tr').count()).toBe(14)
    const tiles = await page.getByTestId('usage-tiles').locator('dd').allInnerTexts()
    expect(tiles.length).toBe(4)
    for (const t of tiles) expect(Number(t.replace(/,/g, ''))).toBeGreaterThanOrEqual(1)
    const row = page.getByTestId('usage-stores').locator('tbody tr').filter({ hasText: A })
    expect(Number(await row.locator('td').nth(1).innerText())).toBe(clockViews)
    expect(await overflowX(page)).toBeLessThanOrEqual(0)
    await shot(page, 'extras2-usage')

    await opA.page.goto(appUrl('/store'))
    await opA.page.getByTestId('usage-card').waitFor({ timeout: 8000 })
    expect(Number(await opA.page.getByTestId('usage-total').innerText())).toBe(mine.reduce((n, d) => n + d.store + d.clock, 0))
    await opA.page.getByTestId('usage-card').scrollIntoViewIfNeeded()
    await shot(opA.page, 'extras2-dashboard')
  })

  test('화면에서 난 오류가 관리자 접수함에 종류별로 쌓인다 (주소의 매장·게임 id 는 지운다)', async () => {
    const fresh = await newPage(browser)
    const g = fresh.page
    await g.goto(appUrl(`/c/${clockId}`))
    await g.getByTestId('clock-face').waitFor()
    for (let i = 0; i < 2; i++) {
      await g.evaluate('setTimeout(() => { throw new Error("E2E BOOM 오류 시험") }, 0)')
      await g.waitForTimeout(300)
    }
    // 서버가 돌려준 안내(ApiError)와 끊긴 연결은 보내지 않는다
    await g.evaluate('void Promise.reject(new TypeError("Failed to fetch"))')
    await g.waitForTimeout(500)
    expect(fresh.errors.filter((e) => e.includes('E2E BOOM')).length).toBe(2)
    await fresh.context.close()

    const page = admin.page
    await page.goto(appUrl('/admin/inbox'))
    await page.getByTestId('inbox-refresh').click()
    const item = page.getByTestId('client-error').filter({ hasText: 'E2E BOOM 오류 시험' })
    await item.waitFor({ timeout: 8000 })
    expect(await item.innerText()).toContain('Error: E2E BOOM 오류 시험')
    expect(await item.innerText()).toContain('2회')
    expect(await item.innerText()).toContain('#/c/:id')
    expect(await item.innerText()).not.toContain(clockId)
    expect(await item.innerText()).toMatch(/Chrome\/\d+ Windows|Chrome\/\d+ Linux|Chrome\/\d+ Macintosh/)
    expect(await page.getByTestId('client-error').filter({ hasText: 'Failed to fetch' }).count()).toBe(0)
    await item.getByRole('button', { name: '난 곳 보기' }).click()
    expect(await item.locator('pre').innerText()).toContain('E2E BOOM')
    await item.getByRole('button', { name: '지우기' }).click()
    await expect.poll(() => page.getByTestId('client-error').filter({ hasText: 'E2E BOOM' }).count(), { timeout: 8000 }).toBe(0)
  })
})

describe('새 클락 템플릿', () => {
  test('네온·종이 포스터 템플릿: 진행 중과 브레이크 장면에서 글자가 겹치거나 잘리지 않는다', async () => {
    const page = opA.page
    for (const [id, layout] of [['neon', 'lower'], ['paper', 'blinds']] as const) {
      await page.goto(appUrl(`/store/designs/new?template=${id}`))
      const preview = page.getByTestId('design-preview')
      await preview.getByTestId('clock-face').waitFor({ timeout: 10000 })
      expect(await preview.getByTestId('clock-face').getAttribute('data-layout')).toBe(layout)
      await page.getByRole('button', { name: '진행 중', exact: true }).click()
      expect(faceProblems(await faces(page)), `${id} 진행 중`).toEqual([])
      await preview.scrollIntoViewIfNeeded()
      await shot(page, `extras2-template-${id}`)
      await page.getByRole('button', { name: '브레이크', exact: true }).click()
      await expect.poll(() => preview.getByTestId('clock-face').getAttribute('data-break')).toBe('1')
      expect(faceProblems(await faces(page)), `${id} 브레이크`).toEqual([])
    }
  })
})

describe('관리자 계정', () => {
  test('서비스 설정에서 관리자를 추가하면 그 계정으로 로그인되고, 지우면 로그인되지 않는다', async () => {
    const page = admin.page
    const id = `e2eadmin${Math.random().toString(36).slice(2, 7)}`
    await page.goto(appUrl('/admin/settings'))
    const box = page.getByTestId('admin-accounts')
    await box.getByTestId('admin-account').first().waitFor({ timeout: 8000 })
    // 지금 로그인한 계정에는 "나" 표시가 있고 지우기 버튼이 없다
    const mine = box.getByTestId('admin-account').filter({ has: page.getByText('나', { exact: true }) })
    expect(await mine.count()).toBe(1)
    expect(await mine.getByRole('button', { name: '지우기' }).count()).toBe(0)

    await page.getByTestId('admin-add').click()
    await page.locator('input[name="admin_login_id"]').fill(id)
    await page.locator('input[name="admin_display_name"]').fill('시험 관리자')
    const password = await page.locator('input[name="admin_password"]').inputValue()
    expect(password.length).toBeGreaterThanOrEqual(12)
    await page.getByTestId('admin-create').click()
    await page.getByTestId('admin-issued').waitFor({ timeout: 8000 })
    expect(await page.getByTestId('admin-issued').innerText()).toContain(password)
    const row = box.getByTestId('admin-account').filter({ hasText: id })
    expect(await row.innerText()).toContain('시험 관리자')
    await shot(page, 'extras2-admin-accounts')

    const other = await newPage(browser)
    await signIn(other.page, 'admin', id, password)
    await other.page.getByRole('navigation', { name: '관리자 메뉴' }).waitFor({ timeout: 10000 })
    await other.context.close()

    await row.getByRole('button', { name: '지우기' }).click()
    await confirmDialog(page, '지우기')
    await expect.poll(() => box.getByTestId('admin-account').filter({ hasText: id }).count(), { timeout: 8000 }).toBe(0)
    const again = await newPage(browser)
    await signIn(again.page, 'admin', id, password)
    await again.page.getByRole('alert').filter({ hasText: '아이디 또는 비밀번호가 맞지 않습니다' }).waitFor({ timeout: 8000 })
    await again.context.close()
  })
})

describe('공지와 이용 안내', () => {
  test('관리자가 적은 공지가 손님 화면 어디에서나 보이고, 이용 안내 화면이 있다', async () => {
    await rpc(await adminClient(), 'admin_set_setting', { p_key: 'notice', p_value: 'E2E 공지: 오늘 밤 2시에 잠시 점검합니다' })
    const page = phone.page
    for (const path of ['/', '/schedule', `/s/${a.slug}`, '/terms', '/apply']) {
      await page.goto(appUrl(path))
      await page.reload()
      await page.getByTestId('site-notice').waitFor({ timeout: 10000 })
      expect(await page.getByTestId('site-notice').innerText(), path).toBe('E2E 공지: 오늘 밤 2시에 잠시 점검합니다')
      expect(await page.getByTestId('site-notice').count(), path).toBe(1)
    }
    await page.goto(appUrl('/'))
    await page.getByRole('link', { name: '이용 안내' }).click()
    await page.getByTestId('terms').waitFor()
    expect(await page.getByTestId('terms').innerText()).toContain('손님은 가입이나 로그인 없이 봅니다')
    expect(await overflowX(page)).toBeLessThanOrEqual(0)
    expect(await lowContrast(page)).toEqual([])
    await shot(page, 'extras2-terms-390')
    await rpc(await adminClient(), 'admin_set_setting', { p_key: 'notice', p_value: '' })
  })

  test('화면 오류가 없다', () => {
    expect([...phone.errors, ...opA.errors, ...opB.errors, ...admin.errors, ...guest.errors]).toEqual([])
  })
})
