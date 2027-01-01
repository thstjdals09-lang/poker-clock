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
  places: { place: number; pct: number; amount: number }[]
  unit: string
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null)

/** 서버에서 온 입상 비율을 숫자 목록으로 (잘못된 값은 버린다) */
export function sanitizePayouts(raw: unknown): number[] {
  if (!Array.isArray(raw)) return []
  return raw.filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= 100).slice(0, 50)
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

  return {
    left, entries, tracking: busts > 0, totalChips, avgStack, collected, pool: pool !== null && pool > 0 ? pool : null,
    overlay, guaranteeMet, places: pool !== null && pool > 0 ? payoutAmounts(pool, input.payouts) : [], unit: input.prize_unit.trim(),
  }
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
