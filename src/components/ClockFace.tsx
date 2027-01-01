// 클락 화면 한 장. 놓인 칸의 크기에 맞춰 통째로 커지고 작아진다.
// 남은 시간은 서버가 준 상태와 서버 시각으로 매번 계산한다 (useClockView).
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { alertSnapshot, detectAlert, type AlertSnapshot, type ClockAlert } from '../data/alerts'
import { useClockView, usePrize, useRegistration, useServerSecond } from '../data/hooks'
import type { ClockData } from '../data/types'
import { FONTS, contrastOn, isRowLayout, sanitizeDesign, withAlpha, type DesignConfig } from '../design/config'
import { formatChips, formatClock, type ClockView, type LevelSegment } from '../engine/clock'
import { formatPrizeShort } from '../engine/prize'
import type { RegView } from '../engine/registration'
import { playAlertSound } from '../lib/alert-sound'
import { assetUrl } from '../lib/supabase'
import './clock-face.css'

export interface ClockFaceProps {
  clock: ClockData
  /** 주지 않으면 클락에 지정된 디자인을 쓴다 (디자인 편집기의 미리보기는 편집 중인 값을 준다) */
  design?: DesignConfig
  /** 멀티뷰의 작은 칸: 아랫줄 정보를 숨긴다 */
  compact?: boolean
  /** 브레이크 동안 크게 보여 줄 것 (브레이크 영상). 있으면 클락은 아래 띠로 줄어든다. */
  media?: ReactNode
  /** 레벨 변경·브레이크 시작/종료를 알린다 (알림 띠 + 이 기기에서 켜 둔 경우 소리). 미리보기·샘플에서는 쓰지 않는다. */
  alerts?: boolean
}

/** 알림 띠가 보이는 시간 */
const ALERT_SHOW_MS = 6000

/** 방금 일어난 변화(다음 레벨·마지막 레벨·브레이크 시작/종료)를 잠깐 돌려준다 */
function useClockAlert(clockId: string, v: ClockView, reg: RegView | null, enabled: boolean): (ClockAlert & { id: number }) | null {
  const seen = useRef<{ clockId: string; snap: AlertSnapshot; at: number } | null>(null)
  const [shown, setShown] = useState<(ClockAlert & { id: number }) | null>(null)
  useEffect(() => {
    const now = performance.now()
    const before = seen.current && seen.current.clockId === clockId ? seen.current : null
    const snap = alertSnapshot(v, reg)
    seen.current = { clockId, snap, at: now }
    if (!enabled) return
    const found = detectAlert(before?.snap ?? null, snap, before ? now - before.at : 0)
    if (!found) return
    setShown({ ...found, id: now })
    playAlertSound(found.kind)
  }, [clockId, v, reg, enabled])
  useEffect(() => {
    if (!shown) return
    const timer = setTimeout(() => setShown(null), ALERT_SHOW_MS)
    return () => clearTimeout(timer)
  }, [shown])
  return enabled ? shown : null
}

const blindsText = (l: LevelSegment) => `${formatChips(l.sb)} / ${formatChips(l.bb)}`

/**
 * 내용이 칸보다 크면 통째로 줄인다. 글자 크기 배율을 키웠거나 설명이 길거나 칸이 납작해도 겹치지 않게 하는 안전장치.
 * 필요한 크기를 실제로 재서 배율(전체 --k, 글자별 --s)을 정한다. 칸 크기·글꼴·내용(key)이 바뀔 때만 다시 잰다.
 */
