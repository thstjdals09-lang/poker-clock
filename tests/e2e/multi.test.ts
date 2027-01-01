// 멀티 클락: 그룹 동시 조작, 운영자용 멀티 화면, 레이아웃 저장, TV 용 주소.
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
const tile = (page: Page, label: string) => page.getByTestId('multi-tile').filter({ hasText: label })
const tileState = (page: Page, label: string) => tile(page, label).getByTestId('clock-face').getAttribute('data-state')

beforeAll(async () => {
  browser = await launch()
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
  await op.context.grantPermissions(['clipboard-read', 'clipboard-write'])
  guest = await newPage(browser)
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

describe('운영자용 멀티 클락', () => {
  test('모든 클락을 한 화면에 놓고, 칸에서 바로 조작하고, 크기·순서·숨기기를 바꾼다', async () => {
    const page = op.page
    await page.goto(appUrl('/store/multi'))
    await page.getByRole('button', { name: '모든 클락 보기' }).click()
    await expect.poll(() => page.getByTestId('multi-tile').count(), { timeout: 8000 }).toBe(4)

    // 칸의 버튼으로 바로 시작
    expect(await tileState(page, 'TABLE C')).toBe('scheduled')
    await tile(page, 'TABLE C').getByTestId('quick-start').click()
    await expect.poll(() => tileState(page, 'TABLE C'), { timeout: 6000 }).toBe('running')

    // 크게
    await tile(page, 'TABLE A').getByRole('button', { name: '크게' }).click()
    await expect.poll(() => tile(page, 'TABLE A').getAttribute('class'), { timeout: 3000 }).toContain('multi-big')
    expect(page.url()).toContain(`big=${clock.A}`)

    // 순서: TABLE B 를 앞으로
    const order = () => page.getByTestId('multi-tile').evaluateAll((tiles) => tiles.map((t) => t.querySelector('[data-testid="face-title"]')?.textContent ?? ''))
    const before = await order()
    await tile(page, 'TABLE B').getByRole('button', { name: '앞으로 옮기기' }).click()
    const indexOfB = (list: string[]) => list.findIndex((title) => title.includes('TABLE B'))
    await expect.poll(async () => indexOfB(await order()), { timeout: 3000 }).toBe(indexOfB(before) - 1)
    const moved = await order()

    // 겹침·잘림 없이 들어간다
    await page.evaluate('document.fonts.ready')
    await page.waitForTimeout(600)
    expect(faceProblems(await faces(page))).toEqual([])
    expect(await overflowX(page)).toBeLessThanOrEqual(1)
    await shot(page, 'multi-store-4')

    // 새로 고쳐도 구성이 유지된다
    await page.reload()
    await expect.poll(() => page.getByTestId('multi-tile').count(), { timeout: 8000 }).toBe(4)
    expect(await order()).toEqual(moved)
  })

  test('레이아웃을 저장했다가 불러온다', async () => {
    const page = op.page
    await page.getByTestId('multi-layouts').click()
    await page.locator('input[name="layout_name"]').fill('메인 홀')
    await page.getByTestId('layout-save').click()
    await toast(page, '레이아웃을 저장했습니다')
    expect(await page.getByTestId('layout-row').count()).toBe(1)
    await dialog(page).getByRole('button', { name: '닫기' }).first().click()

    // 구성을 바꾼다: 한 칸 숨기기
    await tile(page, 'TABLE C').getByRole('button', { name: '이 화면에서 숨기기' }).click()
    await expect.poll(() => page.getByTestId('multi-tile').count(), { timeout: 3000 }).toBe(3)

    await page.getByTestId('multi-layouts').click()
    await page.getByTestId('layout-row').filter({ hasText: '메인 홀' }).getByRole('button', { name: '불러오기' }).click()
    await toast(page, '레이아웃을 불러왔습니다')
    await expect.poll(() => page.getByTestId('multi-tile').count(), { timeout: 3000 }).toBe(4)
    expect(await tile(page, 'TABLE A').getAttribute('class')).toContain('multi-big')

    // 다른 매장에는 이 레이아웃이 보이지 않는다
    const { data } = await other.c.from('multi_layouts').select('id')
    expect(data).toEqual([])
  })

  test('TV 용 주소: 조작 버튼이 없고, 비공개 게임은 열쇠가 있어야 보인다', async () => {
    const page = op.page
    await page.getByRole('button', { name: 'TV 용 주소 복사' }).click()
    await toast(page, 'TV 용 주소를 복사했습니다')
    const url = await page.evaluate('navigator.clipboard.readText()') as string
    expect(url).toContain('#/multi?')
    expect(url).toContain('tv=1')
    expect(url).toContain(`k=${clock.SIDE}:`)

    await guest.page.goto(url)
    await expect.poll(() => guest.page.getByTestId('multi-tile').count(), { timeout: 8000 }).toBe(4)
    expect(await guest.page.locator('[data-testid="quick-start"], [data-testid^="cmd-"]').count()).toBe(0)
    expect(await guest.page.getByRole('button', { name: /일시정지|재개|다음 레벨|시작/ }).count()).toBe(0)
    await shot(guest.page, 'multi-tv')

    // 열쇠를 뺀 주소로는 비공개 게임이 나오지 않는다
    await guest.page.goto(url.replace(/&k=[^&]+/, ''))
    await expect.poll(() => guest.page.getByTestId('multi-tile').count(), { timeout: 8000 }).toBe(3)
    expect(await guest.page.getByText('STAFF ONLY').count()).toBe(0)

    // 운영자가 칸에서 일시정지하면 TV 화면에도 바로 반영된다
    await guest.page.goto(url)
    await expect.poll(() => tileState(guest.page, 'TABLE C'), { timeout: 8000 }).toBe('running')
    await tile(page, 'TABLE C').getByRole('button', { name: '일시정지' }).click()
    await expect.poll(() => tileState(guest.page, 'TABLE C'), { timeout: 6000 }).toBe('paused')
  })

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

  test('휴대폰·태블릿 폭에서도 멀티 클락 화면이 넘치지 않고, 화면 오류가 없었다', async () => {
    for (const size of [{ width: 390, height: 844 }, { width: 1024, height: 768 }, { width: 1920, height: 1080 }]) {
      await op.page.setViewportSize(size)
      await op.page.waitForTimeout(500)
      expect(await overflowX(op.page), `${size.width}`).toBeLessThanOrEqual(1)
      expect(faceProblems(await faces(op.page)), `${size.width}`).toEqual([])
      await shot(op.page, `multi-store-${size.width}`)
    }
    expect(op.errors).toEqual([])
    expect(guest.errors).toEqual([])
  })
})
