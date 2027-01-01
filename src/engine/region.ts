// 주소에서 지역 이름을 뽑는다 (손님 첫 화면의 지역 필터). "서울특별시 강남구 …" → 서울 · 강남구

const SIDO: [RegExp, string][] = [
  [/^서울(특별시|시)?$/, '서울'], [/^부산(광역시|시)?$/, '부산'], [/^대구(광역시|시)?$/, '대구'], [/^인천(광역시|시)?$/, '인천'],
  [/^광주(광역시|시)?$/, '광주'], [/^대전(광역시|시)?$/, '대전'], [/^울산(광역시|시)?$/, '울산'], [/^세종(특별자치시|시)?$/, '세종'],
  [/^경기(도)?$/, '경기'], [/^강원(특별자치도|도)?$/, '강원'], [/^충(청)?북(도)?$/, '충북'], [/^충(청)?남(도)?$/, '충남'],
  [/^전(라)?북(특별자치도|도)?$/, '전북'], [/^전(라)?남(도)?$/, '전남'], [/^경(상)?북(도)?$/, '경북'], [/^경(상)?남(도)?$/, '경남'],
  [/^제주(특별자치도|도|시)?$/, '제주'],
]

export interface Region {
  /** 시·도: 서울, 경기 … */
  sido: string
  /** 시·군·구 (없을 수 있다) */
  sigungu: string
}

/** 주소의 앞부분으로 지역을 알아낸다. 시·도로 시작하지 않는 주소는 null */
export function regionOf(address: string): Region | null {
  const parts = address.trim().split(/\s+/)
  const hit = SIDO.find(([pattern]) => pattern.test(parts[0] ?? ''))
  if (!hit) return null
  const second = parts[1] ?? ''
  return { sido: hit[1], sigungu: /[시군구]$/.test(second) ? second : '' }
}

/** 매장들의 주소에서 지역 목록을 만든다 (매장이 많은 지역부터) */
export function regionList(addresses: string[]): { sido: string; count: number }[] {
  const counts = new Map<string, number>()
  for (const a of addresses) {
    const r = regionOf(a)
    if (r) counts.set(r.sido, (counts.get(r.sido) ?? 0) + 1)
  }
  return [...counts.entries()].map(([sido, count]) => ({ sido, count })).sort((a, b) => b.count - a.count || a.sido.localeCompare(b.sido, 'ko'))
}
