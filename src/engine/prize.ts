// 진행 숫자와 프라이즈 계산. 서버는 숫자만 저장하고, 화면이 이 규칙으로 계산한다.
// 금액의 단위(P·포인트·만원 등)는 매장이 적는 글자일 뿐이고 계산에는 쓰지 않는다.

export interface PrizeInput {
  /** 지금까지의 엔트리 (리엔트리 포함). null 이면 세지 않는 게임 */
  entries: number | null
  /** 탈락한 엔트리 수 */
  busts: number
  addons: number
  starting_chips: number | null
  addon_chips: number | null
  /** 엔트리 하나가 프라이즈에 보태는 금액 */
  buy_in: number | null
  addon_price: number | null
  /** 개런티: 모인 금액이 이보다 적어도 이만큼은 지급한다 */
  guarantee: number | null
  prize_unit: string
  /** 입상 비율(%), 1등부터 */
  payouts: number[]
  /** 매장이 직접 적은 등수별 상금 글자, 1등부터. 있으면 비율 계산 대신 이 글자를 보여 준다 */
  prize_labels?: string[]
}

/** 한 등수의 상금 표기 */
export interface Award {
  place: number
  /** 전체 표기: 1,500,000P · 직접 적은 글자는 그대로 */
  text: string
  /** 좁은 칸용 표기: 1.5M */
  short: string
}

export interface PrizeView {
  /** 남은 인원. 엔트리를 세지 않으면 null */
  left: number | null
  entries: number | null
  /** 탈락을 하나라도 입력했는지 (남은 인원을 따로 보여 줄지) */
  tracking: boolean
  totalChips: number | null
  avgStack: number | null
  /** 엔트리·애드온으로 모인 금액. 바이인을 넣지 않았으면 null */
  collected: number | null
  /** 지급되는 프라이즈 풀: 모인 금액과 개런티 중 큰 쪽. 둘 다 없으면 null */
  pool: number | null
  /** 개런티에 모자라는 금액 (매장이 채우는 몫). 없으면 0 */
  overlay: number
  /** 개런티를 다 채웠는지 */
  guaranteeMet: boolean
  /** 오버레이가 개런티에서 차지하는 비율 (0~1). 오버레이가 없으면 0 */
  overlayRatio: number
  /**
   * 화면에 보여 주는 오버레이 퍼센트 (사용자 결정, 2027-01-02: 오버레이는 금액이 아니라 퍼센트로만 보여 준다).
   * 오버레이가 없으면 0, 있으면 1~100. 조금이라도 모였으면 100 으로, 조금이라도 모자라면 0 으로 보이지 않게 1~99 로 맞춘다.
   */
  overlayPercent: number
  places: { place: number; pct: number; amount: number }[]
  /** 등수별 상금: 직접 적은 글자가 있으면 그것, 없으면 비율로 계산한 금액 */
  awards: Award[]
  /** 상금을 직접 적은 게임인지 */
  written: boolean
  unit: string
}

/** 직접 적는 상금 한 칸의 글자 수 한도 (클락의 상금 줄에서 잘리지 않고 읽히는 길이. 서버 트리거와 같은 값) */
export const PRIZE_LABEL_MAX = 12

/** 앞뒤 빈칸 떼기. 서버 트리거(app.tournaments_prize_labels)가 떼는 글자와 같다 */
export const trimLabel = (text: string): string => text.replace(/^[\s\u200B]+|[\s\u200B]+$/g, '')
/** 붙여 넣은 글에 섞인 탭·줄바꿈 같은 제어 문자를 빈칸으로 바꾼다 (서버는 제어 문자가 든 상금 글자를 받지 않는다) */
export const cleanLabel = (text: string): string => text.replace(/[\u0000-\u001F\u007F-\u009F]/g, ' ')
/** 글자 수 (이모지처럼 두 칸짜리 글자도 하나로 센다. 서버의 char_length 와 같다) */
export const labelLength = (text: string): number => [...text].length

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null)

/** 서버에서 온 입상 비율을 숫자 목록으로 (잘못된 값은 버린다) */
export function sanitizePayouts(raw: unknown): number[] {
  if (!Array.isArray(raw)) return []
  return raw.filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= 100).slice(0, 50)
}

/** 서버에서 온 상금 글자 목록. 등수는 자리 순서라서 빈 칸이 나오면 그 앞까지만 쓴다 */
export function sanitizeLabels(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const list: string[] = []
  for (const v of raw.slice(0, 50)) {
    const text = typeof v === 'string' ? [...trimLabel(v)].slice(0, PRIZE_LABEL_MAX).join('') : ''
    if (text === '') break
    list.push(text)
  }
  return list
}