function useFit(ref: RefObject<HTMLDivElement | null>, key: string) {
  useLayoutEffect(() => {
    const el = ref.current
    const box = el?.parentElement
    if (!el || !box) return
    const fit = () => {
      el.style.setProperty('--k', '1')
      // 가로: 한 줄 글자가 자기 칸보다 길면 그 글자만 줄인다 (긴 게임 이름, 큰 블라인드 숫자)
      el.querySelectorAll<HTMLElement>('.face-title, .face-level, .face-note, .face-cell b, .face-cell span, .face-reg').forEach((text) => {
        text.style.setProperty('--s', '1')
        const need = text.scrollWidth
        const have = text.clientWidth
        if (have > 0 && need > have) text.style.setProperty('--s', Math.max(0.4, (have / need) * 0.98).toFixed(3))
      })
      // 세로: 전체가 칸 높이를 넘으면 통째로 줄인다
      el.dataset.measure = '1'
      let k = 1
      for (let i = 0; i < 3; i++) {
        const need = el.offsetHeight
        const have = box.clientHeight
        if (have <= 0 || need <= have) break
        k = Math.max(0.3, k * (have / need) * 0.995)
        el.style.setProperty('--k', k.toFixed(4))
      }
      delete el.dataset.measure
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(box)
    document.fonts?.addEventListener?.('loadingdone', fit)
    return () => {
      observer.disconnect()
      document.fonts?.removeEventListener?.('loadingdone', fit)
    }
  }, [ref, key])
}

/** 숫자가 바뀌어도 글자가 흔들리지 않도록 한 글자씩 같은 너비의 칸에 넣는다 */
function TimerDigits({ text }: { text: string }) {
  return (
    <>
      {[...text].map((ch, i) => (ch === ':' ? <b key={i}>:</b> : <i key={i}>{ch}</i>))}
    </>
  )
}

function WallClock() {
  const now = useServerSecond()
  const text = useMemo(
    () => new Date(now).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false }),
    [Math.floor(now / 60000)],   // eslint-disable-line react-hooks/exhaustive-deps
  )
  return <span>{text}</span>
}

function startText(ms: number): string {
  const d = new Date(ms)
  const sameDay = new Date().toDateString() === d.toDateString()
  const time = d.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false })
  return sameDay ? `${time} 시작` : `${d.getMonth() + 1}월 ${d.getDate()}일 ${time} 시작`
}

interface Shown {
  state: 'scheduled' | 'running' | 'paused' | 'finished'
  isBreak: boolean
  /** 타이머 위의 큰 글씨 */
  heading: string
  headingNote: string
  /** 타이머 자리에 보여 줄 것: 시간 또는 낱말 */
  timer: { digits: string } | { word: string }
  chip: string | null
  /** 블라인드를 보여 줄 레벨과 그 위의 작은 글씨 */
  blindsCap: string
  blindsLevel: LevelSegment | null
  note: string
  warn: boolean
}

function describe(clock: ClockData, v: ClockView, d: DesignConfig): Shown {
  const base = { isBreak: false, headingNote: '', chip: null, note: '', warn: false }

  if (v.status === 'scheduled') {
    const counting = v.startsInMs !== null && v.startsInMs > 0
    return {
      ...base,
      state: 'scheduled',
      heading: counting && clock.auto_start ? '시작까지' : '시작 전',
      timer: counting ? { digits: formatClock(v.startsInMs!) } : { digits: formatClock(v.durationMs) },
      chip: '예정',
      blindsCap: v.level ? `LEVEL ${v.level.n} BLINDS` : 'BLINDS',
      blindsLevel: v.level,
      note: clock.start_ms !== null ? startText(clock.start_ms) : '',
    }
  }
  if (v.status === 'finished') {
    return {
      ...base,
      state: 'finished',
      heading: 'TOURNAMENT',
      timer: { word: '종료' },
      chip: '종료',
      blindsCap: v.level ? `LAST LEVEL ${v.level.n}` : '',
      blindsLevel: v.level,
      note: '게임이 종료되었습니다',
    }
  }

  const paused = v.status === 'paused'
  const state = paused ? 'paused' : 'running'
  const timer = { digits: formatClock(v.remainingMs) }

  if (v.isBreak) {
    const title = v.segment?.k === 'B' && v.segment.note ? v.segment.note : ''
    return {
      ...base,
      state,
      isBreak: true,
      heading: 'BREAK',
      headingNote: title,
      timer,
      chip: paused ? '일시정지' : null,
      blindsCap: v.resumeLevel ? `NEXT · LEVEL ${v.resumeLevel.n}` : '',
      blindsLevel: v.resumeLevel,
      note: v.resumeLevel ? '' : '브레이크가 끝나면 게임이 종료됩니다',
    }
  }

  const level = v.level
  return {
    ...base,
    state,
    heading: level ? `LEVEL ${level.n}` : '',
    headingNote: v.isLastLevel ? 'LAST LEVEL' : '',
    timer,
    chip: paused ? '일시정지' : v.waiting ? '다음 레벨 대기' : v.ended ? '마지막 레벨 종료' : null,
    blindsCap: 'BLINDS',
    blindsLevel: level,
    note: level?.note ?? '',
    warn: !paused && !v.waiting && !v.ended && d.warnSeconds > 0 && v.remainingMs <= d.warnSeconds * 1000,
  }
}

