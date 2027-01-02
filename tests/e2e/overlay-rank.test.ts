// 오버레이 순위: 손님 첫 화면에서 어느 게임이 오버레이인지, 개런티에서 몇 퍼센트가 모자라는지를 순위로 보여 준다.
// 금액(모자라는 금액·모인 금액)은 적지 않고 퍼센트만 보여 준다 (사용자 결정, 2027-01-02).
// 엔트리가 늘고 줄면 퍼센트·순위가 따라 바뀌고, 개런티를 채운 게임은 순위에서 빠진다.
import type { Browser, BrowserContext, Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { adminClient, makeStore, rpc, type ApiStore } from '../api/helpers.ts'
import { appUrl, launch, lowContrast, newPage, overflowX, shot } from './helpers.ts'

type Win = { context: BrowserContext; page: Page; errors: string[] }
let browser: Browser
let store: ApiStore
let guest: Win
const ids: Record<string, { tournament_id: string; clock_id: string }> = {}

const level = (sb: number, bb: number) => ({ kind: 'level', small_blind: sb, big_blind: bb, ante: 0, duration_sec: 600, note: '', is_enabled: true, video_id: null })
const cards = (page: Page) => page.getByTestId('overlay-card')
/** 화면에 보이는 순위표: "1위 RANK B 90%" */
const board = (page: Page) => cards(page).evaluateAll((els) => els.map((el) => {
  const text = (id: string) => (el.querySelector(`[data-testid="${id}"]`)?.textContent ?? '').trim()
  return `${text('overlay-rank')} ${el.querySelector('h3')!.textContent} ${text('overlay-percent')}`
}))
const card = (page: Page, name: string) => cards(page).filter({ hasText: name })
const count = (name: string, field: 'entries' | 'busts', delta: number) => rpc(store.c, 'tournament_count', { p_tournament_id: ids[name].tournament_id, p_field: field, p_delta: delta })

beforeAll(async () => {
  browser = await launch()
  store = await makeStore(await adminClient(), 'rank')
  const structureId = await rpc<string>(store.c, 'save_structure', {
    p_id: null,
    p: {
      name: '순위 시험', description: '', is_default: false, is_template: false, auto_advance: true, allow_manual: true, after_last: 'hold',
      levels: [level(100, 200), level(200, 400), level(300, 600)],
    },
  })
  const make = async (name: string, p: Record<string, unknown>) => {
    ids[name] = await rpc(store.c, 'create_tournament', { p: { name, clock_label: 'MAIN', structure_id: structureId, starting_chips: 30000, prize_unit: 'P', ...p } })
  }
  await make('RANK A', { entries: 12, buy_in: 50000, guarantee: 1000000, reg_close_level: 1 })   // 40% 모자람
  await make('RANK B', { entries: 3, buy_in: 10000, guarantee: 300000 })                         // 90%
  await make('RANK C', { entries: 15, buy_in: 100000, guarantee: 2000000 })                      // 25%
  await make('RANK MET', { entries: 20, buy_in: 50000, guarantee: 500000 })                      // 개런티 달성: 순위에 없다
  await make('RANK NO BUYIN', { entries: 20, guarantee: 500000 })                                // 바이인이 없어 오버레이를 알 수 없다: 순위에 없다
  // 같은 게임의 두 번째 테이블: 순위에는 게임이 한 번만 나온다
  await rpc(store.c, 'add_clock', { p_tournament_id: ids['RANK A'].tournament_id, p_label: 'TABLE B' })
  guest = await newPage(browser)
})

afterAll(async () => {
  await browser?.close()
})

describe('오버레이 순위', () => {
  test('모자라는 퍼센트가 큰 순서로 순위가 나온다 (개런티를 채운 게임과 바이인이 없는 게임은 없다)', async () => {
    const page = guest.page
    await page.goto(appUrl('/'))
    await page.getByTestId('lobby-summary').waitFor()
    // 다른 시험이 만든 매장의 게임과 섞이지 않게 이 매장만 본다
    await page.getByTestId('scope-select').selectOption(store.storeId)
    await expect.poll(() => board(page), { timeout: 8000 }).toEqual(['1위 RANK B 90%', '2위 RANK A 40%', '3위 RANK C 25%'])
    expect(await page.getByTestId('overlay-section').locator('h2').innerText()).toContain('오버레이 순위')
    const a = card(page, 'RANK A')
    expect(await a.count(), '테이블이 두 개여도 게임은 한 번만').toBe(1)
    expect(await a.getByTestId('overlay-reg').innerText()).toBe('시작 전 · 레지 LEVEL 1 까지')
    expect(await a.getAttribute('aria-label')).toBe('오버레이 2위 rank 매장 RANK A 오버레이 40% 시작 전 · 레지 LEVEL 1 까지')
    // 금액은 어디에도 적지 않는다: 모자라는 금액(400K) · 모인 금액(600K) · 개런티(1M)
    const text = (await page.getByTestId('overlay-section').innerText()).replace(/\s+/g, ' ')
    expect(text).not.toMatch(/\d\s?[KM]\b|\d{1,3}(,\d{3})+|GTD|모인 금액/)
    expect(await overflowX(page)).toBeLessThanOrEqual(0)
    await page.getByTestId('overlay-section').scrollIntoViewIfNeeded()
    await shot(page, 'overlay-rank')
  })

  test('매장별 게임 줄과 게임 정보 창의 오버레이도 퍼센트로만 나온다', async () => {
    const page = guest.page
    const row = page.getByTestId('clock-row').filter({ hasText: 'RANK A' }).first()
    await row.waitFor()
    expect(await row.locator('[data-tag="overlay"]').innerText()).toBe('오버레이 40%')
    const info = await newPage(browser)
    await info.page.goto(appUrl(`/c/${ids['RANK A'].clock_id}`))
    await info.page.getByTestId('game-info-open').click()
    await info.page.getByTestId('game-info').waitFor()
    expect(await info.page.getByTestId('info-overlay').locator('dd').innerText()).toBe('40%')
    // 클락 화면의 OVERLAY 칸
    await info.page.keyboard.press('Escape')
    expect((await info.page.getByTestId('face-overlay').first().innerText()).replace(/\s+/g, ' ')).toBe('OVERLAY 40%')
    expect(info.errors).toEqual([])
    await info.context.close()
  })

  test('엔트리가 늘면 퍼센트와 순위가 따라 바뀌고, 개런티를 채우면 순위에서 빠진다', async () => {
    const page = guest.page
    // A 에 6명: 18 × 50,000 = 900K 가 모여 10% 가 모자란다 → 3위로
    await count('RANK A', 'entries', 6)
    await expect.poll(() => board(page), { timeout: 8000 }).toEqual(['1위 RANK B 90%', '2위 RANK C 25%', '3위 RANK A 10%'])
    // A 에 2명 더: 개런티 달성
    await count('RANK A', 'entries', 2)
    await expect.poll(() => board(page), { timeout: 8000 }).toEqual(['1위 RANK B 90%', '2위 RANK C 25%'])
    // 엔트리를 잘못 눌러 되돌리면 다시 나온다
    await count('RANK A', 'entries', -8)
    await expect.poll(() => board(page), { timeout: 8000 }).toEqual(['1위 RANK B 90%', '2위 RANK A 40%', '3위 RANK C 25%'])
  })

  test('보이는 퍼센트가 같으면 같은 순위다', async () => {
    const page = guest.page
    ids['RANK A2'] = await rpc(store.c, 'create_tournament', { p: { name: 'RANK A2', clock_label: 'MAIN', starting_chips: 30000, prize_unit: 'P', entries: 12, buy_in: 50000, guarantee: 1000000 } })
    // 퍼센트와 비율이 똑같은 두 게임은 이름순으로 놓인다 (받아 온 차례에 따라 자리가 바뀌지 않는다)
    await expect.poll(() => board(page), { timeout: 8000 })
      .toEqual(['1위 RANK B 90%', '2위 RANK A 40%', '2위 RANK A2 40%', '4위 RANK C 25%'])
  })

  test('내일 이후의 게임은 순위에 넣지 않는다 (반복 게임이 며칠 치씩 100% 로 순위를 채우지 않게)', async () => {
    const page = guest.page
    const tomorrow = new Date(Date.now() + 2 * 24 * 3600 * 1000).toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' })
    ids['RANK LATER'] = await rpc(store.c, 'create_tournament', { p: { name: 'RANK LATER', clock_label: 'MAIN', starting_chips: 30000, prize_unit: 'P', buy_in: 50000, guarantee: 1000000, event_date: tomorrow } })
    // 새 게임이 목록에 반영된 것을 오늘 게임 하나를 더 만들어 확인한다
    ids['RANK TODAY'] = await rpc(store.c, 'create_tournament', { p: { name: 'RANK TODAY', clock_label: 'MAIN', starting_chips: 30000, prize_unit: 'P', buy_in: 50000, guarantee: 1000000 } })
    await expect.poll(() => card(page, 'RANK TODAY').count(), { timeout: 8000 }).toBe(1)
    expect(await card(page, 'RANK TODAY').getByTestId('overlay-percent').innerText(), '엔트리가 아직 없으면 100%').toBe('100%')
    expect(await card(page, 'RANK LATER').count()).toBe(0)
    // 시험이 끝난 게임은 지워 둔다 (아래 시험의 순위에 섞이지 않게)
    for (const name of ['RANK TODAY', 'RANK LATER']) {
      expect((await store.c.from('tournaments').delete().eq('id', ids[name].tournament_id).select('id')).error).toBeNull()
    }
    await expect.poll(() => card(page, 'RANK TODAY').count(), { timeout: 8000 }).toBe(0)
  })

  test('레지 상태가 함께 나오고, 레지가 마감되거나 끝난 게임은 순위에서 빠진다', async () => {
    const page = guest.page
    const a = card(page, 'RANK A').filter({ hasNotText: 'RANK A2' })
    // 시작하면 레지 마감까지 남은 시간이 흐른다 (LEVEL 1 이 끝날 때 마감, 10분)
    await rpc(store.c, 'clock_command', { p_clock_id: ids['RANK A'].clock_id, p_cmd: 'start', p_args: {} })
    await expect.poll(() => a.getByTestId('overlay-reg').innerText(), { timeout: 8000 }).toMatch(/^레지 마감까지 (09:5\d|10:00)$/)
    // 다음 레벨로 넘기면 레지 마감
    await rpc(store.c, 'clock_command', { p_clock_id: ids['RANK A'].clock_id, p_cmd: 'next', p_args: {} })
    // 더 들어갈 수 없는 게임은 순위에서 빠진다 (레지 마감 레벨을 정하지 않은 A2 는 남는다)
    await expect.poll(() => board(page), { timeout: 8000 }).toEqual(['1위 RANK B 90%', '2위 RANK A2 40%', '3위 RANK C 25%'])
    // 매장별 게임 목록에는 그대로 있고, 오버레이 딱지도 그대로다
    const row = page.getByTestId('clock-row').filter({ hasText: 'RANK A' }).filter({ hasNotText: 'RANK A2' }).first()
    expect(await row.locator('[data-tag="overlay"]').innerText()).toBe('오버레이 40%')
    // 앞 레벨로 되돌리면(레지가 다시 열리면) 순위에 돌아온다
    await rpc(store.c, 'clock_command', { p_clock_id: ids['RANK A'].clock_id, p_cmd: 'prev', p_args: {} })
    await expect.poll(() => board(page), { timeout: 8000 }).toEqual(['1위 RANK B 90%', '2위 RANK A 40%', '2위 RANK A2 40%', '4위 RANK C 25%'])
    await expect.poll(() => a.getByTestId('overlay-reg').innerText(), { timeout: 8000 }).toMatch(/^레지 마감까지 /)
    // 게임이 끝나면 순위에서 빠진다
    await rpc(store.c, 'clock_command', { p_clock_id: ids['RANK A2'].clock_id, p_cmd: 'start', p_args: {} })
    await rpc(store.c, 'clock_command', { p_clock_id: ids['RANK A2'].clock_id, p_cmd: 'finish', p_args: {} })
    await expect.poll(() => card(page, 'RANK A2').count(), { timeout: 8000 }).toBe(0)
    expect(await board(page)).toEqual(['1위 RANK B 90%', '2위 RANK A 40%', '3위 RANK C 25%'])
  })

  test('여섯 장까지 먼저 보여 주고, 더 있으면 전체 보기로 편다', async () => {
    const page = guest.page
    expect(await page.getByTestId('overlay-more').count(), '여섯 개 이하일 때는 버튼이 없다').toBe(0)
    for (let i = 1; i <= 5; i++) {
      ids[`RANK X${i}`] = await rpc(store.c, 'create_tournament', { p: { name: `RANK X${i}`, clock_label: 'MAIN', starting_chips: 30000, prize_unit: 'P', entries: i, buy_in: 1000, guarantee: 100000 } })
    }
    // A · B · C + X1~X5(99% ~ 95%) = 8개
    await expect.poll(() => page.getByTestId('overlay-more').count(), { timeout: 8000 }).toBe(1)
    expect(await cards(page).count()).toBe(6)
    expect(await page.getByTestId('overlay-more').innerText()).toBe('8개 전체 보기 ›')
    expect((await board(page)).slice(0, 2)).toEqual(['1위 RANK X1 99%', '2위 RANK X2 98%'])
    await page.getByTestId('overlay-more').click()
    expect(await cards(page).count()).toBe(8)
    expect((await board(page)).map((x) => x.split(' ')[0])).toEqual(['1위', '2위', '3위', '4위', '5위', '6위', '7위', '8위'])
    expect(await page.getByTestId('overlay-more').innerText()).toBe('접기')
    await page.getByTestId('overlay-section').scrollIntoViewIfNeeded()
    await shot(page, 'overlay-rank-all')
    // 휴대폰 폭에서도 넘치지 않는다
    await page.setViewportSize({ width: 390, height: 844 })
    await page.waitForTimeout(200)
    expect(await overflowX(page)).toBeLessThanOrEqual(0)
    await page.getByTestId('overlay-section').scrollIntoViewIfNeeded()
    await shot(page, 'overlay-rank-390')
    await page.setViewportSize({ width: 1366, height: 768 })
    await page.getByTestId('overlay-more').click()
    expect(await cards(page).count()).toBe(6)
  })

  test('순위 칸의 글자가 바탕과 충분히 구분된다 (다크 · 라이트)', async () => {
    expect(await lowContrast(guest.page)).toEqual([])
    const light = await newPage(browser, { width: 1366, height: 768 }, 'light')
    await light.page.goto(appUrl('/'))
    await light.page.getByTestId('lobby-summary').waitFor()
    await light.page.getByTestId('scope-select').selectOption(store.storeId)
    await cards(light.page).first().waitFor({ timeout: 8000 })
    expect(await lowContrast(light.page)).toEqual([])
    await light.page.getByTestId('overlay-section').scrollIntoViewIfNeeded()
    await shot(light.page, 'overlay-rank-light')
    expect(light.errors).toEqual([])
    await light.context.close()
  })

  test('다른 매장을 고르면 그 매장의 순위만 나온다', async () => {
    const other = await makeStore(await adminClient(), 'rank-other')
    await rpc(other.c, 'create_tournament', { p: { name: 'OTHER OVERLAY', clock_label: 'MAIN', starting_chips: 30000, entries: 1, buy_in: 10000, guarantee: 100000 } })
    const page = guest.page
    await page.getByTestId('scope-select').locator(`option[value="${other.storeId}"]`).waitFor({ state: 'attached', timeout: 8000 })
    await page.getByTestId('scope-select').selectOption(other.storeId)
    await expect.poll(() => board(page), { timeout: 8000 }).toEqual(['1위 OTHER OVERLAY 90%'])
    // 다른 매장은 남의 게임 엔트리를 고칠 수 없다 (순위를 바꿀 수 없다)
    const tried = await rpc(other.c, 'tournament_count', { p_tournament_id: ids['RANK B'].tournament_id, p_field: 'entries', p_delta: 50 }).then(() => 'ok', (e: Error) => e.message)
    expect(tried).not.toBe('ok')
    await page.getByTestId('scope-select').selectOption(store.storeId)
    await expect.poll(async () => (await board(page)).some((x) => x.includes('RANK B 90%')), { timeout: 8000 }).toBe(true)
  })

  test('화면 오류가 없다', () => {
    expect(guest.errors).toEqual([])
  })
})
