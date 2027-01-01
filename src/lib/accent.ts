// 매장 강조색. 서버는 색 이름만 받는다 (아무 색이나 받으면 글자가 안 읽히는 조합이 생긴다).
export const ACCENTS = [
  { id: '', label: '기본', color: '#f0a23a' },
  { id: 'purple', label: '보라', color: '#8b7fd6' },
  { id: 'blue', label: '파랑', color: '#5fa3c9' },
  { id: 'green', label: '초록', color: '#56b683' },
  { id: 'red', label: '빨강', color: '#e2635b' },
  { id: 'pink', label: '분홍', color: '#e889ad' },
] as const

const BY_ID = new Map<string, string>(ACCENTS.map((a) => [a.id, a.color]))
BY_ID.set('orange', '#f0a23a')

/** 색 이름 → 색 값. 모르는 이름이면 기본(주황) */
export const accentColor = (id: string | null | undefined): string => BY_ID.get(id ?? '') ?? BY_ID.get('')!
