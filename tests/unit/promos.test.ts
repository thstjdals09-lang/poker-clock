// 홍보물·매장 안내 정보 계산: 링크 검사, 기간 표시, 상태 판정.
import { describe, expect, it } from 'vitest'
import {
  cleanLinks, daysBetween, endingLabel, isHttpUrl, mapLinks, normalizeUrl, periodLabel, promoState, seoulDate, telHref,
} from '../../src/data/promos.ts'

describe('링크 주소', () => {
  it('http(s) 주소만 받는다', () => {
    for (const ok of ['https://instagram.com/store', 'http://example.com/a?b=1&c=2', 'HTTPS://EXAMPLE.COM', 'https://open.kakao.com/o/abc#x']) {
      expect(isHttpUrl(ok), ok).toBe(true)
    }
    for (const bad of ['javascript:alert(1)', ' https://a.com', 'data:text/html,x', '//a.com', 'ftp://a.com', 'https://a.com/ b', 'https://a.com/"x', 'https://a.com/<b>', '', `https://a.com/${'x'.repeat(300)}`]) {
      expect(isHttpUrl(bad), bad).toBe(false)
    }
  })

  it('앞부분을 빼고 적은 주소에는 https:// 를 붙이고, 다른 방식의 주소는 고치지 않는다', () => {
    expect(normalizeUrl('  instagram.com/store ')).toBe('https://instagram.com/store')
    expect(normalizeUrl('http://a.com')).toBe('http://a.com')
    expect(normalizeUrl('')).toBe('')
    expect(normalizeUrl('javascript:alert(1)')).toBe('javascript:alert(1)')
    expect(isHttpUrl(normalizeUrl('javascript:alert(1)'))).toBe(false)
    expect(isHttpUrl(normalizeUrl('open.kakao.com/o/abc'))).toBe(true)
  })

  it('서버에서 온 값 중 쓸 수 있는 링크만 남긴다', () => {
    expect(cleanLinks([
      { label: ' 인스타그램 ', url: 'https://instagram.com/a' },
      { label: '나쁜 링크', url: 'javascript:alert(1)' },
      { label: '', url: 'https://a.com' },
      { label: 3, url: 'https://a.com' },
      'https://a.com',
      null,
    ])).toEqual([{ label: '인스타그램', url: 'https://instagram.com/a' }])
    expect(cleanLinks(null)).toEqual([])
    expect(cleanLinks({ label: 'x', url: 'https://a.com' })).toEqual([])
    expect(cleanLinks(Array.from({ length: 9 }, (_, i) => ({ label: `링크 ${i}`, url: 'https://a.com' }))).length).toBe(6)
  })
})

describe('기간', () => {
  it('한국 날짜로 바꾼다 (자정 앞뒤)', () => {
    expect(seoulDate(Date.parse('2027-01-11T14:59:59Z'))).toBe('2027-01-11')
    expect(seoulDate(Date.parse('2027-01-11T15:00:00Z'))).toBe('2027-01-12')
    expect(seoulDate(Date.parse('2026-12-31T15:00:00Z'))).toBe('2027-01-01')
  })

  it('기간을 짧게 적는다', () => {
    expect(periodLabel({ starts_on: '2027-01-12', ends_on: '2027-01-31' })).toBe('1.12 ~ 1.31')
    expect(periodLabel({ starts_on: '2027-01-12', ends_on: '2027-01-12' })).toBe('1.12')
    expect(periodLabel({ starts_on: null, ends_on: '2027-02-05' })).toBe('2.5까지')
    expect(periodLabel({ starts_on: '2027-12-01', ends_on: null })).toBe('12.1부터')
    expect(periodLabel({ starts_on: null, ends_on: null })).toBe('')
  })

  it('곧 끝나는 것만 남은 날을 알린다', () => {
    const p = (ends_on: string | null) => ({ starts_on: null, ends_on })
    expect(endingLabel(p('2027-01-12'), '2027-01-12')).toBe('오늘까지')
    expect(endingLabel(p('2027-01-15'), '2027-01-12')).toBe('D-3')
    expect(endingLabel(p('2027-01-19'), '2027-01-12')).toBe('D-7')
    expect(endingLabel(p('2027-01-20'), '2027-01-12')).toBe('')
    expect(endingLabel(p('2027-01-11'), '2027-01-12')).toBe('')
    expect(endingLabel(p(null), '2027-01-12')).toBe('')
    expect(daysBetween('2026-12-30', '2027-01-02')).toBe(3)
  })

  it('상태: 관리자가 내림 > 숨김 > 기간 전 > 기간 끝 > 노출 중', () => {
    const base = { is_visible: true, is_blocked: false, starts_on: null, ends_on: null }
    const today = '2027-01-12'
    expect(promoState(base, today)).toBe('live')
    expect(promoState({ ...base, starts_on: '2027-01-12', ends_on: '2027-01-12' }, today)).toBe('live')
    expect(promoState({ ...base, starts_on: '2027-01-13' }, today)).toBe('upcoming')
    expect(promoState({ ...base, ends_on: '2027-01-11' }, today)).toBe('ended')
    expect(promoState({ ...base, is_visible: false, ends_on: '2027-01-11' }, today)).toBe('hidden')
    expect(promoState({ ...base, is_visible: false, is_blocked: true }, today)).toBe('blocked')
  })
})

describe('매장 안내', () => {
  it('전화번호로 볼 수 있을 때만 전화 걸기 주소를 만든다', () => {
    expect(telHref('02-123-4567')).toBe('tel:021234567')
    expect(telHref('010 1234 5678')).toBe('tel:01012345678')
    expect(telHref('+82 10-1234-5678')).toBe('tel:+821012345678')
    expect(telHref('카카오톡으로 문의')).toBeNull()
    expect(telHref('')).toBeNull()
    expect(telHref('123')).toBeNull()
  })

  it('주소로 지도 주소를 만든다 (주소의 특수 문자는 주소 안에 가둔다)', () => {
    expect(mapLinks('   ')).toBeNull()
    const links = mapLinks('서울 강남구 봉은사로 1 & 2층?x=1')!
    expect(links.naver).toBe(`https://map.naver.com/p/search/${encodeURIComponent('서울 강남구 봉은사로 1 & 2층?x=1')}`)
    expect(links.kakao.startsWith('https://map.kakao.com/link/search/')).toBe(true)
    expect(isHttpUrl(links.naver) && isHttpUrl(links.kakao)).toBe(true)
  })
})
