// 클락 화면 디자인 설정.
// DB(designs.config, tournaments.design_config)에는 이 모양의 JSON 이 저장된다.
// 손님 화면에도 그대로 전달되므로, 쓰기 전에 항상 sanitizeDesign 으로 검증한다
// (정해진 항목·색 형식·범위만 통과시켜 저장된 값이 화면 스타일에 그대로 끼어들지 못하게 한다).

export const TEMPLATE_IDS = ['hunter', 'classic', 'broadcast', 'minimal', 'casino', 'neon', 'paper', 'custom'] as const
export type TemplateId = (typeof TEMPLATE_IDS)[number]

export const LAYOUT_IDS = ['center', 'focus', 'blinds', 'split', 'mirror', 'sidebar', 'lower'] as const
export type LayoutId = (typeof LAYOUT_IDS)[number]

export const FONT_IDS = ['sans', 'condensed', 'poster', 'mono', 'digital', 'serif'] as const
export type FontId = (typeof FONT_IDS)[number]

export const ANIMATION_IDS = ['none', 'pulse', 'glow', 'slide'] as const
export type AnimationId = (typeof ANIMATION_IDS)[number]

export const BG_MODES = ['solid', 'linear', 'radial'] as const
export type BgMode = (typeof BG_MODES)[number]

export interface FontInfo {
  label: string
  stack: string
  weight: number
  /** 숫자 한 글자의 너비(em). 타이머를 칸에 맞춰 그려 숫자가 바뀌어도 흔들리지 않게 한다. */
  digit: number
}

const KOREAN = `'Pretendard Variable', Pretendard, 'Noto Sans KR', 'Apple SD Gothic Neo', 'Malgun Gothic', sans-serif`

export const FONTS: Record<FontId, FontInfo> = {
  sans: { label: '고딕 (기본)', stack: KOREAN, weight: 700, digit: 0.66 },
  condensed: { label: '좁은 고딕 (방송)', stack: `'Oswald', 'Arial Narrow', ${KOREAN}`, weight: 600, digit: 0.5 },
  poster: { label: '포스터', stack: `'Bebas Neue', 'Oswald', Impact, ${KOREAN}`, weight: 400, digit: 0.44 },
  mono: { label: '고정폭', stack: `'Roboto Mono', Consolas, 'Courier New', monospace, ${KOREAN}`, weight: 600, digit: 0.62 },
  digital: { label: '디지털', stack: `'Orbitron', 'Roboto Mono', ${KOREAN}`, weight: 700, digit: 0.8 },
  serif: { label: '세리프 (클래식)', stack: `'Playfair Display', Georgia, 'Times New Roman', 'Noto Serif KR', serif`, weight: 700, digit: 0.58 },
}

export const LAYOUTS: Record<LayoutId, string> = {
  center: '세로 배치 (시간 위, 블라인드 아래)',
  focus: '시간 집중 (시간을 가장 크게)',
  blinds: '블라인드 집중 (블라인드 위에 크게)',
  split: '좌우 배치 (시간 왼쪽, 블라인드 오른쪽)',
  mirror: '좌우 반대 (블라인드 왼쪽, 시간 오른쪽)',
  sidebar: '정보 옆줄 (다음 레벨 등을 오른쪽에 세로로)',
  lower: '아래 띠 (배경을 넓게, 클락은 아래에)',
}

/** 배치 고르기 화면에 쓰는 짧은 이름 */
export const LAYOUT_NAMES: Record<LayoutId, string> = {
  center: '세로 배치',
  focus: '시간 집중',
  blinds: '블라인드 집중',
  split: '좌우 배치',
  mirror: '좌우 반대',
  sidebar: '정보 옆줄',
  lower: '아래 띠',
}

/** 시간 칸과 블라인드 칸이 옆으로 나란한 배치 (설명 글은 시간 칸 아래에 둔다) */
export const isRowLayout = (layout: LayoutId): boolean => layout === 'split' || layout === 'mirror' || layout === 'lower'

export const ANIMATIONS: Record<AnimationId, string> = {
  none: '없음',
  pulse: '박동 (마지막 구간에 시간이 뜀)',
  glow: '빛 번짐',
  slide: '레벨 전환 슬라이드',
}

