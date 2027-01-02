// 손님 화면의 덧붙은 기능: 일정표(+캘린더 파일), 즐겨찾는 매장, 지역으로 걸러 보기, 홈 화면 설치 정보와 공유 미리보기.
import { readFileSync } from 'node:fs'
import type { Browser, BrowserContext, Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { adminClient, makeStore, rpc, stack, type ApiStore } from '../api/helpers.ts'
import { kstDate, kstTime } from '../../src/engine/schedule.ts'
import { appUrl, launch, lowContrast, newPage, overflowX, shot } from './helpers.ts'

type Win = { context: BrowserContext; page: Page; errors: string[] }
let browser: Browser
let seoul: ApiStore
let busan: ApiStore
let guest: Win
let phone: Win
let light: Win
const SEOUL = 'extraseoul 매장'
const BUSAN = 'extrabusan 매장'
const now = Date.now()
const soonMs = Math.ceil((now + 90 * 60_000) / 60_000) * 60_000   // 1시간 반 뒤 (분 단위로 맞춤)
const laterMs = soonMs + 10 * 86400_000
const dateOnly = kstDate(now + 3 * 86400_000)
const ids: Record<string, string> = {}

const make = async (store: ApiStore, key: string, p: Record<string, unknown>) => {
  const made = await rpc(store.c, 'create_tournament', { p: { starting_chips: 20000, ...p } })
  ids[key] = made.clock_id
  return made
}
const cards = (page: Page) => page.getByTestId('store-card')
const firstCardName = (page: Page) => cards(page).first().locator('h3').innerText()
const openSchedule = async (page: Page) => {
  await page.goto(appUrl('/schedule'))
  await page.getByTestId('schedule-summary').waitFor({ timeout: 10000 })
}
const day = (page: Page, date: string) => page.locator(`[data-testid="schedule-day"][data-date="${date}"]`)
const EMOJI = /[\u{1F300}-\u{1FAFF}\u2605\u25B6\u2715\u2B50]/u

beforeAll(async () => {
  browser = await launch()
  const admin = await adminClient()
  seoul = await makeStore(admin, 'extraseoul')
  busan = await makeStore(admin, 'extrabusan')
  await seoul.c.from('stores').update({ address: '서울특별시 강남구 테헤란로 1' }).eq('id', seoul.storeId)
  await busan.c.from('stores').update({ address: '부산 해운대구 해운대로 2' }).eq('id', busan.storeId)
  await make(seoul, 'soon', { name: 'SCHED SOON', start_at: new Date(soonMs).toISOString(), buy_in: 30000, guarantee: 500000, prize_unit: 'P' })
  await make(seoul, 'date', { name: 'SCHED DATE ONLY', event_date: dateOnly })
  const live = await make(seoul, 'live', { name: 'SCHED LIVE' })
  await rpc(seoul.c, 'add_clock', { p_tournament_id: live.tournament_id, p_label: 'TABLE B' })
  await rpc(seoul.c, 'clock_command', { p_clock_id: live.clock_id, p_cmd: 'start', p_args: {} })
  await make(busan, 'later', { name: 'SCHED LATER', start_at: new Date(laterMs).toISOString() })
  await make(busan, 'undated', { name: 'SCHED UNDATED' })
  guest = await newPage(browser)
  phone = await newPage(browser, { width: 390, height: 844 })
  light = await newPage(browser, { width: 1366, height: 768 }, 'light')
})

afterAll(async () => {
  await browser?.close()
})

describe('일정표', () => {
  test('메뉴에서 일정으로 들어간다 (넓은 화면은 전체 매장·일정·지갑, 좁은 화면은 일정·지갑)', async () => {
    const page = guest.page
    await page.goto(appUrl('/'))
    await page.getByTestId('lobby-summary').waitFor()
    const nav = page.getByRole('navigation', { name: '메뉴' })
    expect(await nav.getByRole('link').allInnerTexts()).toEqual(['전체 매장', '일정', '지갑'])
    await nav.getByRole('link', { name: '일정' }).click()
    await page.getByTestId('schedule-summary').waitFor()
    expect(new URL(page.url()).hash).toBe('#/schedule')

    await phone.page.goto(appUrl('/'))
    await phone.page.getByTestId('lobby-summary').waitFor()
    const links = phone.page.getByRole('navigation', { name: '메뉴' }).getByRole('link')
    expect(await links.evaluateAll((as: any[]) => as.filter((a) => a.getClientRects().length > 0).map((a) => a.textContent))).toEqual(['일정', '지갑'])
    expect(await overflowX(phone.page)).toBeLessThanOrEqual(0)
  })

  test('오늘부터 7일의 날짜 칸이 있고, 시작 시각이 정해진 게임은 그 날짜에 시각과 함께 나온다', async () => {
    const page = guest.page
    await openSchedule(page)
    const days = page.getByTestId('schedule-day')
    expect(await days.count()).toBe(7)
    expect(await days.first().getAttribute('data-date')).toBe(kstDate(Date.now()))
    expect(await days.first().innerText()).toContain('오늘')
    expect(await days.first().getAttribute('aria-selected')).toBe('true')

    // 이 매장 것만 보기
    await page.getByLabel('매장 선택').selectOption({ label: SEOUL })
    await expect.poll(() => page.getByTestId('schedule-summary').innerText()).toBe('오늘부터 7일 동안 게임 3개')

    // 진행 중인 게임은 오늘 칸에: 시각 대신 상태, 테이블 수, 캘린더 버튼 없음
    const liveRow = page.getByTestId('schedule-list').getByTestId('schedule-game').filter({ hasText: 'SCHED LIVE' })
    await liveRow.waitFor()
    expect(await liveRow.innerText()).toContain('테이블 2개')
    expect(await liveRow.getByTestId('schedule-time').count()).toBe(0)
    expect(await liveRow.getByTestId('schedule-ics').count()).toBe(0)

    // 시작 시각이 있는 게임: 그 날짜 칸에 한국 시각으로
    await day(page, kstDate(soonMs)).click()
    const soon = page.getByTestId('schedule-list').getByTestId('schedule-game').filter({ hasText: 'SCHED SOON' })
    await soon.waitFor()
    expect(await soon.getByTestId('schedule-time').innerText()).toBe(kstTime(soonMs))
    expect(await soon.getByTestId('prize-tags').innerText()).toContain('GTD')
    await shot(page, 'extras-schedule')

    // 날짜만 정한 게임: 그 날짜 칸에 "미정"
    await day(page, dateOnly).click()
    const dated = page.getByTestId('schedule-list').getByTestId('schedule-game').filter({ hasText: 'SCHED DATE ONLY' })
    await dated.waitFor()
    expect(await dated.getByTestId('schedule-time').innerText()).toBe('미정')
    expect(await dated.getByTestId('schedule-ics').count(), '시각이 없으면 캘린더에 넣을 수 없다').toBe(0)
    expect(await page.getByTestId('schedule-list').getByTestId('schedule-game').count()).toBe(1)

    // 게임 이름을 누르면 그 게임의 클락으로 간다
    await dated.getByRole('link', { name: /SCHED DATE ONLY/ }).click()
    await page.getByTestId('clock-face').waitFor({ timeout: 8000 })
    expect(new URL(page.url()).hash).toBe(`#/c/${ids.date}`)
  })

  test('7일 뒤의 게임은 "이후 일정", 날짜가 없는 게임은 "날짜 미정"에 나온다', async () => {
    const page = guest.page
    await openSchedule(page)
    await page.getByLabel('매장 선택').selectOption({ label: BUSAN })
    await expect.poll(() => page.getByTestId('schedule-summary').innerText()).toBe('오늘부터 7일 동안 게임 0개')
    expect(await page.getByText('이 날은 등록된 게임이 없습니다').count()).toBe(1)
    const later = page.getByTestId('schedule-later')
    expect(await later.getByTestId('schedule-game').count()).toBe(1)
    expect(await later.innerText()).toContain('SCHED LATER')
    expect(await later.getByTestId('schedule-time').innerText()).toBe(kstTime(laterMs))
    const undated = page.getByTestId('schedule-undated')
    expect(await undated.getByTestId('schedule-game').count()).toBe(1)
    expect(await undated.innerText()).toContain('SCHED UNDATED')
    expect(await undated.innerText()).toContain('부산 해운대구')
  })

  test('캘린더에 추가: 게임 이름·시작 시각·매장 주소가 든 캘린더 파일을 내려받는다', async () => {
    const page = guest.page
    await openSchedule(page)
    await page.getByLabel('매장 선택').selectOption({ label: SEOUL })
    await day(page, kstDate(soonMs)).click()
    const soon = page.getByTestId('schedule-list').getByTestId('schedule-game').filter({ hasText: 'SCHED SOON' })
    const [download] = await Promise.all([page.waitForEvent('download'), soon.getByTestId('schedule-ics').click()])
    expect(download.suggestedFilename()).toBe('SCHED SOON.ics')
    const text = readFileSync(await download.path(), 'utf8')
    const unfolded = text.replace(/\r\n /g, '')
    expect(unfolded.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true)
    expect(unfolded).toContain('BEGIN:VEVENT')
    expect(unfolded).toContain(`SUMMARY:SCHED SOON · ${SEOUL}`)
    expect(unfolded).toContain(`DTSTART:${new Date(soonMs).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')}`)
    expect(unfolded).toContain('서울특별시 강남구 테헤란로 1')
    expect(unfolded).toContain(`#/c/${ids.soon}`)
    expect(unfolded.trimEnd().endsWith('END:VCALENDAR')).toBe(true)
    for (const line of text.split('\r\n')) expect(Buffer.byteLength(line, 'utf8'), line).toBeLessThanOrEqual(75)
  })

  test('휴대폰·라이트 모드에서도 넘치지 않고 글자가 읽힌다', async () => {
    for (const [w, name] of [[phone, 'extras-schedule-390'], [light, 'extras-schedule-light']] as const) {
      await openSchedule(w.page)
      await w.page.getByTestId('schedule-list').getByTestId('schedule-game').filter({ hasText: 'SCHED LIVE' }).waitFor()
      expect(await overflowX(w.page), name).toBeLessThanOrEqual(0)
      expect(await lowContrast(w.page), name).toEqual([])
      expect(await w.page.getByTestId('schedule-day').count()).toBe(7)
      await shot(w.page, name)
    }
    // 좁은 화면: 날짜 칸은 옆으로 밀어 본다 (화면 전체가 밀리지는 않는다). 마지막 날짜도 눌린다
    const last = phone.page.getByTestId('schedule-day').last()
    await last.scrollIntoViewIfNeeded()
    await last.click()
    expect(await last.getAttribute('aria-selected')).toBe('true')
    expect(await overflowX(phone.page)).toBeLessThanOrEqual(0)
  })
})

describe('즐겨찾는 매장', () => {
  test('별을 누르면 그 매장이 목록 맨 위로 오고, 새로 열어도 남아 있다', async () => {
    const page = guest.page
    await page.goto(appUrl('/'))
    const card = cards(page).filter({ hasText: BUSAN })
    await card.waitFor({ timeout: 10000 })
    const star = card.getByTestId('fav-toggle')
    expect(await star.getAttribute('aria-pressed')).toBe('false')
    expect(await star.getAttribute('aria-label')).toBe(`${BUSAN} 즐겨찾기`)
    await star.click()
    await expect.poll(() => firstCardName(page)).toBe(BUSAN)
    expect(await cards(page).first().getByTestId('fav-toggle').getAttribute('aria-pressed')).toBe('true')
    expect(await cards(page).first().getByTestId('fav-toggle').getAttribute('aria-label')).toBe(`${BUSAN} 즐겨찾기 해제`)
    await shot(page, 'extras-favorite')

    await page.reload()
    await cards(page).first().waitFor({ timeout: 10000 })
    expect(await firstCardName(page)).toBe(BUSAN)

    // 두 번째로 누른 매장도 위로 오되, 먼저 누른 매장 다음이다
    await cards(page).filter({ hasText: SEOUL }).getByTestId('fav-toggle').click()
    await expect.poll(() => cards(page).locator('h3').allInnerTexts().then((names) => names.slice(0, 2))).toEqual([BUSAN, SEOUL])
  })

  test('매장 화면에도 같은 별이 있고, 거기서 풀면 첫 화면에서도 풀린다. 서버로는 보내지 않는다', async () => {
    const page = guest.page
    const posts: string[] = []
    const watch = (req: any) => { if (req.method() !== 'GET') posts.push(req.postData() ?? '') }
    page.on('request', watch)
    await page.goto(appUrl(`/s/${busan.slug}`))
    const star = page.getByTestId('fav-toggle')
    await star.waitFor({ timeout: 10000 })
    expect(await star.getAttribute('aria-pressed')).toBe('true')
    await star.click()
    expect(await star.getAttribute('aria-pressed')).toBe('false')
    expect(await page.evaluate('localStorage.getItem("oh-fav-stores")')).toBe(JSON.stringify([seoul.storeId]))
    await page.goto(appUrl('/'))
    await cards(page).filter({ hasText: BUSAN }).waitFor({ timeout: 10000 })
    expect(await firstCardName(page)).toBe(SEOUL)
    expect(await cards(page).filter({ hasText: BUSAN }).getByTestId('fav-toggle').getAttribute('aria-pressed')).toBe('false')
    page.off('request', watch)
    expect(posts.filter((body) => body.includes(busan.storeId) && /fav/i.test(body)), '즐겨찾기는 이 브라우저에만 남는다').toEqual([])
    // 다른 손님(다른 브라우저)에게는 영향이 없다
    await phone.page.goto(appUrl('/'))
    await cards(phone.page).filter({ hasText: SEOUL }).waitFor({ timeout: 10000 })
    expect(await cards(phone.page).filter({ hasText: SEOUL }).getByTestId('fav-toggle').getAttribute('aria-pressed')).toBe('false')
    expect(await overflowX(phone.page)).toBeLessThanOrEqual(0)
    await shot(phone.page, 'extras-lobby-390')
  })
})

describe('지역으로 걸러 보기', () => {
  test('주소에서 뽑은 지역을 고르면 그 지역 매장만, 매장을 고르면 그 매장만 나온다', async () => {
    const page = guest.page
    await page.goto(appUrl('/'))
    await cards(page).filter({ hasText: BUSAN }).waitFor({ timeout: 10000 })
    const select = page.getByTestId('scope-select')
    const regionOptions = await select.locator('optgroup[label="지역"] option').allInnerTexts()
    expect(regionOptions.some((t) => /^서울 \(\d+\)$/.test(t)), regionOptions.join(',')).toBe(true)
    expect(regionOptions.some((t) => /^부산 \(\d+\)$/.test(t)), regionOptions.join(',')).toBe(true)

    await select.selectOption('r:부산')
    await expect.poll(() => cards(page).filter({ hasText: SEOUL }).count()).toBe(0)
    expect(await cards(page).filter({ hasText: BUSAN }).count()).toBe(1)
    const addresses = await cards(page).locator('h3 + p').allInnerTexts()
    expect(addresses.length).toBeGreaterThan(0)
    for (const a of addresses) expect(a.startsWith('부산'), a).toBe(true)
    await shot(page, 'extras-region')

    await select.selectOption('r:서울')
    await expect.poll(() => cards(page).filter({ hasText: BUSAN }).count()).toBe(0)
    expect(await cards(page).filter({ hasText: SEOUL }).count()).toBe(1)
    // 오버레이 게임도 고른 지역의 것만
    expect(await page.getByTestId('overlay-card').filter({ hasText: 'SCHED SOON' }).count()).toBe(1)
    await select.selectOption('r:부산')
    await expect.poll(() => page.getByTestId('overlay-card').filter({ hasText: 'SCHED SOON' }).count()).toBe(0)

    await select.selectOption(seoul.storeId)
    await expect.poll(() => cards(page).locator('h3').allInnerTexts()).toEqual([SEOUL])
    await select.selectOption('')
    await expect.poll(() => cards(page).filter({ hasText: BUSAN }).count()).toBe(1)
  })
})

describe('설치 정보와 공유 미리보기', () => {
  test('홈 화면에 추가할 때 쓰는 정보 파일과 아이콘이 있고, 공유 미리보기 정보가 들어 있다', async () => {
    const base = stack().url
    const res = await fetch(`${base}/manifest.webmanifest`)
    expect(res.status).toBe(200)
    const manifest = await res.json() as { name: string; display: string; start_url: string; icons: { src: string; sizes: string; purpose: string }[] }
    expect(manifest.name).toBe('OVERLAY HUNTER')
    expect(manifest.display).toBe('standalone')
    expect(manifest.start_url).toBe('./')
    expect(manifest.icons.map((i) => i.purpose).sort()).toEqual(['any', 'any', 'maskable'])
    for (const icon of manifest.icons) {
      const img = await fetch(new URL(icon.src, `${base}/manifest.webmanifest`))
      expect(img.status, icon.src).toBe(200)
      const bytes = Buffer.from(await img.arrayBuffer())
      expect(bytes.subarray(1, 4).toString('latin1'), icon.src).toBe('PNG')
      // PNG 머리의 가로·세로가 적어 둔 크기와 같다
      expect(`${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`, icon.src).toBe(icon.sizes)
    }
    const page = guest.page
    await page.goto(appUrl('/'))
    await page.getByTestId('lobby-summary').waitFor()
    const head = await page.evaluate(`({
      manifest: document.querySelector('link[rel="manifest"]')?.getAttribute('href'),
      image: document.querySelector('meta[property="og:image"]')?.getAttribute('content'),
      title: document.querySelector('meta[property="og:title"]')?.getAttribute('content'),
      description: document.querySelector('meta[property="og:description"]')?.getAttribute('content'),
      theme: document.querySelector('meta[name="theme-color"]')?.getAttribute('content'),
    })`) as Record<string, string | null>
    expect(head.manifest).toBe('./manifest.webmanifest')
    expect(head.title).toContain('OVERLAY HUNTER')
    expect(head.description).toBeTruthy()
    expect(head.image, '주소 자리 표시가 남아 있으면 안 된다').not.toContain('%')
    expect(head.image!.endsWith('og.png')).toBe(true)
    const og = await fetch(new URL(head.image!, `${base}/`))
    expect(og.status).toBe(200)
    const bytes = Buffer.from(await og.arrayBuffer())
    expect(`${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`).toBe('1200x630')
  })

  test('손님 화면의 버튼·표시에 그림 글자(이모지)를 쓰지 않는다', async () => {
    const page = guest.page
    for (const path of ['/schedule', `/s/${seoul.slug}`, `/c/${ids.live}`]) {
      await page.goto(appUrl(path))
      await page.locator('main, [data-testid="clock-face"]').first().waitFor({ timeout: 10000 })
      await page.waitForTimeout(400)
      const text = await page.locator('body').innerText()
      expect(text.match(EMOJI)?.[0] ?? '', path).toBe('')
    }
  })

  test('화면 오류가 없다', () => {
    expect([...guest.errors, ...phone.errors, ...light.errors]).toEqual([])
  })
})