/**
 * 현황판(클락)에 보여 줄 등수. 입상권 안에서 탈락이 나오면 아직 정해지지 않은 등수만 남긴다:
 * 7등이 나오면(6명 남음) 1~6등, 5등까지 나오면(4명 남음) 1~4등.
 * 탈락을 세지 않거나, 게임 시작 전이거나 레지가 아직 열려 있으면(regOpen: 리엔트리로 인원이 다시 는다) 전부 보여 준다.
 */
export function awardsLeft<T>(awards: T[], left: number | null, opts: { tracking: boolean; regOpen: boolean }): T[] {
  if (left === null || !opts.tracking || opts.regOpen || left >= awards.length) return awards
  return awards.slice(0, Math.max(1, left))
}

/** 현황판 상금 줄에 보여 줄 칸 수 */
export const PAY_MAX = 12

export interface PayCell { id: string; cap: string; value: string }

/** 글자 폭 어림: 한글처럼 넓은 글자는 1, 숫자·영문·기호는 0.5 */
const textUnits = (text: string): number => [...text].reduce((sum, ch) => sum + ((ch.codePointAt(0) ?? 0) >= 0x1100 ? 1 : 0.5), 0)

/**
 * 현황판 상금 줄의 칸과 한 줄의 칸 수. 12칸까지이고, 자리가 더 많으면 마지막 칸에 나머지 자리를 묶어 적는다.
 * 한 줄에는 여섯 칸까지, 긴 글자(한글 다섯 자보다 긴 것)가 있으면 네 칸까지 놓고 줄마다 칸 수를 고르게 나눈다.
 */
export function payLayout(awards: Award[]): { cells: PayCell[]; cols: number } {
  const over = awards.length > PAY_MAX
  const cells: PayCell[] = awards.slice(0, over ? PAY_MAX - 1 : PAY_MAX).map((a) => ({ id: String(a.place), cap: placeLabel(a.place), value: a.short }))
  if (over) cells.push({ id: 'more', cap: `${placeLabel(PAY_MAX)}–${placeLabel(awards.length)}`, value: `+${awards.length - PAY_MAX + 1}` })
  if (cells.length === 0) return { cells, cols: 0 }
  const perRow = Math.max(...cells.map((c) => textUnits(c.value))) > 5 ? 4 : 6
  const rows = Math.ceil(cells.length / perRow)
  return { cells, cols: Math.ceil(cells.length / rows) }
}

export function derivePrize(input: PrizeInput): PrizeView {
  const entries = num(input.entries)
  const busts = Math.max(0, Math.min(input.busts || 0, entries ?? 0))
  const addons = Math.max(0, input.addons || 0)
  const left = entries === null ? null : entries - busts
  const chips = num(input.starting_chips)
  const addonChips = num(input.addon_chips) ?? 0

  const totalChips = entries !== null && chips !== null && entries > 0 ? entries * chips + addons * addonChips : null
  const avgStack = totalChips !== null && left !== null && left > 0 ? Math.round(totalChips / left) : null

  const buyIn = num(input.buy_in)
  const collected = buyIn === null ? null : (entries ?? 0) * buyIn + addons * (num(input.addon_price) ?? 0)
  const guarantee = num(input.guarantee)
  const hasGuarantee = guarantee !== null && guarantee > 0
  const pool = collected === null && !hasGuarantee ? null : Math.max(collected ?? 0, hasGuarantee ? guarantee : 0)
  // 오버레이는 모인 금액을 알 때만 계산한다 (바이인을 넣지 않은 게임은 알 수 없다)
  const overlay = hasGuarantee && collected !== null ? Math.max(0, guarantee - collected) : 0
  const guaranteeMet = hasGuarantee && collected !== null && collected >= guarantee
  const overlayRatio = overlay > 0 && hasGuarantee ? overlay / guarantee : 0
  const overlayPercent = overlayRatio <= 0 ? 0 : overlayRatio >= 1 ? 100 : Math.min(99, Math.max(1, Math.round(overlayRatio * 100)))

  const unit = input.prize_unit.trim()
  const labels = sanitizeLabels(input.prize_labels)
  const written = labels.length > 0
  // 직접 적은 상금이 있으면 비율 계산은 쓰지 않는다
  const places = !written && pool !== null && pool > 0 ? payoutAmounts(pool, input.payouts) : []
  const awards: Award[] = written
    ? labels.map((text, i) => ({ place: i + 1, text, short: text }))
    : places.map((p) => ({ place: p.place, text: formatPrize(p.amount, unit), short: formatPrizeShort(p.amount) }))

  return {
    left, entries, tracking: busts > 0, totalChips, avgStack, collected, pool: pool !== null && pool > 0 ? pool : null,
    overlay, guaranteeMet, overlayRatio, overlayPercent, places, awards, written, unit,
  }
}

