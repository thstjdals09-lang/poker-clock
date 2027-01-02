import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core'
import { repoRoot } from '../../tools/local-stack/db.ts'
import { stack } from '../api/helpers.ts'

export const shotsDir = join(repoRoot, 'test-results', 'e2e')
mkdirSync(shotsDir, { recursive: true })

/** 설치돼 있는 크롬을 화면 없이 띄운다 (내려받는 브라우저 없음) */
export function launch(extraArgs: string[] = []): Promise<Browser> {
  // CI(리눅스 러너)에서는 크롬의 샌드박스를 쓸 수 없는 경우가 있어 끈다. 여는 것은 이 저장소의 화면뿐이다.
  const args = ['--disable-gpu', '--mute-audio', ...(process.env.CI ? ['--no-sandbox'] : []), ...extraArgs]
  return chromium.launch({ channel: 'chrome', headless: true, args })
}

export const appUrl = (path: string) => `${stack().url}/#${path}`

/**
 * 새 창. 기기의 화면 모드는 다크로 둔다 (앱은 고른 적이 없으면 기기 설정을 따른다).
 * 라이트 모드 점검은 theme.test.ts 가 colorScheme 을 'light' 로 주어 따로 한다.
 */
export async function newPage(browser: Browser, viewport = { width: 1366, height: 768 }, colorScheme: 'dark' | 'light' = 'dark'): Promise<{ context: BrowserContext; page: Page; errors: string[] }> {
  const context = await browser.newContext({ viewport, locale: 'ko-KR', timezoneId: 'Asia/Seoul', colorScheme })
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

/**
 * 오류·안내 창: 그 글이 창으로 떴는지 확인하고 "확인"을 눌러 닫는다.
 * (오류와 안내는 화면 아래 상자가 아니라 창으로 뜬다. 닫지 않으면 뒤의 화면을 누를 수 없다.)
 */
export async function closeNotice(page: Page, text: string, tone: 'error' | 'info' = 'error') {
  const notice = page.getByTestId('notice').filter({ hasText: text })
  await notice.waitFor({ timeout: 8000 })
  const shown = await notice.getAttribute('data-tone')
  if (shown !== tone) throw new Error(`알림 창의 종류가 ${tone} 이어야 하는데 ${shown} 입니다: ${text}`)
  await page.getByTestId('notice-ok').click()
  await notice.waitFor({ state: 'detached', timeout: 5000 })
}

export const shot = (page: Page, name: string) => page.screenshot({ path: join(shotsDir, `${name}.png`) })

/** "12:34" 또는 "1:02:03" → 초 */
export function seconds(text: string): number {
  const parts = text.replace(/[^0-9:]/g, '').split(':').map(Number)
  return parts.reduce((sum, n) => sum * 60 + n, 0)
}

/** 가로로 넘치는 내용이 없는지 (가로 스크롤이 생기면 안 된다) */
export const overflowX = (page: Page) => page.evaluate('document.documentElement.scrollWidth - window.innerWidth') as Promise<number>

// ── 클락 화면 점검 ──
interface Box { x: number; y: number; w: number; h: number }

/** 클락 화면 한 장 안의 글자 상자들: 화면 밖으로 나가거나 서로 겹치면 안 된다 */
const FACE_CHECK = `(() => {
  const faces = [...document.querySelectorAll('[data-testid="clock-face"]')]
  return faces.map((face) => {
    const f = face.getBoundingClientRect()
    const pick = (sel) => [...face.querySelectorAll(sel)].map((el) => {
      const r = el.getBoundingClientRect()
      return { x: r.left, y: r.top, w: r.width, h: r.height }
    }).filter((b) => b.w > 0 && b.h > 0)
    return {
      face: { x: f.left, y: f.top, w: f.width, h: f.height },
      // 서로 겹치면 안 되는 덩어리들
      parts: [...pick('.face-head'), ...pick('.face-main > .face-block'), ...pick('.face-foot'), ...pick('.face-in > .face-pay'), ...pick('.face-strip'), ...pick('.face-media')],
      // 자기 상자 밖으로 나가면 안 되는 글자들
      texts: [...pick('.face-title'), ...pick('.face-level'), ...pick('.face-timer'), ...pick('.face-blinds'), ...pick('.face-ante'), ...pick('.face-cell b'), ...pick('.face-cell span'), ...pick('.face-next'), ...pick('.face-reg'), ...pick('.face-brand')],
      timer: pick('.face-timer')[0] ?? null,
      // 글자가 잘려(…) 보이면 안 된다: 게임 이름·레벨·블라인드·아랫줄 값
      // (타이머는 숫자마다 고정 폭 칸을 써서 이 방법으로는 잴 수 없다. 칸 밖으로 나가는지는 texts 에서 본다)
      clipped: [...face.querySelectorAll('.face-title, .face-level, .face-blinds, .face-ante, .face-next, .face-cell b, .face-cell span, .face-reg')].filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.className + ': ' + el.textContent),
      inner: (() => { const el = face.querySelector('.face-in'); return { need: el.scrollHeight, have: el.clientHeight, needW: el.scrollWidth, haveW: el.clientWidth } })(),
    }
  })
})()`

export interface FaceReport { face: Box; parts: Box[]; texts: Box[]; timer: Box | null; clipped: string[]; inner: { need: number; have: number; needW: number; haveW: number } }

export function faceProblems(reports: FaceReport[]): string[] {
  const problems: string[] = []
  const tol = 1.5
  reports.forEach((r, n) => {
    const inside = (b: Box, what: string) => {
      if (b.x < r.face.x - tol || b.y < r.face.y - tol || b.x + b.w > r.face.x + r.face.w + tol || b.y + b.h > r.face.y + r.face.h + tol) {
        problems.push(`클락 ${n + 1}: ${what} 이(가) 칸 밖으로 나감 ${JSON.stringify(b)} / 칸 ${JSON.stringify(r.face)}`)
      }
    }
    r.parts.forEach((b, i) => inside(b, `덩어리 ${i}`))
    r.texts.forEach((b, i) => inside(b, `글자 ${i}`))
    for (let i = 0; i < r.parts.length; i++) {
      for (let j = i + 1; j < r.parts.length; j++) {
        const a = r.parts[i]
        const b = r.parts[j]
        const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
        const overlapY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
        if (overlapX > tol && overlapY > tol) problems.push(`클락 ${n + 1}: 덩어리 ${i} 와 ${j} 가 겹침 (${overlapX.toFixed(1)} x ${overlapY.toFixed(1)})`)
      }
    }
    if (r.inner.need > r.inner.have + tol) problems.push(`클락 ${n + 1}: 내용이 세로로 넘침 ${r.inner.need} > ${r.inner.have}`)
    if (r.inner.needW > r.inner.haveW + tol) problems.push(`클락 ${n + 1}: 내용이 가로로 넘침 ${r.inner.needW} > ${r.inner.haveW}`)
    for (const text of r.clipped) problems.push(`클락 ${n + 1}: 글자가 잘림 → ${text}`)
    if (!r.timer) problems.push(`클락 ${n + 1}: 타이머가 없음`)
  })
  return problems
}

/**
 * 화면이 다시 그려지고, 레벨이 바뀔 때의 전환 효과(미끄러짐·번쩍임, 0.5초쯤)가 끝날 때까지 기다린다.
 * 전환 중에는 칸이 잠깐 움직여서 자리를 재면 겹친 것처럼 나온다. 끝없이 도는 효과와 진행 막대는 기다리지 않는다.
 */
export const settle = (page: Page) => page.evaluate(`(async () => {
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  const moving = document.getAnimations().filter((a) => /face-slide|face-flash/.test(a.animationName || ''))
  await Promise.all(moving.map((a) => a.finished.catch(() => {})))
  await new Promise((r) => requestAnimationFrame(r))
})()`) as Promise<void>

/** 화면의 모든 클락을 잰다 (전환 효과가 끝난 뒤의 모습) */
export const faces = async (page: Page): Promise<FaceReport[]> => {
  await settle(page)
  return page.evaluate(FACE_CHECK) as Promise<FaceReport[]>
}

// ── 글자 대비 점검 ──
/**
 * 화면에 보이는 글자마다 글자색과 그 뒤 바탕색의 대비를 잰다 (WCAG 대비 비율).
 * 바탕은 조상들의 배경색을 차례로 겹쳐 구한다. 그림·그러데이션 위의 글자, 흐리게 꺼 둔 것(opacity)은 재지 않는다.
 * 돌려주는 것: 기준(min)에 못 미치는 글자 목록.
 */
export const lowContrast = (page: Page, min = 3) => page.evaluate(`((min) => {
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  const parse = (color) => {
    ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = '#000'; ctx.fillStyle = color; ctx.fillRect(0, 0, 1, 1)
    const d = ctx.getImageData(0, 0, 1, 1).data
    return [d[0], d[1], d[2], d[3] / 255]
  }
  const over = (top, under) => { const a = top[3]; return [0, 1, 2].map((i) => top[i] * a + under[i] * (1 - a)).concat(1) }
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4) }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]) }
  const bad = []
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  const seen = new Set()
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent.trim()
    const el = node.parentElement
    if (!text || !el || seen.has(el)) continue
    seen.add(el)
    const rect = el.getBoundingClientRect()
    if (rect.width < 2 || rect.height < 2) continue
    const style = getComputedStyle(el)
    if (style.visibility === 'hidden' || style.display === 'none') continue
    // 조상을 올라가며 배경을 모은다. 그림이나 흐림이 끼면 잴 수 없으므로 건너뛴다
    const layers = []; let skip = false
    for (let a = el; a; a = a.parentElement) {
      const s = getComputedStyle(a)
      if (Number(s.opacity) < 1 || s.backgroundImage !== 'none' && a !== document.body || a.tagName === 'OPTION') { skip = true; break }
      if (a.closest('[data-testid="clock-face"], [data-testid="promo-card"]')) { skip = true; break }
      layers.push(parse(s.backgroundColor))
      if (layers[layers.length - 1][3] >= 0.999) break
    }
    if (skip) continue
    let bg = parse(getComputedStyle(document.documentElement).backgroundColor)
    for (let i = layers.length - 1; i >= 0; i--) bg = over(layers[i], bg)
    const fg = over(parse(style.color), bg)
    const l1 = lum(fg), l2 = lum(bg)
    const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
    if (ratio < min) bad.push(ratio.toFixed(2) + ' ' + el.tagName.toLowerCase() + '.' + String(el.className).slice(0, 60) + ' «' + text.slice(0, 24) + '»')
  }
  return bad
})(${min})`) as Promise<string[]>
