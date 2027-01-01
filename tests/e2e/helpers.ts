import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core'
import { repoRoot } from '../../tools/local-stack/db.ts'
import { stack } from '../api/helpers.ts'

export const shotsDir = join(repoRoot, 'test-results', 'e2e')
mkdirSync(shotsDir, { recursive: true })

/** 설치돼 있는 크롬을 화면 없이 띄운다 (내려받는 브라우저 없음) */
export function launch(): Promise<Browser> {
  return chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-gpu', '--mute-audio'] })
}

export const appUrl = (path: string) => `${stack().url}/#${path}`

export async function newPage(browser: Browser, viewport = { width: 1366, height: 768 }): Promise<{ context: BrowserContext; page: Page; errors: string[] }> {
  const context = await browser.newContext({ viewport, locale: 'ko-KR', timezoneId: 'Asia/Seoul' })
  const page = await context.newPage()
  const errors: string[] = []
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`))
  page.on('console', (msg) => {
    // 서버가 요청을 거절한 것(권한 시험 등)은 브라우저가 알아서 적는 줄이라 뺀다
    if (msg.type() === 'error' && !/Failed to load resource/.test(msg.text())) errors.push(`console: ${msg.text()}`)
  })
  return { context, page, errors }
}

export async function signIn(page: Page, role: 'store' | 'admin', loginId: string, password: string) {
  await page.goto(appUrl(`/${role}/login`))
  await page.locator('input[name="login_id"]').fill(loginId)
  await page.locator('input[name="password"]').fill(password)
  await page.getByRole('button', { name: '로그인' }).click()
}

export const shot = (page: Page, name: string) => page.screenshot({ path: join(shotsDir, `${name}.png`) })

/** "12:34" 또는 "1:02:03" → 초 */
export function seconds(text: string): number {
  const parts = text.replace(/[^0-9:]/g, '').split(':').map(Number)
  return parts.reduce((sum, n) => sum * 60 + n, 0)
}

/** 가로로 넘치는 내용이 없는지 (가로 스크롤이 생기면 안 된다) */
export const overflowX = (page: Page) => page.evaluate('document.documentElement.scrollWidth - window.innerWidth') as Promise<number>