/**
 * 오버레이 순위. 오버레이가 난 것만 골라, 개런티에서 모자라는 퍼센트가 큰 순서로 세운다.
 * 화면에 보이는 퍼센트가 같으면 같은 순위다 (1위 · 1위 · 3위). 같은 순위 안에서는 실제 비율이 큰 쪽이 앞이다.
 * 비율까지 같으면(엔트리가 없는 게임들의 100% 등) `tie` 로 차례를 정한다. 없으면 받은 차례 그대로.
 */
export function rankOverlays<T extends { prize: PrizeView }>(list: T[], tie?: (a: T, b: T) => number): (T & { rank: number })[] {
  const rows = list.filter((x) => x.prize.overlay > 0)
  rows.sort((a, b) => b.prize.overlayPercent - a.prize.overlayPercent || b.prize.overlayRatio - a.prize.overlayRatio || (tie ? tie(a, b) : 0))
  let rank = 0
  return rows.map((row, i) => {
    if (i === 0 || rows[i - 1].prize.overlayPercent !== row.prize.overlayPercent) rank = i + 1
    return { ...row, rank }
  })
}

/**
 * 비율대로 나눈 금액. 소수점 아래는 버리고, 버려서 남은 금액은 1등에게 준다
 * (비율의 합이 100 일 때 금액의 합이 풀과 정확히 같다).
 */
export function payoutAmounts(pool: number, payouts: number[]): { place: number; pct: number; amount: number }[] {
  const list = sanitizePayouts(payouts)
  if (list.length === 0 || pool <= 0) return []
  const places = list.map((pct, i) => ({ place: i + 1, pct, amount: Math.floor((pool * pct) / 100) }))
  const sumPct = list.reduce((a, b) => a + b, 0)
  if (Math.abs(sumPct - 100) < 0.0001) {
    const paid = places.reduce((a, p) => a + p.amount, 0)
    places[0].amount += pool - paid
  }
  return places
}

/** 입상 인원에 맞는 기본 비율 (1~10명). 매장이 고친 뒤 저장한다 */
export function payoutPreset(places: number): number[] {
  const table: Record<number, number[]> = {
    1: [100],
    2: [65, 35],
    3: [50, 30, 20],
    4: [45, 27, 17, 11],
    5: [40, 25, 16, 11, 8],
    6: [36, 23, 15, 11, 8, 7],
    7: [33, 21, 14, 11, 8, 7, 6],
    8: [31, 20, 13, 10, 8, 7, 6, 5],
    9: [29, 18, 13, 10, 8, 7, 6, 5, 4],
    10: [27, 17, 12, 10, 8, 7, 6, 5, 4.5, 3.5],
  }
  return table[Math.max(1, Math.min(10, Math.round(places)))]
}

/** 금액 표기: 1,500,000P */
export function formatPrize(amount: number, unit = ''): string {
  return `${Math.round(amount).toLocaleString('en-US')}${unit}`
}

/** 좁은 칸용 금액 표기: 1.5M · 300K (나누어떨어지지 않으면 소수 한두 자리). 줄인 글자와 단위가 붙어 읽히지 않게 한 칸 띈다 (400K P) */
export function formatPrizeShort(amount: number, unit = ''): string {
  const trim = (v: number) => String(Number(v.toFixed(2)))
  const tail = unit ? ` ${unit}` : ''
  if (amount >= 1_000_000) return `${trim(amount / 1_000_000)}M${tail}`
  if (amount >= 10_000) return `${trim(amount / 1_000)}K${tail}`
  return formatPrize(amount, unit)
}

/** 등수 표기: 1st 2nd 3rd 4th */
export function placeLabel(place: number): string {
  const tens = place % 100
  if (tens >= 11 && tens <= 13) return `${place}th`
  return `${place}${['th', 'st', 'nd', 'rd'][place % 10] ?? 'th'}`
}