export interface DesignConfig {
  template: TemplateId
  layout: LayoutId
  // 배경
  bgMode: BgMode
  bgColor: string
  bgColor2: string
  /** images 저장소의 경로. 없으면 빈 문자열 */
  bgImage: string
  /** 배경 이미지를 어둡게 (0~0.9) */
  bgDim: number
  // 로고
  showLogo: boolean
  logoScale: number
  // 글꼴
  titleFont: FontId
  blindsFont: FontId
  timerFont: FontId
  // 크기 (배율)
  titleScale: number
  levelScale: number
  timerScale: number
  blindsScale: number
  infoScale: number
  // 글자 색
  textColor: string
  mutedColor: string
  accentColor: string
  timerColor: string
  blindsColor: string
  // 블록(패널)과 테두리
  panelColor: string
  panelOpacity: number
  borderWidth: number
  borderColor: string
  radius: number
  // 효과
  animation: AnimationId
  /** 남은 시간이 이 초 이하이면 강조 (0 이면 끔) */
  warnSeconds: number
  warnColor: string
  breakColor: string
  // 표시 항목
  showStore: boolean
  showAnte: boolean
  showNext: boolean
  showNextBreak: boolean
  /** 레지 마감까지 남은 시간 (게임에 레지 마감 레벨을 정했을 때) */
  showReg: boolean
  showInfo: boolean
  /** 프라이즈 풀·개런티와 입상 금액 (게임에 바이인이나 개런티를 넣었을 때) */
  showPrize: boolean
  showProgress: boolean
  showWallClock: boolean
  /** 레벨이 바뀌거나 브레이크가 시작·종료될 때 화면 위에 알림 띠를 잠깐 보여 준다 */
  showAlerts: boolean
}

const BASE: DesignConfig = {
  template: 'custom',
  layout: 'center',
  bgMode: 'linear',
  bgColor: '#101418',
  bgColor2: '#1b2129',
  bgImage: '',
  bgDim: 0.45,
  showLogo: true,
  logoScale: 1,
  titleFont: 'sans',
  blindsFont: 'sans',
  timerFont: 'sans',
  titleScale: 1,
  levelScale: 1,
  timerScale: 1,
  blindsScale: 1,
  infoScale: 1,
  textColor: '#f5f5f4',
  mutedColor: '#9ca3af',
  accentColor: '#34d399',
  timerColor: '#ffffff',
  blindsColor: '#f5f5f4',
  panelColor: '#000000',
  panelOpacity: 0.28,
  borderWidth: 1,
  borderColor: '#34d399',
  radius: 2,
  animation: 'pulse',
  warnSeconds: 60,
  warnColor: '#f87171',
  breakColor: '#38bdf8',
  showStore: true,
  showAnte: true,
  showNext: true,
  showNextBreak: true,
  showReg: true,
  showInfo: true,
  showPrize: true,
  showProgress: true,
  showWallClock: false,
  showAlerts: true,
}

export interface TemplateInfo {
  id: TemplateId
  name: string
  description: string
  config: DesignConfig
}

