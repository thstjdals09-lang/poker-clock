// 손님 화면의 매장 안내 정보와 홍보물: 운영자가 적고 올린 것이 손님 화면에 그대로, 곧바로 나온다.
// 숨김·기간·순서·삭제, 다른 매장의 접근 차단, 관리자가 내리기, 화면 크기별 넘침까지 본다.
import type { Browser, BrowserContext, Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { adminClient, client, makeStore, rpc, stack, type ApiStore } from '../api/helpers.ts'
import { appUrl, launch, newPage, overflowX, shot, signIn } from './helpers.ts'

let browser: Browser
let store: ApiStore
let rival: ApiStore
let op: { context: BrowserContext; page: Page; errors: string[] }
let guest: { context: BrowserContext; page: Page; errors: string[] }
let admin: { context: BrowserContext; page: Page; errors: string[] }
let poster: Buffer

const STORE = '포스터 홀덤펍'
const toast = (page: Page, text: string) => page.getByRole('status').filter({ hasText: text }).first().waitFor({ timeout: 8000 })
const dialog = (page: Page) => page.getByRole('dialog')
const today = (offset = 0) => new Date(Date.now() + 9 * 3600_000 + offset * 86400_000).toISOString().slice(0, 10)
const md = (date: string) => `${Number(date.slice(5, 7))}.${Number(date.slice(8, 10))}`

/** 손님 매장 화면의 포스터 제목들 (보이는 순서대로) */
const posterTitles = (page: Page) => page.getByTestId('promo-section').getByTestId('promo-card').evaluateAll(
  (cards) => cards.map((c: any) => c.getAttribute('aria-label').replace(/ 자세히 보기$/, ''))) as Promise<string[]>
const opRow = (title: string) => op.page.getByTestId('promo-row').filter({ hasText: title })
const opTitles = () => op.page.getByTestId('promo-row').evaluateAll((rows) => rows.map((r: any) => r.querySelector('p').textContent)) as Promise<string[]>

/** 세로 포스터 그림(PNG)을 브라우저에서 만든다 */
async function makePoster(page: Page): Promise<Buffer> {
  const base64 = await page.evaluate(`(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 600
    canvas.height = 800
    const ctx = canvas.getContext('2d')
    const g = ctx.createLinearGradient(0, 0, 600, 800)
    g.addColorStop(0, '#7a1f1f')
    g.addColorStop(1, '#1a1030')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, 600, 800)
    ctx.fillStyle = '#f2d98c'
    ctx.font = 'bold 84px sans-serif'
    ctx.fillText('FRIDAY', 60, 200)
    ctx.fillText('MAIN', 60, 300)
    ctx.fillStyle = '#fff'
    ctx.font = 'bold 120px sans-serif'
    ctx.fillText('3,000,000', 20, 520)
    ctx.font = 'bold 56px sans-serif'
    ctx.fillText('GTD', 60, 610)
    return canvas.toDataURL('image/png').split(',')[1]
  })()`) as string
  return Buffer.from(base64, 'base64')
}

/** 홍보물 하나를 운영 화면에서 올린다 */
async function addPromo(fields: { title: string; body?: string; link?: string; starts?: string; ends?: string; image?: boolean }) {
  const page = op.page
  await page.getByTestId('promo-new').click()
  const d = dialog(page)
  if (fields.image) {
    await d.locator('input[name="promo_image"]').setInputFiles({ name: 'poster.png', mimeType: 'image/png', buffer: poster })
    await d.getByTestId('promo-file-preview').waitFor()
  }
  await d.locator('input[name="promo_title"]').fill(fields.title)
  if (fields.body) await d.locator('textarea[name="promo_body"]').fill(fields.body)
  if (fields.link) await d.locator('input[name="promo_link"]').fill(fields.link)
  if (fields.starts) await d.locator('input[name="promo_starts"]').fill(fields.starts)
  if (fields.ends) await d.locator('input[name="promo_ends"]').fill(fields.ends)
  await d.getByTestId('promo-save').click()
  await toast(page, '홍보물을 올렸습니다')
  await opRow(fields.title).waitFor({ timeout: 8000 })
}

beforeAll(async () => {
  browser = await launch()
  const adminApi = await adminClient()
  store = await makeStore(adminApi, 'promo')
  rival = await makeStore(adminApi, 'promorival')
  await rpc(adminApi, 'admin_update_store', { p_id: store.storeId, p: { name: STORE } })
  const made = await rpc(store.c, 'create_tournament', { p: { name: 'FRIDAY MAIN', clock_label: 'TABLE A' } })
  await rpc(store.c, 'clock_command', { p_clock_id: made.clock_id, p_cmd: 'start' })

  op = await newPage(browser)
  guest = await newPage(browser)
  admin = await newPage(browser)
  await signIn(op.page, 'store', store.loginId, store.password)
  await op.page.getByTestId('store-name').waitFor()
  await signIn(admin.page, 'admin', 'admin', 'admin-pass-1234')
  await admin.page.getByRole('button', { name: '새 매장 발급' }).first().waitFor()
  poster = await makePoster(op.page)
})

afterAll(async () => {
  await browser?.close()
})

describe('매장 안내 정보', () => {
  test('아무것도 적지 않은 매장은 안내가 없다고 나오고, 게임은 보인다', async () => {
    await guest.page.goto(appUrl(`/s/${store.slug}`))
    await guest.page.getByTestId('store-info').waitFor({ timeout: 8000 })
    expect(await guest.page.getByTestId('store-info').innerText()).toContain('아직 안내 정보를 등록하지 않았습니다')
    expect(await guest.page.getByTestId('store-games').getByTestId('clock-row').count()).toBe(1)
    expect(await guest.page.getByTestId('promo-section').innerText()).toContain('등록된 이벤트·홍보물이 없습니다')
  })

  test('운영자가 주소·전화·영업 시간·링크를 저장하면 열려 있던 손님 화면에 바로 나온다', async () => {
    const page = op.page
    await page.getByRole('navigation', { name: '매장 메뉴' }).getByRole('link', { name: '매장·계정 설정' }).click()
    await page.locator('input[name="store_address"]').fill('서울 강남구 테헤란로 1, 3층')
    await page.locator('input[name="store_phone"]').fill('02-123-4567')
    await page.locator('textarea[name="store_hours"]').fill('매일 18:00 ~ 04:00\n월요일 휴무')
    await page.locator('textarea[name="store_description"]').fill('초보 환영! 매일 저녁 토너먼트가 열립니다.')

    // 위험한 주소는 저장되지 않는다
    await page.getByTestId('link-add').click()
    await page.getByLabel('링크 1 이름').fill('나쁜 링크')
    await page.getByLabel('링크 1 주소').fill('javascript:alert(1)')
    expect(await page.getByLabel('링크 1 주소').getAttribute('aria-invalid')).toBe('true')
    await page.getByTestId('store-save').click()
    await page.getByRole('alert').filter({ hasText: '링크의 주소를 확인해 주세요' }).first().waitFor({ timeout: 8000 })
    expect((await store.c.from('stores').select('phone, links').eq('id', store.storeId).single()).data).toEqual({ phone: '', links: [] })
    // 막힌 저장은 개발자 도구에도 한 줄 남는다. 그 밖의 오류는 없어야 한다.
    expect(op.errors.length).toBe(1)
    expect(op.errors[0]).toContain('링크의 주소를 확인해 주세요')
    op.errors.length = 0

    // 앞부분(https://)을 빼고 적어도 된다
    await page.getByLabel('링크 1 이름').fill('인스타그램')
    await page.getByLabel('링크 1 주소').fill('instagram.com/poster.holdem')
    await page.getByTestId('link-add').click()
    await page.getByLabel('링크 2 이름').fill('카카오톡 오픈채팅')
    await page.getByLabel('링크 2 주소').fill('https://open.kakao.com/o/abc123')
    await page.getByTestId('link-add').click()   // 비워 둔 줄은 저장할 때 버린다
    await page.getByTestId('store-save').click()
    await toast(page, '매장 정보를 저장했습니다')
    expect((await store.c.from('stores').select('links').eq('id', store.storeId).single()).data!.links).toEqual([
      { label: '인스타그램', url: 'https://instagram.com/poster.holdem' },
      { label: '카카오톡 오픈채팅', url: 'https://open.kakao.com/o/abc123' },
    ])
    expect(await page.getByTestId('link-row').count(), '저장 뒤 빈 줄이 사라진다').toBe(2)

    // 손님 화면은 새로 고치지 않아도 따라온다
    const g = guest.page
    await expect.poll(() => g.getByTestId('store-phone').count(), { timeout: 8000 }).toBe(1)
    expect(await g.getByTestId('store-phone').locator('a').getAttribute('href')).toBe('tel:021234567')
    expect(await g.getByTestId('store-hours').locator('p').innerText()).toBe('매일 18:00 ~ 04:00\n월요일 휴무')
    expect(await g.getByTestId('store-address').innerText()).toContain('서울 강남구 테헤란로 1, 3층')
    const maps = await g.getByTestId('store-address').locator('a').evaluateAll((as) => as.map((a: any) => a.href))
    expect(maps).toEqual([
      `https://map.naver.com/p/search/${encodeURIComponent('서울 강남구 테헤란로 1, 3층')}`,
      `https://map.kakao.com/link/search/${encodeURIComponent('서울 강남구 테헤란로 1, 3층')}`,
    ])
    const links = await g.getByTestId('store-link').evaluateAll((as) => as.map((a: any) => [a.innerText.replace(/\s*↗$/, '').trim(), a.href, a.target, a.rel]))
    expect(links).toEqual([
      ['인스타그램', 'https://instagram.com/poster.holdem', '_blank', 'noopener noreferrer nofollow'],
      ['카카오톡 오픈채팅', 'https://open.kakao.com/o/abc123', '_blank', 'noopener noreferrer nofollow'],
    ])
    expect(await g.getByTestId('store-description').innerText()).toBe('초보 환영! 매일 저녁 토너먼트가 열립니다.')
    await shot(g, 'promo-store-info')

    // 전체 목록의 매장 카드에도 주소와 영업 시간 첫 줄이 나온다
    await g.goto(appUrl('/'))
    const card = g.getByTestId('store-card').filter({ hasText: STORE })
    await card.waitFor({ timeout: 8000 })
    expect(await card.innerText()).toContain('서울 강남구 테헤란로 1, 3층')
    expect(await card.innerText()).toContain('매일 18:00 ~ 04:00')
    expect(await card.innerText()).not.toContain('월요일 휴무')
  })
})

describe('홍보물', () => {
  test('올리면 손님 첫 화면과 매장 화면에 포스터로 나온다. 시작 전인 것은 나오지 않는다', async () => {
    const page = op.page
    await guest.page.goto(appUrl('/'))
    await guest.page.getByTestId('store-card').filter({ hasText: STORE }).waitFor({ timeout: 8000 })
    expect(await guest.page.getByTestId('promo-card').filter({ hasText: STORE }).count()).toBe(0)

    await page.getByRole('navigation', { name: '매장 메뉴' }).getByRole('link', { name: '홍보물 관리' }).click()
    await page.getByText('올린 홍보물이 없습니다').waitFor({ timeout: 8000 })

    // 그림이 아닌 파일, 잘못된 링크, 거꾸로 된 기간은 올릴 수 없다
    await page.getByTestId('promo-new').click()
    const d = dialog(page)
    expect(await d.getByTestId('promo-save').isDisabled(), '제목이 없으면 올릴 수 없다').toBe(true)
    await d.locator('input[name="promo_title"]').fill('금요일 메인 토너먼트 GTD 300만')
    await d.locator('input[name="promo_image"]').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') })
    await d.getByText('PNG · JPG · WEBP · GIF 이미지만 올릴 수 있습니다.').waitFor()
    expect(await d.getByTestId('promo-save').isDisabled()).toBe(true)
    await d.locator('input[name="promo_image"]').setInputFiles({ name: 'poster.png', mimeType: 'image/png', buffer: poster })
    await d.getByTestId('promo-file-preview').waitFor()
    await d.locator('input[name="promo_link"]').fill('javascript:alert(1)')
    await d.getByText('https:// 로 시작하는 주소를 적어 주세요').waitFor()
    expect(await d.getByTestId('promo-save').isDisabled()).toBe(true)
    await d.locator('input[name="promo_link"]').fill('open.kakao.com/o/friday')
    await d.locator('input[name="promo_starts"]').fill(today(3))
    await d.locator('input[name="promo_ends"]').fill(today(1))
    await d.getByText('끝나는 날이 시작하는 날보다 빠릅니다.').waitFor()
    expect(await d.getByTestId('promo-save').isDisabled()).toBe(true)
    await d.locator('input[name="promo_starts"]').fill('')
    await d.locator('input[name="promo_ends"]').fill('')
    // 내용에 넣은 태그는 글자로만 보여야 한다
    await d.locator('textarea[name="promo_body"]').fill('매주 금요일 19:00 시작\n바이인 5만 · 리엔트리 2회\n<b>굵게</b><img src=x onerror="window.__xss=1">')
    await shot(page, 'promo-dialog')
    await d.getByTestId('promo-save').click()
    await toast(page, '홍보물을 올렸습니다')
    await opRow('금요일 메인 토너먼트 GTD 300만').waitFor({ timeout: 8000 })

    await addPromo({ title: '신규 손님 웰컴 이벤트', body: '처음 오신 분께 스타팅 칩 +5,000', ends: today(0) })
    await addPromo({ title: '다음 달 챔피언십 예고', starts: today(2), ends: today(20), image: true })

    expect(await opRow('금요일 메인 토너먼트 GTD 300만').getAttribute('data-state')).toBe('live')
    expect(await opRow('신규 손님 웰컴 이벤트').getAttribute('data-state')).toBe('live')
    expect(await opRow('다음 달 챔피언십 예고').getAttribute('data-state')).toBe('upcoming')
    expect(await opRow('다음 달 챔피언십 예고').innerText()).toContain(`${md(today(2))} ~ ${md(today(20))}`)
    expect(await page.getByTestId('promo-usage').innerText()).toContain('3 / 30개 · 지금 손님에게 보이는 것 2개')
    // 새로 올린 것이 맨 앞
    expect(await opTitles()).toEqual(['다음 달 챔피언십 예고', '신규 손님 웰컴 이벤트', '금요일 메인 토너먼트 GTD 300만'])
    await shot(page, 'promo-manage')

    // 올린 파일은 자기 매장 폴더의 홍보물 파일이다
    const rows = (await store.c.from('promos').select('title, image_path, link_url').order('created_at')).data!
    expect(rows[0].image_path).toMatch(new RegExp(`^${store.storeId}/promo-[0-9a-f-]+\\.png$`))
    expect(rows[0].link_url).toBe('https://open.kakao.com/o/friday')
    expect(rows[1].image_path).toBeNull()

    // 손님 첫 화면: 새로 고치지 않아도 포스터가 나온다
    const g = guest.page
    const mine = g.getByTestId('promo-section').getByTestId('promo-card').filter({ hasText: STORE })
    await expect.poll(() => mine.count(), { timeout: 8000 }).toBe(2)
    expect(await g.getByTestId('promo-section').innerText()).not.toContain('다음 달 챔피언십 예고')
    const withImage = mine.filter({ hasText: '금요일 메인 토너먼트 GTD 300만' })
    await expect.poll(() => withImage.locator('img').evaluate((img: any) => img.complete && img.naturalWidth), { timeout: 8000 }).toBe(600)
    expect(await mine.filter({ hasText: '신규 손님 웰컴 이벤트' }).innerText()).toContain('오늘까지')
    const card = g.getByTestId('store-card').filter({ hasText: STORE })
    expect(await card.getByTestId('store-promos').innerText()).toContain('이벤트 2개')
    await shot(g, 'promo-lobby')

    // 포스터를 누르면 크게 보이고, 내용·링크·매장으로 가는 길이 있다
    await withImage.click()
    const viewer = dialog(g)
    await viewer.getByTestId('promo-viewer').waitFor()
    const text = await viewer.innerText()
    expect(text).toContain('금요일 메인 토너먼트 GTD 300만')
    expect(text).toContain('매주 금요일 19:00 시작\n바이인 5만 · 리엔트리 2회')
    expect(text).toContain('<b>굵게</b><img src=x onerror="window.__xss=1">')
    expect(await g.evaluate('window.__xss')).toBeUndefined()
    expect(await viewer.locator('b').count()).toBe(0)
    const link = viewer.getByTestId('promo-link')
    expect([await link.getAttribute('href'), await link.getAttribute('target'), await link.getAttribute('rel')])
      .toEqual(['https://open.kakao.com/o/friday', '_blank', 'noopener noreferrer nofollow'])
    await g.waitForTimeout(250)
    await shot(g, 'promo-viewer')
    await viewer.getByTestId('promo-store-link').click()
    await expect.poll(() => g.url(), { timeout: 5000 }).toContain(`#/s/${store.slug}`)

    // 매장 화면: 매장이 정한 순서(새로 올린 것이 앞), 시작 전인 것은 없다
    await expect.poll(() => posterTitles(g), { timeout: 8000 }).toEqual(['신규 손님 웰컴 이벤트', '금요일 메인 토너먼트 GTD 300만'])
    await g.getByTestId('promo-card').filter({ hasText: '신규 손님 웰컴 이벤트' }).click()
    await dialog(g).getByTestId('promo-viewer').waitFor()
    expect(await dialog(g).innerText()).toContain('처음 오신 분께 스타팅 칩 +5,000')
    expect(await dialog(g).getByTestId('promo-link').count(), '링크가 없으면 버튼도 없다').toBe(0)
    expect(await dialog(g).getByTestId('promo-store-link').count(), '이미 그 매장 화면이다').toBe(0)
    await g.keyboard.press('Escape')
    await expect.poll(() => dialog(g).count()).toBe(0)
    await shot(g, 'promo-store')
  })

  test('숨기기·순서 바꾸기·고치기·삭제가 손님 화면에 바로 반영된다', async () => {
    const page = op.page
    const g = guest.page
    const A = '금요일 메인 토너먼트 GTD 300만'
    const B = '신규 손님 웰컴 이벤트'

    // 숨기기 → 다시 보이기
    await opRow(B).getByText('보이기', { exact: true }).click()
    await expect.poll(() => opRow(B).getAttribute('data-state'), { timeout: 8000 }).toBe('hidden')
    await expect.poll(() => posterTitles(g), { timeout: 8000 }).toEqual([A])
    await opRow(B).getByText('보이기', { exact: true }).click()
    await expect.poll(() => posterTitles(g), { timeout: 8000 }).toEqual([B, A])

    // 순서 바꾸기: A 를 한 칸 앞으로
    await page.getByRole('button', { name: `${A} 앞으로` }).click()
    await expect.poll(() => opTitles(), { timeout: 8000 }).toEqual(['다음 달 챔피언십 예고', A, B])
    await expect.poll(() => posterTitles(g), { timeout: 8000 }).toEqual([A, B])
    expect(await page.getByRole('button', { name: '다음 달 챔피언십 예고 앞으로' }).isDisabled()).toBe(true)
    expect(await page.getByRole('button', { name: `${B} 뒤로` }).isDisabled()).toBe(true)

    // 고치기: 제목과 기간을 바꾸고 이미지를 뺀다 → 예전 이미지 파일도 지워진다
    const before = (await store.c.from('promos').select('image_path').eq('title', A).single()).data!.image_path as string
    await opRow(A).getByRole('button', { name: '고치기' }).click()
    const d = dialog(page)
    expect(await d.locator('input[name="promo_title"]').inputValue()).toBe(A)
    await d.locator('input[name="promo_title"]').fill('금요일 메인 GTD 500만으로 증액')
    await d.locator('input[name="promo_ends"]').fill(today(5))
    await d.getByRole('button', { name: '빼기' }).click()
    await d.getByTestId('promo-save').click()
    await toast(page, '홍보물을 고쳤습니다')
    await expect.poll(() => posterTitles(g), { timeout: 8000 }).toEqual(['금요일 메인 GTD 500만으로 증액', B])
    const edited = g.getByTestId('promo-card').filter({ hasText: '금요일 메인 GTD 500만으로 증액' })
    expect(await edited.locator('img').count(), '이미지를 뺐으니 제목이 포스터 자리에 적힌다').toBe(0)
    expect(await edited.innerText()).toContain(`${md(today(5))}까지`)
    expect(await edited.innerText()).toContain('D-5')
    const url = store.c.storage.from('images').getPublicUrl(before).data.publicUrl
    await expect.poll(async () => (await fetch(url)).status, { timeout: 8000, message: '뺀 이미지 파일이 지워진다' }).toBeGreaterThanOrEqual(400)

    // 삭제: 확인을 거친 뒤 사라지고, 이미지 파일도 지워진다
    const C = '다음 달 챔피언십 예고'
    const cPath = (await store.c.from('promos').select('image_path').eq('title', C).single()).data!.image_path as string
    await opRow(C).getByRole('button', { name: '삭제' }).click()
    await dialog(page).getByRole('button', { name: '취소' }).click()
    expect(await opRow(C).count(), '취소하면 그대로').toBe(1)
    await opRow(C).getByRole('button', { name: '삭제' }).click()
    await dialog(page).getByRole('button', { name: '삭제' }).click()
    await toast(page, '삭제했습니다')
    await expect.poll(() => opRow(C).count(), { timeout: 8000 }).toBe(0)
    expect((await store.c.from('promos').select('id')).data!.length).toBe(2)
    const cUrl = store.c.storage.from('images').getPublicUrl(cPath).data.publicUrl
    await expect.poll(async () => (await fetch(cUrl)).status, { timeout: 8000 }).toBeGreaterThanOrEqual(400)
  })

  test('다른 매장과 손님은 이 매장의 홍보물·안내 정보를 바꿀 수 없다', async () => {
    const mine = (await store.c.from('promos').select('id, title').order('title')).data!
    expect(mine.length).toBe(2)
    // 다른 매장 계정: 보이지도 않고, 고치기·지우기·남의 매장 이름으로 올리기가 모두 막힌다
    expect((await rival.c.from('promos').select('id')).data).toEqual([])
    expect((await rival.c.from('promos').update({ title: '바꿔치기' }).eq('id', mine[0].id).select('id')).data).toEqual([])
    expect((await rival.c.from('promos').delete().eq('id', mine[0].id).select('id')).data).toEqual([])
    expect((await rival.c.from('promos').insert({ store_id: store.storeId, title: '남의 매장에 올리기' })).error).not.toBeNull()
    expect((await rival.c.from('stores').update({ phone: '000', links: [] }).eq('id', store.storeId).select('id')).data).toEqual([])
    // 자기 것이라도 관리자가 내린 표시는 건드릴 수 없다
    expect((await store.c.from('promos').update({ is_blocked: true }).eq('id', mine[0].id)).error).not.toBeNull()
    // 위험한 링크는 서버가 거절한다 (화면의 검사를 건너뛰어도)
    expect((await store.c.from('promos').update({ link_url: 'javascript:alert(1)' }).eq('id', mine[0].id)).error).not.toBeNull()
    expect((await store.c.from('promos').update({ image_path: `${rival.storeId}/promo-12345678-abcd.png` }).eq('id', mine[0].id)).error).not.toBeNull()
    expect((await store.c.from('stores').update({ links: [{ label: '나쁜 링크', url: 'javascript:alert(1)' }] }).eq('id', store.storeId)).error).not.toBeNull()
    // 손님(로그인 없음)
    const anon = client()
    expect((await anon.from('promos').select('id')).error).not.toBeNull()
    expect((await anon.from('promos').insert({ store_id: store.storeId, title: '손님이 올리기' })).error).not.toBeNull()
    expect((await anon.rpc('admin_set_promo_blocked', { p_id: mine[0].id, p_blocked: true })).error).not.toBeNull()
    expect((await store.c.rpc('admin_set_promo_blocked', { p_id: mine[0].id, p_blocked: true })).error).not.toBeNull()
    // 그대로다
    expect((await store.c.from('promos').select('id, title').order('title')).data).toEqual(mine)
    expect((await store.c.from('stores').select('phone').eq('id', store.storeId).single()).data!.phone).toBe('02-123-4567')
    // 다른 매장의 손님 화면에는 이 매장의 홍보물이 없다
    const res = await fetch(`${stack().url}/rest/v1/rpc/public_store`, {
      method: 'POST', headers: { apikey: stack().anonKey, 'content-type': 'application/json' }, body: JSON.stringify({ p_slug: rival.slug }),
    })
    expect(((await res.json()) as { promos: unknown[] }).promos).toEqual([])
  })

  test('관리자가 내리면 손님 화면에서 사라지고, 매장 화면에는 “관리자가 내림”으로 나온다', async () => {
    const page = admin.page
    const g = guest.page
    const B = '신규 손님 웰컴 이벤트'
    await page.goto(appUrl(`/admin/stores/${store.storeId}`))
    const row = page.getByTestId('admin-promo-row').filter({ hasText: B })
    await row.waitFor({ timeout: 8000 })
    expect(await page.getByTestId('admin-promo-row').count()).toBe(2)
    await shot(page, 'promo-admin')
    await row.getByRole('button', { name: '내리기' }).click()
    await toast(page, '홍보물을 내렸습니다')
    await expect.poll(() => posterTitles(g), { timeout: 8000 }).toEqual(['금요일 메인 GTD 500만으로 증액'])

    // 매장 화면: 내려졌다고 보이고, 보이기를 다시 켜도 되살아나지 않는다
    await expect.poll(() => opRow(B).getAttribute('data-state'), { timeout: 8000 }).toBe('blocked')
    expect(await opRow(B).innerText()).toContain('관리자가 내림')
    await opRow(B).getByText('보이기', { exact: true }).click()
    await op.page.waitForTimeout(600)
    await opRow(B).getByText('보이기', { exact: true }).click()
    await op.page.waitForTimeout(600)
    expect(await opRow(B).getAttribute('data-state')).toBe('blocked')
    expect(await posterTitles(g)).toEqual(['금요일 메인 GTD 500만으로 증액'])

    await row.getByRole('button', { name: '다시 올리기' }).click()
    await toast(page, '홍보물을 다시 올렸습니다')
    await expect.poll(() => posterTitles(g), { timeout: 8000 }).toEqual(['금요일 메인 GTD 500만으로 증액', B])
    await expect.poll(() => opRow(B).getAttribute('data-state'), { timeout: 8000 }).toBe('live')
  })

  test('매장을 목록에서 숨기면 홍보물도 손님에게 보이지 않는다', async () => {
    const g = guest.page
    await g.goto(appUrl('/'))
    await g.getByTestId('store-card').filter({ hasText: STORE }).waitFor({ timeout: 8000 })
    await store.c.from('stores').update({ is_listed: false }).eq('id', store.storeId)
    await expect.poll(() => g.getByTestId('store-card').filter({ hasText: STORE }).count(), { timeout: 8000 }).toBe(0)
    expect(await g.getByTestId('promo-card').filter({ hasText: STORE }).count()).toBe(0)
    await op.page.goto(appUrl('/store/promos'))
    await op.page.getByText('홍보물도 손님에게 보이지 않습니다').waitFor({ timeout: 8000 })
    await store.c.from('stores').update({ is_listed: true }).eq('id', store.storeId)
    await expect.poll(() => g.getByTestId('promo-card').filter({ hasText: STORE }).count(), { timeout: 8000 }).toBe(2)
  })
})

describe('화면 크기와 긴 글', () => {
  test('포스터가 많고 글이 길어도 휴대폰·태블릿·넓은 화면에서 넘치거나 겹치지 않는다', async () => {
    // 긴 제목·긴 주소·긴 링크 이름, 포스터 9장 (첫 화면은 6장만 먼저 보인다)
    await store.c.from('stores').update({
      address: '서울특별시강남구테헤란로길게이어지는주소를띄어쓰기없이아주길게적었을때도넘치면안된다123번길45',
      hours: '월~목 18:00 ~ 04:00\n금·토 15:00 ~ 06:00\n일요일 15:00 ~ 02:00\n명절 당일 휴무',
      links: [
        { label: '인스타그램', url: 'https://instagram.com/poster.holdem' },
        { label: '카카오톡 오픈채팅', url: 'https://open.kakao.com/o/abc123' },
        { label: '네이버 플레이스 예약하기', url: 'https://example.com/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' },
      ],
    }).eq('id', store.storeId)
    for (let i = 1; i <= 7; i++) {
      const { error } = await store.c.from('promos').insert({
        store_id: store.storeId, sort_order: i === 1 ? -200 : -100 - i,   // 긴 제목의 것이 맨 앞
        title: i === 1 ? '아주 긴 제목의 이벤트 안내입니다 띄어쓰기없이도넘치지않아야합니다ABCDEFGHIJKLMNOP' : `주간 이벤트 ${i}`,
        body: i === 1 ? `${'긴내용'.repeat(120)}\nhttps://example.com/${'x'.repeat(200)}` : '',
        ends_on: i === 2 ? today(3) : null,
      })
      expect(error).toBeNull()
    }

    // 전체 목록에는 매장마다 앞의 6개까지만 실린다. 다른 매장의 것 2개를 더해 8개가 되게 한다.
    for (const title of ['옆 매장 오픈 이벤트', '옆 매장 주말 토너먼트']) {
      expect((await rival.c.from('promos').insert({ store_id: rival.storeId, title })).error).toBeNull()
    }

    const g = guest.page
    for (const size of [{ width: 390, height: 844 }, { width: 768, height: 1024 }, { width: 1366, height: 768 }, { width: 1920, height: 1080 }]) {
      await g.setViewportSize(size)
      // 전체 목록: 처음에는 6장, “전체 보기”를 누르면 8장 (이 매장 6 + 옆 매장 2)
      await g.goto(appUrl('/'))
      const section = g.getByTestId('promo-section')
      await expect.poll(() => section.getByTestId('promo-card').count(), { timeout: 8000 }).toBe(6)
      expect(await overflowX(g), `lobby ${size.width}`).toBeLessThanOrEqual(1)
      await shot(g, `promo-lobby-${size.width}`)
      await g.getByTestId('promo-more').click()
      await expect.poll(() => section.getByTestId('promo-card').count()).toBe(8)
      expect(await section.getByTestId('promo-card').filter({ hasText: STORE }).count(), '한 매장은 6장까지').toBe(6)
      // 매장 카드의 개수는 전부를 센다
      expect(await g.getByTestId('store-card').filter({ hasText: STORE }).getByTestId('store-promos').innerText()).toContain('이벤트 9개')
      // 포스터는 모두 세로 3:4 이고 서로 겹치지 않는다
      const boxes = await section.getByTestId('promo-card').evaluateAll((cards) => cards.map((c: any) => { const r = c.getBoundingClientRect(); return [r.left, r.top, r.width, r.height] })) as number[][]
      for (const [, , w, h] of boxes) expect(w / h, `포스터 비율 ${size.width}`).toBeCloseTo(0.75, 1)
      for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
          const [ax, ay, aw, ah] = boxes[i]
          const [bx, by, bw, bh] = boxes[j]
          const overlap = Math.min(ax + aw, bx + bw) - Math.max(ax, bx) > 1 && Math.min(ay + ah, by + bh) - Math.max(ay, by) > 1
          expect(overlap, `포스터 ${i} 와 ${j} 가 겹침 (${size.width})`).toBe(false)
        }
      }
      expect(await overflowX(g), `lobby all ${size.width}`).toBeLessThanOrEqual(1)

      // 크게 보기: 긴 글이 창 밖으로 나가지 않는다
      await section.getByTestId('promo-card').filter({ hasText: '아주 긴 제목의 이벤트 안내입니다' }).click()
      await dialog(g).getByTestId('promo-viewer').waitFor()
      await g.waitForTimeout(200)
      const inner = await dialog(g).evaluate((el: any) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, bottom: r.bottom, sw: el.scrollWidth, cw: el.clientWidth } })
      expect(inner.left).toBeGreaterThanOrEqual(-1)
      expect(inner.right).toBeLessThanOrEqual(size.width + 1)
      expect(inner.bottom).toBeLessThanOrEqual(size.height + 1)
      expect(inner.sw).toBeLessThanOrEqual(inner.cw + 1)
      expect(await overflowX(g), `viewer ${size.width}`).toBeLessThanOrEqual(1)
      if (size.width === 390) await shot(g, 'promo-viewer-390')
      await g.keyboard.press('Escape')

      // 매장 화면
      await g.goto(appUrl(`/s/${store.slug}`))
      await expect.poll(() => g.getByTestId('promo-section').getByTestId('promo-card').count(), { timeout: 8000 }).toBe(9)
      await g.getByTestId('store-link').first().waitFor()
      expect(await overflowX(g), `store ${size.width}`).toBeLessThanOrEqual(1)
      // 안내 정보의 글과 버튼이 자기 칸 밖으로 나가지 않는다
      const info = await g.getByTestId('store-info').evaluate((el: any) => {
        const box = el.getBoundingClientRect()
        return [...el.querySelectorAll('p, a, dd')].filter((n: any) => { const r = n.getBoundingClientRect(); return r.width > 0 && (r.left < box.left - 1 || r.right > box.right + 1) }).map((n: any) => n.textContent.slice(0, 30))
      })
      expect(info, `안내 정보 넘침 ${size.width}`).toEqual([])
      await shot(g, `promo-store-${size.width}`)
    }

    // 운영 화면: 홍보물 관리, 매장 설정
    for (const size of [{ width: 390, height: 844 }, { width: 1024, height: 768 }, { width: 1920, height: 1080 }]) {
      await op.page.setViewportSize(size)
      await op.page.goto(appUrl('/store/promos'))
      await expect.poll(() => op.page.getByTestId('promo-row').count(), { timeout: 8000 }).toBe(9)
      expect(await overflowX(op.page), `op promos ${size.width}`).toBeLessThanOrEqual(1)
      await shot(op.page, `promo-manage-${size.width}`)
      await op.page.getByTestId('promo-new').click()
      await dialog(op.page).locator('input[name="promo_title"]').waitFor()
      expect(await overflowX(op.page), `op dialog ${size.width}`).toBeLessThanOrEqual(1)
      if (size.width === 390) await shot(op.page, 'promo-dialog-390')
      await op.page.keyboard.press('Escape')
      await op.page.goto(appUrl('/store/settings'))
      await op.page.getByTestId('link-row').first().waitFor({ timeout: 8000 })
      expect(await overflowX(op.page), `op settings ${size.width}`).toBeLessThanOrEqual(1)
      await shot(op.page, `promo-settings-${size.width}`)
    }
    await admin.page.setViewportSize({ width: 390, height: 844 })
    await admin.page.reload()
    await expect.poll(() => admin.page.getByTestId('admin-promo-row').count(), { timeout: 8000 }).toBe(9)
    expect(await overflowX(admin.page), 'admin 390').toBeLessThanOrEqual(1)
  })

  test('손님 화면에는 운영 버튼이 없고, 화면 오류가 없었다', async () => {
    const g = guest.page
    await g.setViewportSize({ width: 1366, height: 768 })
    for (const path of ['/', `/s/${store.slug}`]) {
      await g.goto(appUrl(path))
      await g.getByTestId('promo-card').first().waitFor({ timeout: 8000 })
      expect(await g.getByRole('button', { name: /고치기|삭제|새 홍보물|내리기|저장|올리기/ }).count(), path).toBe(0)
      expect(await g.locator('input[type="file"], [data-testid="promo-new"], [data-testid="promo-row"]').count(), path).toBe(0)
    }
    expect(guest.errors).toEqual([])
    expect(op.errors).toEqual([])
    expect(admin.errors).toEqual([])
  })
})
