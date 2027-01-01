// 멀티 클락: 그룹 동시 조작, 클락마다 창 하나씩 열기(운영자·손님), 창 자리 레이아웃 저장, 조작 창, 방송용 화면.
import type { Browser, BrowserContext, Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { adminClient, makeStore, rpc, type ApiStore } from '../api/helpers.ts'
import { appUrl, faceProblems, faces, launch, newPage, overflowX, shot, signIn } from './helpers.ts'

let browser: Browser
let store: ApiStore
let other: ApiStore
let op: { context: BrowserContext; page: Page; errors: string[] }
let guest: { context: BrowserContext; page: Page; errors: string[] }
const clock: Record<'A' | 'B' | 'C' | 'SIDE', string> = { A: '', B: '', C: '', SIDE: '' }

const toast = (page: Page, text: string) => page.getByRole('status').filter({ hasText: text }).first().waitFor({ timeout: 8000 })
const dialog = (page: Page) => page.getByRole('dialog')
const rowStatus = (label: string) => op.page.getByTestId('store-clock').filter({ hasText: label }).getByTestId('clock-row').getAttribute('data-status')
const expectRow = (label: string, status: string) => expect.poll(() => rowStatus(label), { timeout: 6000, message: `${label} 이(가) ${status}` }).toBe(status)

// ── 창 ──
/** 클락만 보이는 창(…#/c/{id}?tv=1)으로 열린 것들 */
const viewPages = (ctx: BrowserContext) => ctx.pages().filter((p) => /#\/c\/[0-9a-f-]{36}\?tv=1/.test(p.url()))
const viewPage = (ctx: BrowserContext, id: string) => ctx.pages().find((p) => p.url().includes(`#/c/${id}?tv=1`))
const expectWindows = (ctx: BrowserContext, n: number) => expect.poll(() => viewPages(ctx).length, { timeout: 8000, message: `창 ${n}개` }).toBe(n)
/** 창의 자리 [x, y, 바깥 너비, 바깥 높이] */
const geometry = (p: Page) => p.evaluate('[window.screenX, window.screenY, window.outerWidth, window.outerHeight]') as Promise<number[]>
const faceState = (p: Page) => p.getByTestId('clock-face').getAttribute('data-state')
const row = (page: Page, label: string) => page.getByTestId('multi-row').filter({ hasText: label })
const rowOpen = (page: Page, label: string) => row(page, label).getByTestId('window-state').getAttribute('data-open')
const counter = (page: Page) => page.getByTestId('multi-count').innerText()
const expectCounter = (page: Page, text: string) => expect.poll(() => counter(page), { timeout: 8000 }).toBe(text)
const near = (a: number[], b: number[], tol = 3) => a.length === b.length && a.every((n, i) => Math.abs(n - b[i]) <= tol)
/** 새로 열리는 창에서 난 오류도 함께 모은다 */
const track = (ctx: BrowserContext, errors: string[]) => ctx.on('page', (p) => {
  p.on('pageerror', (err) => errors.push(`창 pageerror: ${err.message}`))
  p.on('console', (msg) => {
    if (msg.type() === 'error' && !/Failed to load resource/.test(msg.text())) errors.push(`창 console: ${msg.text()}`)
  })
})
let sideKey = ''
/** 목록의 줄 순서: ['A', 'B', 'C', 'SIDE'] 같은 모양 */
const rowKeys = (page: Page) => page.getByTestId('multi-row').evaluateAll((rows) => rows.map((r: any) => r.textContent.includes('STAFF ONLY') ? 'SIDE' : /TABLE ([ABC])/.exec(r.textContent)?.[1] ?? '?')) as Promise<(keyof typeof clock)[]>
/** 화면(1366 × 768)을 2 × 2 로 나눈 칸 */
const GRID = [[0, 0, 683, 384], [683, 0, 683, 384], [0, 384, 683, 384], [683, 384, 683, 384]]

beforeAll(async () => {
  // 창 자리를 재려면 화면 없는 크롬의 가상 모니터가 시험 화면(1366 × 768)보다 커야 한다.
  // 기본값(800 × 600)에서는 창이 모니터 안으로 끌려와 요청한 자리와 달라진다.
  browser = await launch(['--screen-info={1920x1200}'])
  const admin = await adminClient()
  store = await makeStore(admin, 'multi')
  other = await makeStore(admin, 'rival')
  const main = await rpc(store.c, 'create_tournament', { p: { name: 'GROUP EVENT', clock_label: 'TABLE A' } })
  clock.A = main.clock_id
  clock.B = await rpc<string>(store.c, 'add_clock', { p_tournament_id: main.tournament_id, p_label: 'TABLE B' })
  clock.C = await rpc<string>(store.c, 'add_clock', { p_tournament_id: main.tournament_id, p_label: 'TABLE C' })
  // 비공개 게임: 손님 목록에는 없고, TV 용 주소에 열쇠가 있어야 보인다
  clock.SIDE = (await rpc(store.c, 'create_tournament', { p: { name: 'STAFF ONLY', is_public: false } })).clock_id

  op = await newPage(browser)
  guest = await newPage(browser)
  track(op.context, op.errors)
  track(guest.context, guest.errors)
  await signIn(op.page, 'store', store.loginId, store.password)
  await op.page.getByTestId('store-name').waitFor()
})

afterAll(async () => {
  await browser?.close()
})

describe('클락 그룹 동시 조작', () => {
  test('그룹을 만들어 두 클락을 한 번에 시작·일시정지·재개·다음 레벨로 보낸다', async () => {
    const page = op.page
    await page.goto(appUrl('/store/clocks'))
    await page.getByTestId('group-new').click()
    await page.locator('input[name="group_name"]').fill('A·B 테이블')
    for (const label of ['TABLE A', 'TABLE B']) await dialog(page).locator('label').filter({ hasText: label }).locator('input[type="checkbox"]').check()
    await page.getByTestId('group-save').click()
    await toast(page, '그룹을 만들었습니다')
    const group = page.getByTestId('group-row').filter({ hasText: 'A·B 테이블' })
    await expect.poll(() => group.getByTestId('group-summary').textContent(), { timeout: 6000 }).toBe('클락 2개 · 예정 2')

    await group.getByTestId('group-start').click()
    await toast(page, '모두 시작: 클락 2개에 적용했습니다')
    await expectRow('TABLE A', 'running')
    await expectRow('TABLE B', 'running')
    expect(await rowStatus('TABLE C')).toBe('scheduled')   // 그룹 밖의 클락은 그대로

    await group.getByTestId('group-pause').click()
    await expectRow('TABLE A', 'paused')
    await expectRow('TABLE B', 'paused')
    await group.getByTestId('group-resume').click()
    await expectRow('TABLE A', 'running')
    await expectRow('TABLE B', 'running')

    await group.getByTestId('group-next').click()
    await toast(page, '다음 레벨: 클락 2개에 적용했습니다')
    await expect.poll(() => page.getByTestId('store-clock').filter({ hasText: 'TABLE A' }).textContent(), { timeout: 6000 }).toContain('LEVEL 2')
    await expect.poll(() => page.getByTestId('store-clock').filter({ hasText: 'TABLE B' }).textContent(), { timeout: 6000 }).toContain('LEVEL 2')
    expect(await group.getByTestId('group-summary').textContent()).toBe('클락 2개 · 진행 2')
    await shot(page, 'multi-groups')
  })

  test('다른 매장은 이 그룹을 조작할 수 없다', async () => {
    const { data } = await store.c.from('clock_groups').select('id')
    const groupId = data![0].id as string
    expect(await rpc(other.c, 'group_command', { p_group_id: groupId, p_cmd: 'pause' })).toEqual({ ok: false, error: 'not_found' })
    const moved = await other.c.from('tournament_clocks').update({ group_id: null }).eq('id', clock.A).select('id')
    expect(moved.data ?? []).toEqual([])
    await op.page.waitForTimeout(500)
    expect(await rowStatus('TABLE A')).toBe('running')
  })

  test('그룹에 클락을 더 넣고, 그룹을 지워도 클락은 그대로다', async () => {
    const page = op.page
    const group = page.getByTestId('group-row').filter({ hasText: 'A·B 테이블' })
    await group.getByRole('button', { name: '편집' }).click()
    await dialog(page).locator('label').filter({ hasText: 'TABLE C' }).locator('input[type="checkbox"]').check()
    await page.getByTestId('group-save').click()
    await toast(page, '그룹을 저장했습니다')
    await expect.poll(() => group.getByTestId('group-summary').textContent(), { timeout: 6000 }).toBe('클락 3개 · 진행 2 · 예정 1')

    await group.getByRole('button', { name: '삭제' }).click()
    await dialog(page).getByRole('button', { name: '삭제' }).click()
    await toast(page, '그룹을 삭제했습니다')
    expect(await page.getByTestId('group-row').count()).toBe(0)
    expect(await rowStatus('TABLE A')).toBe('running')
    expect(await rowStatus('TABLE C')).toBe('scheduled')
  })
})

describe('운영자용 멀티 클락: 클락마다 창 하나', () => {
  test('고른 클락마다 창이 하나씩 열린다 (한 화면을 나눠 쓰지 않는다)', async () => {
    const page = op.page
    await page.goto(appUrl('/store/multi'))
    await page.getByRole('button', { name: '모든 클락 고르기' }).click()
    await expect.poll(() => page.getByTestId('multi-row').count(), { timeout: 8000 }).toBe(4)
    expect(await counter(page)).toBe('열린 창 0 / 4')
    // 여는 화면 자체에는 클락 화면이 없다. 목록과 조작 버튼뿐이다.
    expect(await page.getByTestId('clock-face').count()).toBe(0)

    await page.getByTestId('multi-open').click()
    await expectWindows(op.context, 4)
    for (const [key, id] of Object.entries(clock)) {
      const label = key === 'SIDE' ? 'STAFF ONLY' : `TABLE ${key}`
      const w = viewPage(op.context, id)!
      expect(w, `${label} 창`).toBeTruthy()
      await w.getByTestId('clock-face').waitFor({ timeout: 8000 })
      // 창 하나에 클락 하나, 그 클락만
      expect(await w.getByTestId('clock-face').count(), label).toBe(1)
      expect(await w.getByTestId('face-title').innerText(), label).toContain(label)
      expect(await w.evaluate('window.name'), label).toBe(`pc-view-${id}`)
      expect(await w.title(), `${label} 창 제목`).toContain(label)
      // 창에는 메뉴도 조작 버튼도 없다
      expect(await w.locator('header, nav, a[href], [data-testid^="cmd-"], [data-testid="quick-start"]').count(), label).toBe(0)
    }
    // 비공개 게임의 창은 전용 열쇠가 든 주소로 열린다
    sideKey = /[?&]k=([0-9a-f]{16,64})/.exec(viewPage(op.context, clock.SIDE)!.url())?.[1] ?? ''
    expect(sideKey).not.toBe('')
    expect(viewPage(op.context, clock.A)!.url()).not.toContain('k=')

    await expectCounter(page, '열린 창 4 / 4')
    for (const label of ['TABLE A', 'TABLE B', 'TABLE C', 'STAFF ONLY']) expect(await rowOpen(page, label), label).toBe('1')

    // 창 4개가 화면(1366 × 768)을 2 × 2 로 나눠, 목록 순서대로 겹치지 않게 놓인다
    for (const [i, key] of (await rowKeys(page)).entries()) {
      const got = await geometry(viewPage(op.context, clock[key])!)
      expect(near(got, GRID[i]), `${key} 창 자리 ${JSON.stringify(got)} ≠ ${JSON.stringify(GRID[i])}`).toBe(true)
    }
    const w = viewPage(op.context, clock.A)!
    await w.evaluate('document.fonts.ready')
    await w.waitForTimeout(600)
    expect(faceProblems(await faces(w))).toEqual([])
    await shot(w, 'window-view')
    await shot(page, 'multi-store-windows')
  })

  test('목록에서 조작하면 그 창이 바로 따라오고, 다시 열어도 창이 늘거나 새로 고쳐지지 않는다', async () => {
    const page = op.page
    const c = viewPage(op.context, clock.C)!
    expect(await faceState(c)).toBe('scheduled')
    await row(page, 'TABLE C').getByTestId('quick-start').click()
    await expect.poll(() => faceState(c), { timeout: 6000 }).toBe('running')
    expect(await faceState(viewPage(op.context, clock.SIDE)!), '다른 창은 그대로').toBe('scheduled')

    // 창마다 표시를 해 두고 다시 연다: 같은 창이 앞으로 올 뿐이다
    for (const p of viewPages(op.context)) await p.evaluate('window.__mark = 1')
    expect(await row(page, 'TABLE C').getByTestId('window-open').innerText()).toBe('창 앞으로')
    await row(page, 'TABLE C').getByTestId('window-open').click()
    await page.getByTestId('multi-open').click()
    await page.waitForTimeout(800)
    expect(viewPages(op.context).length).toBe(4)
    for (const p of viewPages(op.context)) expect(await p.evaluate('window.__mark'), p.url()).toBe(1)
  })

  test('사용자가 옮겨 둔 창은 다시 열어도 제자리에 있고, “창 나란히 놓기”를 눌러야 바둑판으로 돌아온다', async () => {
    const page = op.page
    const b = viewPage(op.context, clock.B)!
    await b.evaluate('window.moveTo(120, 90); window.resizeTo(520, 320)')
    await expect.poll(() => geometry(b), { timeout: 3000 }).toEqual([120, 90, 520, 320])
    await page.getByTestId('multi-open').click()
    await page.waitForTimeout(600)
    expect(await geometry(b), 'TV 로 옮겨 둔 창이 끌려오지 않는다').toEqual([120, 90, 520, 320])
    await page.getByRole('button', { name: '창 나란히 놓기' }).click()
    const slot = GRID[(await rowKeys(page)).indexOf('B')]
    await expect.poll(async () => near(await geometry(b), slot), { timeout: 3000 }).toBe(true)
  })

  test('여는 화면을 새로 고쳐도 열린 창을 알고, 창을 하나씩·한꺼번에 닫는다. 목록에서 빼면 그 창도 닫힌다', async () => {
    const page = op.page
    await page.reload()
    await expect.poll(() => page.getByTestId('multi-row').count(), { timeout: 8000 }).toBe(4)
    await expectCounter(page, '열린 창 4 / 4')

    await row(page, 'TABLE B').getByTestId('window-close').click()
    await expectWindows(op.context, 3)
    expect(viewPage(op.context, clock.B)).toBeUndefined()
    await expect.poll(() => rowOpen(page, 'TABLE B'), { timeout: 6000 }).toBe('0')
    await expectCounter(page, '열린 창 3 / 4')

    // 사용자가 창의 X 를 눌러 닫아도 목록이 안다
    await viewPage(op.context, clock.C)!.close()
    await expect.poll(() => rowOpen(page, 'TABLE C'), { timeout: 8000 }).toBe('0')

    // 닫힌 창만 다시 연다
    await row(page, 'TABLE B').getByTestId('window-open').click()
    await expectWindows(op.context, 3)
    await expect.poll(() => rowOpen(page, 'TABLE B'), { timeout: 6000 }).toBe('1')

    // 목록에서 빼면 창도 닫힌다
    await row(page, 'TABLE A').getByRole('button', { name: /목록에서 빼기/ }).click()
    await expect.poll(() => page.getByTestId('multi-row').count(), { timeout: 3000 }).toBe(3)
    await expect.poll(() => viewPage(op.context, clock.A), { timeout: 6000 }).toBeUndefined()

    await page.getByTestId('multi-close').click()
    await expectWindows(op.context, 0)
    await expectCounter(page, '열린 창 0 / 3')
  })

  test('순서와 열 수를 바꾸면 창 자리가 따라가고, 새로 고쳐도 유지된다', async () => {
    const page = op.page
    await page.getByTestId('multi-pick').click()
    await dialog(page).getByRole('button', { name: '모두 선택' }).click()
    await page.getByTestId('multi-apply').click()
    await expect.poll(() => page.getByTestId('multi-row').count(), { timeout: 3000 }).toBe(4)

    const order = () => rowKeys(page)
    const before = await order()
    // 맨 앞이 아닌 줄 하나를 한 칸 앞으로
    const mover = before[before.length - 1]
    await page.getByTestId('multi-row').last().getByRole('button', { name: /앞으로 옮기기/ }).click()
    await expect.poll(async () => (await order()).indexOf(mover), { timeout: 3000 }).toBe(before.length - 2)
    const moved = await order()

    await page.locator('select[aria-label="창을 나눠 놓을 열 수"]').selectOption('1')
    await page.reload()
    await expect.poll(() => page.getByTestId('multi-row').count(), { timeout: 8000 }).toBe(4)
    expect(await order()).toEqual(moved)
    expect(page.url()).toContain('cols=1')

    // 1열: 목록 순서대로 위에서 아래로 쌓인다
    await page.getByTestId('multi-open').click()
    await expectWindows(op.context, 4)
    for (const [i, key] of moved.entries()) {
      const got = await geometry(viewPage(op.context, clock[key])!)
      expect(near(got, [0, i * 192, 1366, 192]), `${key} 자리 ${JSON.stringify(got)}`).toBe(true)
    }
    await page.getByTestId('multi-close').click()
    await expectWindows(op.context, 0)
    await page.locator('select[aria-label="창을 나눠 놓을 열 수"]').selectOption('0')
  })

  test('브라우저가 창을 막으면 안내하고, 하나씩 열거나 허용한 뒤 다시 열 수 있다', async () => {
    const page = op.page
    // 브라우저의 팝업 차단을 흉내 낸다: 한 번 누를 때 첫 창만 열리고 나머지는 막힌다
    await page.evaluate(`(() => {
      const real = window.open.bind(window)
      let n = 0
      window.__realOpen = real
      window.open = (...args) => (n++ === 0 ? real(...args) : null)
    })()`)
    await page.getByTestId('multi-open').click()
    const note = page.getByTestId('windows-blocked')
    await note.waitFor({ timeout: 5000 })
    expect(await note.innerText()).toContain('창 3개를 막았습니다')
    await expectWindows(op.context, 1)
    await expectCounter(page, '열린 창 1 / 4')
    await shot(page, 'multi-blocked')

    // 줄의 "창 열기"는 한 번에 하나라서 열린다
    await page.evaluate('window.open = window.__realOpen')
    const closed = page.getByTestId('multi-row').filter({ has: page.locator('[data-testid="window-state"][data-open="0"]') })
    await closed.first().getByTestId('window-open').click()
    await expectWindows(op.context, 2)
    await expect.poll(() => note.innerText(), { timeout: 6000 }).toContain('창 2개를 막았습니다')

    // 팝업을 허용한 뒤 "막힌 창 다시 열기"
    await note.getByRole('button', { name: '막힌 창 다시 열기' }).click()
    await expectWindows(op.context, 4)
    await expectCounter(page, '열린 창 4 / 4')
    await expect.poll(() => note.count(), { timeout: 6000 }).toBe(0)
  })

  test('레이아웃: 창을 놓아 둔 자리까지 저장했다가, 불러오면 그 자리에 창이 열린다', async () => {
    const page = op.page
    // 창 하나를 다른 자리로 옮겨 둔다 (TV 로 끌어다 놓은 것처럼)
    const a = viewPage(op.context, clock.A)!
    await a.evaluate('window.moveTo(140, 60); window.resizeTo(560, 330)')
    await expect.poll(() => geometry(a), { timeout: 3000 }).toEqual([140, 60, 560, 330])
    const before = new Map<string, number[]>()
    for (const id of Object.values(clock)) before.set(id, await geometry(viewPage(op.context, id)!))
    await page.waitForTimeout(2200)   // 창들이 새 자리를 알려 올 때까지 (1.5초마다 묻는다)

    await page.getByTestId('multi-layouts').click()
    await page.locator('input[name="layout_name"]').fill('메인 홀')
    await page.getByTestId('layout-save').click()
    await toast(page, '레이아웃을 저장했습니다')
    expect(await page.getByTestId('layout-row').innerText()).toContain('클락 4개 · 자동 배치 · 창 자리 4개 기억')
    const saved = await store.c.from('multi_layouts').select('config').eq('name', '메인 홀').single()
    expect(saved.data!.config.pos[clock.A]).toEqual([140, 60, 560, 330])
    await dialog(page).getByRole('button', { name: '닫기' }).first().click()

    // 창을 모두 닫고 목록도 바꾼다
    await page.getByTestId('multi-close').click()
    await expectWindows(op.context, 0)
    await row(page, 'TABLE C').getByRole('button', { name: /목록에서 빼기/ }).click()
    await expect.poll(() => page.getByTestId('multi-row').count(), { timeout: 3000 }).toBe(3)

    // 불러오면 목록이 돌아오고, 창이 저장한 자리에 열린다
    await page.getByTestId('multi-layouts').click()
    await page.getByTestId('layout-row').filter({ hasText: '메인 홀' }).getByRole('button', { name: '불러와서 열기' }).click()
    await toast(page, '레이아웃을 불러왔습니다')
    await expect.poll(() => page.getByTestId('multi-row').count(), { timeout: 3000 }).toBe(4)
    await expectWindows(op.context, 4)
    for (const [id, rect] of before) {
      const got = await geometry(viewPage(op.context, id)!)
      expect(near(got, rect), `불러온 자리 ${JSON.stringify(got)} ≠ 저장한 자리 ${JSON.stringify(rect)}`).toBe(true)
    }

    // 다른 매장에는 이 레이아웃이 보이지 않는다
    const { data } = await other.c.from('multi_layouts').select('id')
    expect(data).toEqual([])
  })

  test('조작 창: 메뉴 없이 조작 화면만 있는 창이 따로 열리고, 거기서 조작하면 클락 창이 따라온다', async () => {
    const page = op.page
    const [ctl] = await Promise.all([op.context.waitForEvent('page'), row(page, 'TABLE C').getByTestId('window-control').click()])
    await ctl.getByTestId('cmd-pause').waitFor({ timeout: 8000 })
    expect(ctl.url()).toContain(`#/store/clocks/${clock.C}?win=1`)
    expect(await ctl.evaluate('window.name')).toBe(`pc-ctl-${clock.C}`)
    expect(await ctl.locator('nav[aria-label="매장 메뉴"]').count(), '조작 창에는 매장 메뉴가 없다').toBe(0)
    expect(await overflowX(ctl)).toBeLessThanOrEqual(1)
    await shot(ctl, 'window-control')

    const view = viewPage(op.context, clock.C)!
    expect(await faceState(view)).toBe('running')
    await ctl.getByTestId('cmd-pause').click()
    await expect.poll(() => faceState(view), { timeout: 6000 }).toBe('paused')
    // 조작 창은 클락 창 수에 들어가지 않는다
    expect(await counter(page)).toBe('열린 창 4 / 4')
    await ctl.close()
    await page.getByTestId('multi-close').click()
    await expectWindows(op.context, 0)
  })
})

describe('손님 멀티뷰: 게임마다 창 하나', () => {
  test('목록에서 고른 게임이 창으로 하나씩 열리고, 창에는 운영 버튼이 없다', async () => {
    const page = guest.page
    await page.goto(appUrl('/'))
    await page.getByRole('button', { name: '여러 게임을 창으로 띄우기' }).click()
    for (const label of ['TABLE A', 'TABLE B']) await page.getByLabel(`GROUP EVENT ${label} 선택`).check()
    await page.getByTestId('lobby-open-windows').click()
    await expectWindows(guest.context, 2)

    // 열린 창을 관리하는 화면으로 넘어와 있다
    await expect.poll(() => page.url(), { timeout: 5000 }).toContain('#/multi?ids=')
    await expect.poll(() => page.getByTestId('multi-row').count(), { timeout: 8000 }).toBe(2)
    await expectCounter(page, '열린 창 2 / 2')
    expect(await page.getByTestId('clock-face').count(), '이 화면에는 클락 화면이 없다').toBe(0)
    // 손님 화면의 틀(머리줄·메뉴) 안에 있다
    expect(await page.locator('nav[aria-label="메뉴"]').count()).toBe(1)
    expect(await page.locator('[data-testid="quick-start"], [data-testid^="cmd-"], [data-testid="window-control"]').count()).toBe(0)
    expect(await page.getByRole('button', { name: /일시정지|재개|다음 레벨|^시작$/ }).count()).toBe(0)

    for (const id of [clock.A, clock.B]) {
      const w = viewPage(guest.context, id)!
      await w.getByTestId('clock-face').waitFor({ timeout: 8000 })
      expect(await w.getByTestId('clock-face').count()).toBe(1)
      expect(await w.locator('header, nav, a[href], [data-testid^="cmd-"], [data-testid="quick-start"]').count()).toBe(0)
    }
    // 두 창이 화면을 좌우로 나눠 쓴다
    expect(near(await geometry(viewPage(guest.context, clock.A)!), [0, 0, 683, 768])).toBe(true)
    expect(near(await geometry(viewPage(guest.context, clock.B)!), [683, 0, 683, 768])).toBe(true)
    await shot(page, 'multi-guest-windows')

    // 운영자가 일시정지하면 손님 창에도 바로 반영된다
    const a = viewPage(guest.context, clock.A)!
    const was = await faceState(a)
    expect((await rpc(store.c, 'clock_command', { p_clock_id: clock.A, p_cmd: was === 'running' ? 'pause' : 'resume' })).ok).toBe(true)
    await expect.poll(() => faceState(a), { timeout: 6000 }).toBe(was === 'running' ? 'paused' : 'running')

    await page.getByTestId('multi-close').click()
    await expectWindows(guest.context, 0)
  })

  test('매장 화면의 “창으로 띄우기”는 그 매장의 공개 게임만 연다. 비공개 게임은 열쇠가 있어야 창이 열린다', async () => {
    const page = guest.page
    await page.goto(appUrl(`/s/${store.slug}`))
    await page.getByTestId('store-open-windows').click()
    await expectWindows(guest.context, 3)
    expect(viewPage(guest.context, clock.SIDE), '비공개 게임은 열리지 않는다').toBeUndefined()
    await expect.poll(() => page.getByTestId('multi-row').count(), { timeout: 8000 }).toBe(3)
    await page.getByTestId('multi-close').click()
    await expectWindows(guest.context, 0)

    // 열쇠 없이 비공개 게임을 고른 주소
    await page.goto(appUrl(`/multi?ids=${clock.SIDE}`))
    await page.getByText('볼 수 있는 게임이 없습니다').waitFor({ timeout: 8000 })
    expect(await page.getByTestId('multi-open').count()).toBe(0)

    // 매장이 알려 준 열쇠가 있으면 창이 열리고, 그 창에도 조작 버튼은 없다
    await page.goto(appUrl(`/multi?ids=${clock.SIDE}&k=${clock.SIDE}:${sideKey}`))
    await expect.poll(() => page.getByTestId('multi-row').count(), { timeout: 8000 }).toBe(1)
    await page.getByTestId('multi-open').click()
    await expectWindows(guest.context, 1)
    const w = viewPage(guest.context, clock.SIDE)!
    await w.getByTestId('clock-face').waitFor({ timeout: 8000 })
    expect(await w.getByTestId('face-title').innerText()).toContain('STAFF ONLY')
    expect(await w.locator('[data-testid^="cmd-"], [data-testid="quick-start"]').count()).toBe(0)
    await page.getByTestId('multi-close').click()
    await expectWindows(guest.context, 0)
  })
})

describe('창 하나의 화면', () => {
  test('방송용 화면(클락 하나, ?tv=1): 메뉴 없이 화면을 채우고, 가만히 두면 커서와 버튼이 숨고, 전체 화면으로 바꿀 수 있다', async () => {
    const page = guest.page
    const cursor = () => page.evaluate(`getComputedStyle(document.querySelector('[data-testid="clock-face"]')).cursor`)
    const isFullscreen = () => page.evaluate('document.fullscreenElement !== null')
    for (const size of [{ width: 1920, height: 1080 }, { width: 3840, height: 2160 }]) {
      await page.setViewportSize(size)
      await page.goto(appUrl(`/c/${clock.A}?tv=1`))
      const face = page.getByTestId('clock-face')
      await face.waitFor({ timeout: 8000 })
      // 메뉴·머리줄·조작 버튼 없이 클락만 화면 전체를 쓴다 (16:9)
      expect(await page.locator('header, nav, a[href]').count(), `${size.width} 메뉴`).toBe(0)
      expect(await page.locator('[data-testid^="cmd-"]').count()).toBe(0)
      const box = (await face.boundingBox())!
      expect(box.width, `${size.width} 너비`).toBeGreaterThanOrEqual(size.width - 2)
      expect(box.height, `${size.width} 높이`).toBeGreaterThanOrEqual(size.height - 2)
      expect(faceProblems(await faces(page)), `${size.width}`).toEqual([])
    }
    await page.setViewportSize({ width: 1920, height: 1080 })

    // 마우스를 움직이면 버튼이 보이고, 가만히 두면 커서와 함께 사라진다
    await page.mouse.move(400, 400)
    await page.mouse.move(420, 410)
    const button = page.getByRole('button', { name: '전체 화면', exact: true })
    await button.waitFor()
    const shown = () => button.evaluate((el: any) => el.ownerDocument.defaultView.getComputedStyle(el.parentElement).opacity)
    await expect.poll(shown, { timeout: 3000 }).toBe('1')
    expect(await cursor()).not.toBe('none')
    await expect.poll(cursor, { timeout: 6000, message: '가만히 두면 커서가 숨는다' }).toBe('none')
    await expect.poll(shown, { timeout: 3000 }).toBe('0')
    await shot(page, 'tv-idle')

    // 다시 움직여 전체 화면으로 바꿨다가 돌아온다
    await page.mouse.move(600, 500)
    await expect.poll(cursor, { timeout: 3000 }).not.toBe('none')
    await button.click()
    await expect.poll(isFullscreen, { timeout: 5000, message: '전체 화면이 된다' }).toBe(true)
    await page.mouse.move(640, 520)
    await page.getByRole('button', { name: '전체 화면 끝내기' }).click()
    await expect.poll(isFullscreen, { timeout: 5000 }).toBe(false)
  })


  test('창을 작게 나눠 놓아도 (12개를 4열로, 1열로 길게) 클락이 겹치거나 잘리지 않는다', async () => {
    const page = guest.page
    // 풀HD 를 4열 × 3행으로 나눈 창의 안쪽 크기, 노트북을 2 × 2 로 나눈 크기, 1열로 쌓은 납작한 창
    for (const size of [{ width: 464, height: 306 }, { width: 667, height: 344 }, { width: 1350, height: 152 }, { width: 320, height: 240 }]) {
      await page.setViewportSize(size)
      for (const id of [clock.A, clock.C]) {
        await page.goto(appUrl(`/c/${id}?tv=1`))
        await page.getByTestId('face-timer').waitFor({ timeout: 8000 })
        await page.evaluate('document.fonts.ready')
        await page.waitForTimeout(500)
        expect(faceProblems(await faces(page)), `${size.width} × ${size.height}`).toEqual([])
        expect(await overflowX(page)).toBeLessThanOrEqual(1)
      }
      await shot(page, `window-small-${size.width}x${size.height}`)
    }
    await page.setViewportSize({ width: 1366, height: 768 })
  })

  test('휴대폰·태블릿 폭에서도 창을 여는 화면이 넘치지 않고, 화면 오류가 없었다', async () => {
    await op.page.goto(appUrl(`/store/multi?ids=${Object.values(clock).join(',')}`))
    await guest.page.goto(appUrl(`/multi?ids=${clock.A},${clock.B},${clock.C}`))
    for (const size of [{ width: 390, height: 844 }, { width: 1024, height: 768 }, { width: 1920, height: 1080 }]) {
      for (const [name, page, rows] of [['store', op.page, 4], ['guest', guest.page, 3]] as const) {
        await page.setViewportSize(size)
        await expect.poll(() => page.getByTestId('multi-row').count(), { timeout: 8000 }).toBe(rows)
        await page.waitForTimeout(300)
        expect(await overflowX(page), `${name} ${size.width}`).toBeLessThanOrEqual(1)
        await shot(page, `multi-${name}-${size.width}`)
      }
    }
    expect(op.errors).toEqual([])
    expect(guest.errors).toEqual([])
  })
})