export const TEMPLATES: TemplateInfo[] = [
  {
    id: 'hunter',
    name: '오버레이 헌터',
    description: '로고의 검정 바탕에 주황과 보라, 크림색 글자. 기본 모습',
    config: {
      ...BASE, template: 'hunter', layout: 'center',
      bgMode: 'radial', bgColor: '#2a2350', bgColor2: '#091114',
      titleFont: 'sans', blindsFont: 'condensed', timerFont: 'condensed',
      textColor: '#ebe3cd', mutedColor: '#a7b1ab', accentColor: '#f0a23a', timerColor: '#fff8e8', blindsColor: '#f6c177',
      panelColor: '#091114', panelOpacity: 0.55, borderWidth: 3, borderColor: '#776ca6', radius: 3,
      animation: 'pulse', warnColor: '#e197b8', breakColor: '#69cef4',
    },
  },
  {
    id: 'classic',
    name: '클래식 포커',
    description: '녹색 펠트와 금색. 오프라인 매장에 익숙한 모습',
    config: {
      ...BASE, template: 'classic', layout: 'center',
      bgMode: 'radial', bgColor: '#0d4a36', bgColor2: '#04170f',
      titleFont: 'serif', blindsFont: 'condensed', timerFont: 'condensed',
      textColor: '#f8f3e3', mutedColor: '#b9c7b5', accentColor: '#e5c05a', timerColor: '#ffffff', blindsColor: '#f3d98a',
      panelColor: '#02120c', panelOpacity: 0.45, borderWidth: 2, borderColor: '#e5c05a', radius: 2,
      animation: 'pulse', warnColor: '#ff8a7a', breakColor: '#e5c05a',
    },
  },
  {
    id: 'broadcast',
    name: '방송용 프리미엄',
    description: '짙은 남색과 선명한 파랑. 중계 화면처럼 좌우로 나눈 배치',
    config: {
      ...BASE, template: 'broadcast', layout: 'split',
      bgMode: 'linear', bgColor: '#070b14', bgColor2: '#13203a',
      titleFont: 'condensed', blindsFont: 'condensed', timerFont: 'condensed',
      textColor: '#f1f5f9', mutedColor: '#8ea3c0', accentColor: '#38bdf8', timerColor: '#ffffff', blindsColor: '#ffffff',
      panelColor: '#0b1220', panelOpacity: 0.72, borderWidth: 1, borderColor: '#38bdf8', radius: 1,
      animation: 'slide', warnColor: '#fbbf24', breakColor: '#a78bfa', showWallClock: true,
    },
  },
  {
    id: 'minimal',
    name: '미니멀 다크',
    description: '검은 바탕에 숫자만 또렷하게. 장식 없음',
    config: {
      ...BASE, template: 'minimal', layout: 'focus',
      bgMode: 'solid', bgColor: '#0a0a0a', bgColor2: '#0a0a0a',
      titleFont: 'sans', blindsFont: 'mono', timerFont: 'mono',
      textColor: '#fafafa', mutedColor: '#8a8a8a', accentColor: '#d4d4d4', timerColor: '#ffffff', blindsColor: '#e5e5e5',
      panelColor: '#000000', panelOpacity: 0, borderWidth: 0, borderColor: '#404040', radius: 0,
      animation: 'none', warnColor: '#f87171', breakColor: '#d4d4d4', showStore: false,
    },
  },
  {
    id: 'casino',
    name: '카지노',
    description: '짙은 붉은색과 금색 테두리, 빛 번짐 효과',
    config: {
      ...BASE, template: 'casino', layout: 'center',
      bgMode: 'radial', bgColor: '#6a0d1a', bgColor2: '#160306',
      titleFont: 'poster', blindsFont: 'poster', timerFont: 'poster',
      textColor: '#fff6dc', mutedColor: '#d9b98a', accentColor: '#f6c544', timerColor: '#ffe9a6', blindsColor: '#ffffff',
      panelColor: '#0d0204', panelOpacity: 0.6, borderWidth: 3, borderColor: '#f6c544', radius: 3,
      animation: 'glow', warnColor: '#ffffff', breakColor: '#f6c544',
    },
  },
  {
    id: 'neon',
    name: '네온',
    description: '검은 바탕에 분홍·청록 빛. 디지털 숫자와 아래쪽 정보 줄',
    config: {
      ...BASE, template: 'neon', layout: 'lower',
      bgMode: 'linear', bgColor: '#0b0616', bgColor2: '#12082a',
      titleFont: 'condensed', blindsFont: 'condensed', timerFont: 'digital',
      textColor: '#f3ecff', mutedColor: '#a79bc8', accentColor: '#ff5fb7', timerColor: '#7df9ff', blindsColor: '#ffffff',
      panelColor: '#08040f', panelOpacity: 0.7, borderWidth: 2, borderColor: '#ff5fb7', radius: 2,
      animation: 'glow', warnColor: '#ffe066', breakColor: '#7df9ff',
    },
  },
  {
    id: 'paper',
    name: '종이 포스터',
    description: '크림색 종이에 검은 글자와 주황. 밝은 매장에서 잘 보이는 밝은 화면',
    config: {
      ...BASE, template: 'paper', layout: 'blinds',
      bgMode: 'solid', bgColor: '#f6efdf', bgColor2: '#f6efdf',
      titleFont: 'poster', blindsFont: 'poster', timerFont: 'condensed',
      textColor: '#16201f', mutedColor: '#4f5a56', accentColor: '#b85c07', timerColor: '#091114', blindsColor: '#091114',
      panelColor: '#fffdf8', panelOpacity: 0.9, borderWidth: 3, borderColor: '#091114', radius: 2,
      animation: 'none', warnColor: '#c62828', breakColor: '#1f6f99',
    },
  },
  {
    id: 'custom',
    name: '커스텀',
    description: '모든 항목을 직접 정하는 빈 바탕',
    config: BASE,
  },
]

const TEMPLATE_BY_ID = new Map(TEMPLATES.map((t) => [t.id, t]))

export function templateConfig(id: TemplateId): DesignConfig {
  return { ...(TEMPLATE_BY_ID.get(id) ?? TEMPLATES[0]).config }
}

/** 디자인을 정하지 않은 클락에 쓰는 기본 모습 */
export const DEFAULT_DESIGN: DesignConfig = templateConfig('hunter')

