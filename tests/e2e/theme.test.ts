// 다크·라이트 모드와 로고:
// 기기 설정을 따라 열리고, 버튼으로 바꾸면 기억되며, 두 모드 모두 글자가 읽히고 넘치지 않는지 본다.
// 클락 화면처럼 늘 어두워야 하는 곳과, 성공 알림이 화면에 뜨지 않는 것도 여기서 확인한다.
import type { Browser, BrowserContext, Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { adminClient, makeStore, rpc, type ApiStore } from '../api/helpers.ts'
import { appUrl, launch, lowContrast, newPage, overflowX, shot, signIn } from './helpers.ts'

type Win = { context: BrowserContext; page: Page; errors: string[] }

let browser: Browser
let store: ApiStore
let clockId = ''

/** 화면 바탕이 밝은지(1)·어두운지(0): 바탕색의 밝기 */
const brightness = (page: Page, selector = 'html') => page.evaluate(`(() => {
  const m = getComputedStyle(document.querySelector(${JSON.stringify(selector)})).backgroundColor.match(/[0-9.]+/g).map(Number)
  return (0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]) / 255
})()`) as Promise<number>

const themeOf = (page: Page) => page.evaluate('document.documentElement.dataset.theme') as Promise<string>

beforeAll(async () => {
  browser = await launch()
  store = await makeStore(await adminClient(), 'theme')
  const structureId = await rpc<string>(store.c, 'save_structure', {
    p_id: null,
    p: {
      name: '모드 시험', description: '', is_default: false, is_template: false, auto_advance: true, allow_manual: true, after_last: 'hold',
      levels: [
        { kind: 'level', small_blind: 100, big_blind: 200, ante: 200, duration_sec: 1200, note: '', is_enabled: true, video_id: null },
        { kind: 'break', small_blind: 0, big_blind: 0, ante: 0, duration_sec: 600, note: '', is_enabled: true, video_id: null },
      ],
    },
  })
  const made = await rpc(store.c, 'create_tournament', { p: { name: 'THEME GAME', structure_id: structureId, clock_label: 'TABLE A' } })
  clockId = made.clock_id
  await rpc(store.c, 'clock_command', { p_clock_id: clockId, p_cmd: 'start', p_args: {} })
})

afterAll(async () => {
  await browser?.close()
})

describe('처음 열 때는 기기 설정을 따른다', () => {
  test.each([
    { scheme: 'dark' as const, bright: false },
    { scheme: 'light' as const, bright: true },
  ])('기기가 $scheme 모드이면 $scheme 모드로 열린다', async ({ scheme, bright }) => {
    const w = await newPage(browser, { width: 1366, height: 768 }, scheme)
    await w.page.goto(appUrl('/'))
    await w.page.getByTestId('lobby-summary').waitFor()
    expect(await themeOf(w.page)).toBe(scheme)
    const b = await brightness(w.page)
    if (bright) expect(b, '라이트 모드의 바탕은 밝다').toBeGreaterThan(0.8)
    else expect(b, '다크 모드의 바탕은 어둡다').toBeLessThan(0.12)
    // 로고: 이름이 붙어 있고, 큰 로고는 모드에 맞는 그림을 쓴다
    await w.page.getByRole('img', { name: 'OVERLAY HUNTER' }).first().waitFor()
    const emblem = await w.page.locator('main img[alt="OVERLAY HUNTER"]').getAttribute('src')
    expect(emblem!.includes('emblem-light'), `큰 로고 그림 ${emblem}`).toBe(bright)
    expect(await w.page.title()).toContain('OVERLAY HUNTER')
    expect(w.errors).toEqual([])
    await w.context.close()
  })
})

describe('모드 바꾸기', () => {
  test('버튼을 누르면 바로 바뀌고, 새로 고쳐도 그대로다', async () => {
    const w = await newPage(browser, { width: 390, height: 844 }, 'dark')
    await w.page.goto(appUrl('/'))
    await w.page.getByTestId('lobby-summary').waitFor()
    const toggle = w.page.getByTestId('theme-toggle')
    expect(await toggle.getAttribute('aria-label')).toBe('라이트 모드로 바꾸기')
    await toggle.click()
    expect(await themeOf(w.page)).toBe('light')
    expect(await brightness(w.page)).toBeGreaterThan(0.8)
    expect(await toggle.getAttribute('aria-label')).toBe('다크 모드로 바꾸기')
    expect(await w.page.locator('meta[name="theme-color"]').getAttribute('content')).toBe('#f6efdf')
    await w.page.reload()
    await w.page.getByTestId('lobby-summary').waitFor()
    expect(await themeOf(w.page), '고른 모드는 기기 설정보다 우선하고 기억된다').toBe('light')
    // 다른 화면(로그인)에서도 같은 모드이고 거기서도 바꿀 수 있다
    await w.page.goto(appUrl('/store/login'))
    await w.page.locator('input[name="login_id"]').waitFor()
    expect(await themeOf(w.page)).toBe('light')
    await w.page.getByTestId('theme-toggle').click()
    expect(await themeOf(w.page)).toBe('dark')
    expect(await brightness(w.page)).toBeLessThan(0.12)
    expect(w.errors).toEqual([])
    await w.context.close()
  })

  test('클락 화면은 라이트 모드에서도 어둡다 (TV·방송 화면)', async () => {
    const w = await newPage(browser, { width: 1366, height: 768 }, 'light')
    await w.page.goto(appUrl(`/c/${clockId}`))
    await w.page.getByTestId('clock-face').waitFor()
    expect(await themeOf(w.page)).toBe('light')
    expect(await brightness(w.page, '[data-theme="dark"]'), '클락 화면의 틀').toBeLessThan(0.05)
    expect(await brightness(w.page, '[data-theme="dark"] header'), '클락 화면 위 줄').toBeLessThan(0.12)
    await shot(w.page, 'theme-light-clock')
    expect(w.errors).toEqual([])
    await w.context.close()
  })
})

describe.each([{ scheme: 'dark' as const }, { scheme: 'light' as const }])('$scheme 모드의 화면', ({ scheme }) => {
  let guest: Win
  let op: Win
  let admin: Win

  beforeAll(async () => {
    guest = await newPage(browser, { width: 1366, height: 768 }, scheme)
    op = await newPage(browser, { width: 1366, height: 768 }, scheme)
    admin = await newPage(browser, { width: 1366, height: 768 }, scheme)
    await signIn(op.page, 'store', store.loginId, store.password)
    await op.page.getByTestId('store-name').waitFor()
    await signIn(admin.page, 'admin', 'admin', 'admin-pass-1234')
    await admin.page.getByRole('button', { name: '새 매장 발급' }).first().waitFor()
  })

  afterAll(async () => {
    await Promise.all([guest, op, admin].map((w) => w?.context.close()))
  })

  /** 화면 하나: 모드가 맞고, 읽기 어려운 글자가 없고, 좁은 화면에서도 넘치지 않는다 */
  const check = async (w: Win, name: string) => {
    expect(await themeOf(w.page)).toBe(scheme)
    expect(await lowContrast(w.page), `${name}: 바탕과 구별이 안 되는 글자`).toEqual([])
    await shot(w.page, `theme-${scheme}-${name}`)
    await w.page.setViewportSize({ width: 390, height: 844 })
    expect(await overflowX(w.page), `${name}: 휴대폰 너비에서 가로 넘침`).toBeLessThanOrEqual(0)
    expect(await lowContrast(w.page), `${name}(휴대폰): 바탕과 구별이 안 되는 글자`).toEqual([])
    await shot(w.page, `theme-${scheme}-${name}-390`)
    await w.page.setViewportSize({ width: 1366, height: 768 })
  }

  test('손님: 첫 화면과 매장 화면', async () => {
    await guest.page.goto(appUrl('/'))
    await guest.page.getByTestId('store-card').first().waitFor()
    await check(guest, 'lobby')
    await guest.page.goto(appUrl(`/s/${store.slug}`))
    await guest.page.getByTestId('store-info').waitFor()
    await guest.page.getByTestId('clock-row').first().waitFor()
    await check(guest, 'store')
    expect(guest.errors).toEqual([])
  })

  test('로그인 화면', async () => {
    const w = await newPage(browser, { width: 1366, height: 768 }, scheme)
    await w.page.goto(appUrl('/store/login'))
    await w.page.locator('input[name="login_id"]').waitFor()
    await check(w, 'login')
    expect(w.errors).toEqual([])
    await w.context.close()
  })

  test('매장 운영: 대시보드·토너먼트·홍보물·설정', async () => {
    const menu = op.page.getByRole('navigation', { name: '매장 메뉴' })
    await op.page.getByTestId('clock-row').first().waitFor()
    await check(op, 'dashboard')
    await menu.getByRole('link', { name: '토너먼트 관리' }).click()
    await op.page.getByText('THEME GAME').first().waitFor()
    await check(op, 'tournaments')
    await menu.getByRole('link', { name: '홍보물 관리' }).click()
    await op.page.getByTestId('promo-new').waitFor()
    await check(op, 'promos')
    await menu.getByRole('link', { name: '매장·계정 설정' }).click()
    await op.page.locator('input[name="store_phone"]').waitFor()
    await check(op, 'settings')
    expect(op.errors).toEqual([])
  })

  test('성공 알림은 화면에 뜨지 않고, 저장 결과는 화면에 남는다', async () => {
    const phone = scheme === 'dark' ? '02-111-2222' : '02-333-4444'
    await op.page.goto(appUrl('/store/settings'))
    const input = op.page.locator('input[name="store_phone"]')
    await input.waitFor()
    await input.fill(phone)
    await op.page.getByTestId('store-save').click()
    // 화면 낭독기용 줄에는 전해진다
    const said = op.page.getByRole('status').filter({ hasText: '저장' }).first()
    await said.waitFor({ state: 'attached', timeout: 8000 })
    // 하지만 화면에 보이는 알림 띠는 없다
    const visibleToasts = await op.page.evaluate(`[...document.querySelectorAll('[role="status"], [role="alert"]')].filter((el) => {
      const box = el.parentElement.getBoundingClientRect()
      return /저장/.test(el.textContent) && box.width > 2 && box.height > 2
    }).length`)
    expect(visibleToasts, '보이는 성공 알림').toBe(0)
    await op.page.reload()
    await input.waitFor()
    expect(await input.inputValue(), '저장은 실제로 됐다').toBe(phone)
    op.errors.length = 0
  })

  test('관리자: 매장 관리', async () => {
    await admin.page.goto(appUrl('/admin'))
    await admin.page.getByRole('button', { name: '새 매장 발급' }).first().waitFor()
    await check(admin, 'admin')
    expect(admin.errors).toEqual([])
  })
})