function backgroundOf(d: DesignConfig): string {
  if (d.bgMode === 'solid') return d.bgColor
  if (d.bgMode === 'radial') return `radial-gradient(ellipse at 50% 38%, ${d.bgColor} 0%, ${d.bgColor2} 78%)`
  return `linear-gradient(160deg, ${d.bgColor} 0%, ${d.bgColor2} 100%)`
}

function ClockFaceImpl({ clock, design, compact = false, media, alerts = false }: ClockFaceProps) {
  const d = useMemo(() => design ?? sanitizeDesign(clock.design), [design, clock.design])
  const v = useClockView(clock)
  const s = describe(clock, v, d)
  const showMedia = Boolean(media) && s.isBreak && s.state !== 'finished'
  const reg = useRegistration(clock, v)
  const prize = usePrize(clock)
  const alert = useClockAlert(clock.id, v, reg, alerts && d.showAlerts)
  const alertColor = !alert ? d.accentColor
    : alert.kind === 'last_level' || alert.kind === 'reg_close' ? d.warnColor : alert.kind === 'level' ? d.accentColor : d.breakColor
  // 레지 마감: 마감 전에는 "어느 시점에 마감되는지"와 남은 시간, 마감 뒤에는 "레지 / 마감"
  const regCell = !reg || !d.showReg || s.state === 'finished' ? null
    : reg.closed ? { cap: '레지', value: '마감', closed: true }
    : { cap: `레지 마감 · ${reg.point}`, value: formatClock(reg.remainingMs), closed: false }

  const timerFont = FONTS[d.timerFont]
  const blindsFont = FONTS[d.blindsFont]
  const titleFont = FONTS[d.titleFont]
  const digits = 'digits' in s.timer ? s.timer.digits : ''
  const colons = digits.split(':').length - 1
  // 타이머 전체 너비(em): 숫자 칸 + 쌍점 칸. 칸 너비를 넘지 않는 가장 큰 크기로 그린다.
  const timerWidth = digits ? (digits.length - colons) * timerFont.digit + colons * 0.34 : 3
  const blinds = s.blindsLevel ? blindsText(s.blindsLevel) : ''
  const blindsWidth = Math.max(4, blinds.length * (blindsFont.digit * 0.92))

  const vars = {
    '--f-text': d.textColor,
    '--f-muted': d.mutedColor,
    '--f-accent': d.accentColor,
    '--f-timer': d.timerColor,
    '--f-blinds': d.blindsColor,
    '--f-warn': d.warnColor,
    '--f-break': d.breakColor,
    '--f-panel': withAlpha(d.panelColor, d.panelOpacity),
    '--f-border': d.borderWidth > 0 ? withAlpha(d.borderColor, 0.85) : 'transparent',
    '--f-border-w': d.borderWidth,
    '--f-radius': d.radius,
    '--f-track': withAlpha(d.textColor, 0.14),
    '--f-glow': withAlpha(s.warn ? d.warnColor : d.accentColor, 0.75),
    '--f-glow-soft': withAlpha(d.accentColor, 0.22),
    '--f-chip-bg': withAlpha(s.state === 'paused' ? d.warnColor : d.accentColor, 0.18),
    '--f-chip-fg': s.state === 'paused' ? d.warnColor : d.accentColor,
    '--f-title-font': titleFont.stack,
    '--f-title-weight': titleFont.weight,
    '--f-timer-font': timerFont.stack,
    '--f-timer-weight': timerFont.weight,
    '--f-blinds-font': blindsFont.stack,
    '--f-blinds-weight': blindsFont.weight,
    '--f-title-scale': d.titleScale,
    '--f-level-scale': d.levelScale,
    '--f-timer-scale': d.timerScale,
    '--f-blinds-scale': d.blindsScale,
    '--f-info-scale': d.infoScale,
    '--f-logo-scale': d.logoScale,
    '--f-alert-bg': alertColor,
    '--f-alert-fg': contrastOn(alertColor),
    '--dw': `${timerFont.digit}em`,
    '--tw': timerWidth,
    '--bw': blindsWidth,
  } as CSSProperties

  const bgImage = assetUrl('images', d.bgImage)
  const logo = d.showLogo ? assetUrl('images', clock.logo_path) ?? assetUrl('images', clock.store.logo_path) : null
  const next = v.nextLevel
  // 아랫줄: 다음 레벨 · 다음 브레이크까지 · 레지 마감까지 · 인원 · 평균 스택(또는 시작 칩) · 프라이즈 · 입상 금액
  const foot: { cap: string; value: string; id?: string; off?: boolean; wide?: boolean }[] = []
  if (s.state !== 'finished') {
    if (d.showNext && !s.isBreak) {
      foot.push({ cap: 'NEXT LEVEL', value: next ? `${blindsText(next)}${next.ante > 0 ? ` (${formatChips(next.ante)})` : ''}` : '—' })
    }
    if (d.showNextBreak && !s.isBreak) foot.push({ cap: 'NEXT BREAK', value: v.nextBreak ? formatClock(v.nextBreak.inMs) : '—' })
    // 작은 칸(멀티뷰)은 아랫줄이 없어 블라인드 아래 한 줄로 따로 보여 준다
    if (regCell && !compact) foot.push({ cap: regCell.cap, value: regCell.value, id: 'reg', off: regCell.closed })
    if (d.showInfo && prize.entries !== null) {
      // 탈락을 입력하기 시작하면 남은 인원을 함께 보여 준다
      foot.push(prize.tracking
        ? { cap: 'PLAYERS', value: `${formatChips(prize.left ?? 0)} / ${formatChips(prize.entries)}`, id: 'players' }
        : { cap: 'ENTRIES', value: formatChips(prize.entries), id: 'players' })
    }
    if (d.showInfo && prize.avgStack !== null && (prize.tracking || clock.addons > 0) && s.state !== 'scheduled') {
      foot.push({ cap: 'AVG STACK', value: formatChips(prize.avgStack), id: 'avg' })
    } else if (d.showInfo && clock.starting_chips !== null) {
      foot.push({ cap: 'STARTING CHIPS', value: formatChips(clock.starting_chips), id: 'chips' })
    }
  }
  if (d.showPrize && prize.pool !== null) {
    foot.push({ cap: prize.overlay > 0 || prize.collected === null ? 'GTD' : 'PRIZE POOL', value: formatPrizeShort(prize.pool, prize.unit), id: 'pool' })
    // 입상 금액은 앞의 세 자리까지 (전체 표는 손님 화면의 게임 정보에 있다)
    if (prize.places.length > 0) {
      const top = prize.places.slice(0, 3).map((p) => `${p.place}. ${formatPrizeShort(p.amount)}`).join(' · ')
      foot.push({ cap: prize.places.length > 3 ? `PAYOUTS · ${prize.places.length} PLACES` : 'PAYOUTS', value: top, id: 'payouts', wide: true })
    }
  }

  const timerNode =
    'digits' in s.timer
      ? <TimerDigits text={s.timer.digits} />
      : <span className="face-timer-word">{s.timer.word}</span>

  const levelNode = (
    <div className="face-level">
      {s.heading}
      {s.headingNote && <em>{s.headingNote}</em>}
    </div>
  )

  // 칸에 맞는지 다시 재야 하는 경우: 배치·글자 크기·보이는 항목·글자 수가 바뀔 때
  const inRef = useRef<HTMLDivElement>(null)
  useFit(inRef, [
    d.layout, d.titleScale, d.levelScale, d.timerScale, d.blindsScale, d.infoScale, d.logoScale, d.borderWidth, d.titleFont, d.timerFont, d.blindsFont,
    d.showProgress, d.showAnte, compact, showMedia, s.state, s.isBreak, s.heading, s.headingNote, 'digits' in s.timer ? s.timer.digits.length : s.timer.word,
    s.blindsCap, blinds, s.blindsLevel?.ante ?? 0, s.note, foot.map((x) => x.cap + x.value.length).join(), clock.name, clock.label, logo,
    regCell ? regCell.cap + regCell.value.length : '',
  ].join('|'))

  return (
    <div
      className="face"
      style={vars}
      data-layout={d.layout}
      data-state={s.state}
      data-break={s.isBreak ? '1' : '0'}
      data-warn={s.warn ? '1' : '0'}
      data-anim={d.animation}
      data-compact={compact ? '1' : '0'}
      data-testid="clock-face"
    >
      <div className="face-bg" style={{ background: backgroundOf(d) }} />
      {bgImage && <div className="face-bg-img" style={{ backgroundImage: `url("${bgImage}")` }} />}
      {bgImage && <div className="face-bg-dim" style={{ background: `rgba(0, 0, 0, ${d.bgDim})` }} />}

      <div className="face-in" ref={inRef}>
        <div className="face-head">
          <div className="face-brand">
            {logo && <img src={logo} alt="" />}
            {d.showStore && <span>{clock.store.name}</span>}
          </div>
          <div className="face-title" data-testid="face-title">
            {clock.name}
            {clock.label && <small>{clock.label}</small>}
          </div>
          <div className="face-side">
            {s.chip && <span className="face-chip" data-testid="face-chip">{s.chip}</span>}
            {d.showWallClock && <WallClock />}
          </div>
        </div>

        {showMedia ? (
          <>
            <div className="face-media">{media}</div>
            <div className="face-strip">
              {levelNode}
              <div className="face-timer" data-testid="face-timer">{timerNode}</div>
              {s.blindsLevel && (
                <div className="face-cell">
                  <span>{s.blindsCap}</span>
                  <b>{blinds}{s.blindsLevel.ante > 0 ? ` (${formatChips(s.blindsLevel.ante)})` : ''}</b>
                </div>
              )}
              {regCell && (
                <div className="face-cell" data-testid="face-reg" data-closed={regCell.closed ? '1' : '0'}>
                  <span>{regCell.cap}</span>
                  <b>{regCell.value}</b>
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="face-main">
            <div className="face-block">
              {levelNode}
              <div className="face-timer" data-testid="face-timer">{timerNode}</div>
              {d.showProgress && s.state !== 'scheduled' && s.state !== 'finished' && (
                <div className="face-progress"><i style={{ width: `${(v.progress * 100).toFixed(2)}%` }} /></div>
              )}
              {isRowLayout(d.layout) && s.note && <div className="face-note">{s.note}</div>}
            </div>
            {(s.blindsLevel || s.note) && (
              <div className="face-block face-swap" key={`${v.index}-${s.isBreak ? 'b' : 'l'}-${s.state === 'finished' ? 'f' : ''}`}>
                {s.blindsCap && <div className="face-cap">{s.blindsCap}</div>}
                {s.blindsLevel && (
                  <div className="face-blinds" data-testid="face-blinds">
                    {formatChips(s.blindsLevel.sb)}<s>/</s>{formatChips(s.blindsLevel.bb)}
                  </div>
                )}
                {s.blindsLevel && d.showAnte && s.blindsLevel.ante > 0 && (
                  <div className="face-ante"><span>ANTE</span>{formatChips(s.blindsLevel.ante)}</div>
                )}
                {!isRowLayout(d.layout) && s.note && <div className="face-note">{s.note}</div>}
              </div>
            )}
            {/* 작은 칸(멀티뷰)에는 아랫줄이 없어서 레지 마감을 한 줄로 보여 준다 */}
            {compact && regCell && (
              <div className="face-reg" data-testid="face-reg" data-closed={regCell.closed ? '1' : '0'}>
                {regCell.closed ? '레지 마감' : <>레지 마감까지 <b>{regCell.value}</b></>}
              </div>
            )}
          </div>
        )}

        {alert && (
          <div className="face-alert" key={alert.id} role="status" data-kind={alert.kind} data-testid="face-alert">
            <b>{alert.title}</b>
            {alert.sub && <span>{alert.sub}</span>}
          </div>
        )}

        {!showMedia && foot.length > 0 && (
          <div className="face-foot">
            {foot.map((item) => (
              <div className="face-cell" key={item.id ?? item.cap} data-testid={item.id ? `face-${item.id}` : undefined} data-wide={item.wide ? '1' : undefined} data-closed={item.id === 'reg' ? (item.off ? '1' : '0') : undefined}>
                <span>{item.cap}</span>
                <b>{item.value}</b>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

export const ClockFace = memo(ClockFaceImpl)