const COLOR = /^#[0-9a-fA-F]{6}$/
// 저장소 경로: {매장 id}/파일. 주소나 스타일 문법이 끼어들 수 없는 글자만 허용한다.
const IMAGE_PATH = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[A-Za-z0-9_\-./]{1,180}$/

export const isColor = (v: unknown): v is string => typeof v === 'string' && COLOR.test(v)
export const isImagePath = (v: unknown): v is string => typeof v === 'string' && IMAGE_PATH.test(v) && !v.includes('..')

const oneOf = <T extends string>(list: readonly T[], v: unknown, fallback: T): T =>
  typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : fallback
const color = (v: unknown, fallback: string): string => (isColor(v) ? v.toLowerCase() : fallback)
const num = (v: unknown, min: number, max: number, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback
const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback)

/** 저장된 값을 검증해 완전한 설정으로 만든다. 빠졌거나 잘못된 항목은 템플릿의 값으로 채운다. */
export function sanitizeDesign(raw: unknown): DesignConfig {
  const r = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>
  const template = oneOf(TEMPLATE_IDS, r.template, DEFAULT_DESIGN.template)
  const d = templateConfig(template)
  return {
    template,
    layout: oneOf(LAYOUT_IDS, r.layout, d.layout),
    bgMode: oneOf(BG_MODES, r.bgMode, d.bgMode),
    bgColor: color(r.bgColor, d.bgColor),
    bgColor2: color(r.bgColor2, d.bgColor2),
    bgImage: isImagePath(r.bgImage) ? r.bgImage : '',
    bgDim: num(r.bgDim, 0, 0.9, d.bgDim),
    showLogo: bool(r.showLogo, d.showLogo),
    logoScale: num(r.logoScale, 0.5, 2, d.logoScale),
    titleFont: oneOf(FONT_IDS, r.titleFont, d.titleFont),
    blindsFont: oneOf(FONT_IDS, r.blindsFont, d.blindsFont),
    timerFont: oneOf(FONT_IDS, r.timerFont, d.timerFont),
    titleScale: num(r.titleScale, 0.6, 1.5, d.titleScale),
    levelScale: num(r.levelScale, 0.6, 1.5, d.levelScale),
    timerScale: num(r.timerScale, 0.6, 1.3, d.timerScale),
    blindsScale: num(r.blindsScale, 0.6, 1.4, d.blindsScale),
    infoScale: num(r.infoScale, 0.6, 1.5, d.infoScale),
    textColor: color(r.textColor, d.textColor),
    mutedColor: color(r.mutedColor, d.mutedColor),
    accentColor: color(r.accentColor, d.accentColor),
    timerColor: color(r.timerColor, d.timerColor),
    blindsColor: color(r.blindsColor, d.blindsColor),
    panelColor: color(r.panelColor, d.panelColor),
    panelOpacity: num(r.panelOpacity, 0, 1, d.panelOpacity),
    borderWidth: Math.round(num(r.borderWidth, 0, 6, d.borderWidth)),
    borderColor: color(r.borderColor, d.borderColor),
    radius: num(r.radius, 0, 6, d.radius),
    animation: oneOf(ANIMATION_IDS, r.animation, d.animation),
    warnSeconds: Math.round(num(r.warnSeconds, 0, 600, d.warnSeconds)),
    warnColor: color(r.warnColor, d.warnColor),
    breakColor: color(r.breakColor, d.breakColor),
    showStore: bool(r.showStore, d.showStore),
    showAnte: bool(r.showAnte, d.showAnte),
    showNext: bool(r.showNext, d.showNext),
    showNextBreak: bool(r.showNextBreak, d.showNextBreak),
    showReg: bool(r.showReg, d.showReg),
    showInfo: bool(r.showInfo, d.showInfo),
    showPrize: bool(r.showPrize, d.showPrize),
    showProgress: bool(r.showProgress, d.showProgress),
    showWallClock: bool(r.showWallClock, d.showWallClock),
    showAlerts: bool(r.showAlerts, d.showAlerts),
  }
}

/** 이 색 위에 올릴 글자색 (밝은 색 위에는 어두운 글자, 어두운 색 위에는 흰 글자) */
export function contrastOn(hex: string): string {
  const n = parseInt(hex.slice(1), 16)
  const luminance = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255
  return luminance > 0.58 ? '#0b0d10' : '#ffffff'
}

/** #rrggbb + 투명도 → rgba() */
export function withAlpha(hex: string, alpha: number): string {
  const n = parseInt(hex.slice(1), 16)
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${Math.min(1, Math.max(0, alpha))})`
}
