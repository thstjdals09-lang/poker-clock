// 종이로 뽑는 것들: 매장 QR 포스터(그림 저장·인쇄), 게임 정보 창의 스트럭쳐 표(그림 저장·인쇄).
import { copyFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as jsqrModule from 'jsqr'
import type { Browser, BrowserContext, Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { adminClient, makeStore, rpc, stack, type ApiStore } from '../api/helpers.ts'
import { appUrl, launch, newPage, overflowX, shot, shotsDir, signIn } from './helpers.ts'

// jsqr 는 묶는 방식에 따라 내보내는 모양이 달라서 함수를 찾아 쓴다
const jsQR = ((jsqrModule as any).default?.default ?? (jsqrModule as any).default ?? jsqrModule) as (data: Uint8ClampedArray, width: number, height: number) => { data: string } | null

type Win = { context: BrowserContext; page: Page; errors: string[] }
let browser: Browser
let store: ApiStore
let op: Win
let guest: Win
let clockId = ''

/** 포스터의 QR 자리만 잘라 읽는다 (휴대폰 카메라가 하는 일) */
const readQr = async (page: Page): Promise<string | null> => {
  const size = 400
  const pixels = await page.evaluate(`(() => {
    const c = document.querySelector('[data-testid="poster-canvas"]')
    const t = document.createElement('canvas'); t.width = t.height = ${size}
    const x = t.getContext('2d'); x.imageSmoothingEnabled = false
    x.drawImage(c, 300 - 44, 770 - 44, 728, 728, 0, 0, ${size}, ${size})
    return Array.from(x.getImageData(0, 0, ${size}, ${size}).data)
  })()`) as number[]
  return jsQR(Uint8ClampedArray.from(pixels), size, size)?.data ?? null
}
const pngSize = (path: string) => {
  const bytes = readFileSync(path)
  expect(bytes.subarray(1, 4).toString('latin1')).toBe('PNG')
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), bytes: bytes.length }
}
/** 인쇄 창 대신: 인쇄가 불린 순간의 화면 상태를 적어 둔다 */
const stubPrint = (page: Page) => page.evaluate(`(() => {
  window.__prints = []
  window.print = () => {
    const sheet = document.querySelector('body > .oh-print-sheet img')
    window.__prints.push({ printing: document.body.classList.contains('oh-printing'), hasImage: !!sheet && sheet.naturalWidth > 0, width: sheet ? sheet.naturalWidth : 0 })
    window.dispatchEvent(new Event('afterprint'))
  }
})()`)
const prints = (page: Page) => page.evaluate('window.__prints') as Promise<{ printing: boolean; hasImage: boolean; width: number }[]>

beforeAll(async () => {
  browser = await launch()
  store = await makeStore(await adminClient(), 'sheet')
  const made = await rpc(store.c, 'create_tournament', { p: { name: 'SHEET EVENT', starting_chips: 30000, buy_in: 50000, guarantee: 1000000, prize_unit: 'P' } })
  clockId = made.clock_id
  op = await newPage(browser)
  guest = await newPage(browser)
  await signIn(op.page, 'store', store.loginId, store.password)
  await op.page.getByTestId('store-name').waitFor()
})

afterAll(async () => {
  await browser?.close()
})

describe('QR 포스터', () => {
  test('매장 메뉴에서 열면 우리 매장 손님 화면으로 가는 QR 이 그려진다 (실제로 읽힌다)', async () => {
    const page = op.page
    await page.getByRole('navigation', { name: '매장 메뉴' }).getByRole('link', { name: 'QR 포스터' }).click()
    await page.locator('[data-testid="poster-canvas"][data-ready="1"]').waitFor({ timeout: 10000 })
    const url = `${stack().url}/#/s/${store.slug}`
    expect(await page.getByTestId('poster-url').innerText()).toBe(url)
    expect(await readQr(page)).toBe(url)
    expect(await overflowX(page)).toBeLessThanOrEqual(0)
    await shot(page, 'sheet-poster-page')
    // QR 이 가리키는 주소는 실제 손님 화면이다
    await guest.page.goto(url)
    await guest.page.getByRole('heading', { name: 'sheet 매장' }).first().waitFor({ timeout: 10000 })
  })

  test('아래 글을 바꿔도 QR 은 그대로 읽히고, 그림으로 저장하면 A4 크기의 PNG 가 내려온다', async () => {
    const page = op.page
    await page.locator('input[name="poster_caption"]').fill('찍으면 오늘의 게임이 보여요')
    await page.waitForTimeout(300)
    expect(await readQr(page)).toBe(`${stack().url}/#/s/${store.slug}`)
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('poster-save').click()])
    expect(download.suggestedFilename()).toBe('sheet 매장 QR 포스터.png')
    const path = await download.path()
    const size = pngSize(path)
    expect([size.width, size.height]).toEqual([1240, 1754])
    expect(size.bytes).toBeGreaterThan(20_000)
    copyFileSync(path, join(shotsDir, 'sheet-poster.png'))
  })

  test('인쇄: 포스터 그림 한 장만 인쇄하고, 끝나면 화면이 원래대로 돌아온다', async () => {
    const page = op.page
    await stubPrint(page)
    await page.getByTestId('poster-print').click()
    await expect.poll(() => prints(page)).toEqual([{ printing: true, hasImage: true, width: 1240 }])
    await expect.poll(() => page.evaluate('document.body.classList.contains("oh-printing") || !!document.querySelector(".oh-print-sheet")')).toBe(false)
    // 인쇄 화면에서는 앱 화면이 빠지고 그림만 남는다
    await page.emulateMedia({ media: 'print' })
    const printing = await page.evaluate(`(() => {
      document.body.classList.add('oh-printing')
      const shown = getComputedStyle(document.getElementById('root')).display
      document.body.classList.remove('oh-printing')
      return shown
    })()`)
    expect(printing).toBe('none')
    await page.emulateMedia({ media: 'screen' })
  })
})

describe('스트럭쳐 표', () => {
  test('게임 정보 창에서 스트럭쳐를 그림으로 저장하고 인쇄할 수 있다', async () => {
    const page = guest.page
    await page.goto(appUrl(`/c/${clockId}`))
    await page.getByTestId('game-info-open').click()
    await page.getByTestId('info-structure').waitFor({ timeout: 8000 })
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('structure-save').click()])
    expect(download.suggestedFilename()).toBe('SHEET EVENT 스트럭쳐.png')
    const path = await download.path()
    const size = pngSize(path)
    expect(size.width).toBe(1240)
    expect(size.height).toBeGreaterThanOrEqual(1754)
    expect(size.bytes).toBeGreaterThan(20_000)
    copyFileSync(path, join(shotsDir, 'sheet-structure.png'))

    await stubPrint(page)
    await page.getByTestId('structure-print').click()
    await expect.poll(() => prints(page)).toEqual([{ printing: true, hasImage: true, width: 1240 }])
    await expect.poll(() => page.evaluate('!!document.querySelector(".oh-print-sheet")')).toBe(false)
    await page.waitForTimeout(300)
    await shot(page, 'sheet-info')
  })

  test('화면 오류가 없다', () => {
    expect([...op.errors, ...guest.errors]).toEqual([])
  })
})
