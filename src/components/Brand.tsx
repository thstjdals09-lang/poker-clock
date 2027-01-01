// OVERLAY HUNTER 로고와, 로고에서 가져온 꾸밈(별, 체크무늬 띠).
// 윤곽은 받은 로고 그림에서 그대로 따 온 것이고 색은 글자색(currentColor)을 따른다.
// 그림 로고는 모드마다 다른 것을 쓴다: 다크는 크림색 테두리(검정 바탕용), 라이트는 검정 테두리(흰 바탕용).
import catLightUrl from '../assets/brand/cat-light.webp'
import catUrl from '../assets/brand/cat.webp'
import emblemLightUrl from '../assets/brand/emblem-light.webp'
import emblemUrl from '../assets/brand/emblem.webp'
import { CAT, WORD } from '../brand/paths'
import { setTheme, useTheme } from '../lib/theme'

const cx = (...parts: (string | false | null | undefined)[]): string => parts.filter(Boolean).join(' ')

export const BRAND_NAME = 'OVERLAY HUNTER'

/** 고양이 마크 (한 가지 색) */
export function CatMark({ className }: { className?: string }) {
  return (
    <svg viewBox={CAT.viewBox} className={className} fill="currentColor" aria-hidden="true" focusable="false">
      <path fillRule="evenodd" d={CAT.d} />
    </svg>
  )
}

type WordPart = keyof typeof WORD.parts

/** 가로 글자 줄. part 로 일부만 잘라 쓴다: full "* OVERLAY * HUNTER *", compact 는 바깥 별을 뺀 것 */
export function Wordmark({ part = 'full', className }: { part?: WordPart; className?: string }) {
  const [x, width] = WORD.parts[part]
  return (
    <svg viewBox={`${x} 0 ${width} ${WORD.height}`} className={className} fill="currentColor" aria-hidden="true" focusable="false">
      <path fillRule="evenodd" d={WORD.d} />
    </svg>
  )
}

/** 제목 앞에 붙이는 별 (로고 글자 줄의 별과 같은 모양) */
export function Star({ className }: { className?: string }) {
  return <Wordmark part="star" className={cx('inline-block flex-none', className ?? 'h-[0.7em] text-gold-400')} />
}

/**
 * 앱 로고.
 * - row: 고양이 + 한 줄 글자 (가로형 로고). 넓은 자리에 쓴다
 * - stack: 고양이 + 두 줄 글자. 옆줄 메뉴처럼 좁은 자리에 쓴다
 */
export function BrandLogo({ variant = 'row', className }: { variant?: 'row' | 'stack'; className?: string }) {
  return (
    <span role="img" aria-label={BRAND_NAME} className={cx('inline-flex min-w-0 items-center text-gold-400', variant === 'row' ? 'gap-2.5' : 'gap-2', className)}>
      <CatMark className={cx('flex-none', variant === 'row' ? 'h-9 sm:h-10' : 'h-9')} />
      {variant === 'row' ? (
        <>
          {/* 좁은 화면에서는 바깥 별을 빼고 조금 작게 */}
          <Wordmark part="compact" className="h-[11px] min-w-0 sm:hidden" />
          <Wordmark part="full" className="hidden h-[15px] min-w-0 sm:block" />
        </>
      ) : (
        <span className="flex min-w-0 flex-col gap-[5px]">
          <Wordmark part="overlay" className="h-[11px] self-start" />
          <Wordmark part="hunter" className="h-[11px] self-start" />
        </span>
      )}
    </span>
  )
}

/** 둥근 큰 로고 (첫 화면과 로그인 화면) */
export function Emblem({ className }: { className?: string }) {
  const light = useTheme() === 'light'
  return <img src={light ? emblemLightUrl : emblemUrl} alt={BRAND_NAME} width={852} height={537} decoding="async" className={cx('h-auto select-none', className)} draggable={false} />
}

/** 색 있는 고양이 (빈 화면 안내, 바닥글) */
export function CatSticker({ className }: { className?: string }) {
  const light = useTheme() === 'light'
  return <img src={light ? catLightUrl : catUrl} alt="" width={800} height={594} decoding="async" loading="lazy" className={cx('h-auto select-none', className)} draggable={false} />
}

/** 고양이 몸통의 체크무늬로 만든 띠 */
export function CheckerStrip({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cx('checker-strip', className)} />
}

/** 옆으로 흘러가는 로고 띠 (꾸밈). 움직임을 줄이도록 설정한 기기에서는 멈춰 있다 */
export function Ticker({ className }: { className?: string }) {
  // 같은 줄을 두 번 이어 붙여 끊김 없이 돈다
  const row = (
    <span className="flex flex-none items-center gap-10 pr-10">
      {Array.from({ length: 6 }, (_, i) => <Wordmark key={i} part="compact" className="h-[10px] flex-none" />)}
    </span>
  )
  return (
    <div aria-hidden="true" className={cx('overflow-hidden border-y-2 border-[color:var(--line)] bg-gold-400 py-2 text-night', className)}>
      <div className="oh-ticker">{row}{row}</div>
    </div>
  )
}

/** 구역 제목: 주황 딱지를 살짝 기울여 붙인 모양. 옆에 개수를 적을 수 있다 */
export function SectionTitle({ id, children, count, className }: { id?: string; children: string; count?: number; className?: string }) {
  return (
    <h2 id={id} className={cx('flex items-center gap-2.5 text-base font-black tracking-tight sm:text-lg', className)}>
      <span className="oh-tag oh-wobble-3">{children}</span>
      {count !== undefined && <span className="font-num text-base font-semibold text-ink-300">{count}</span>}
    </h2>
  )
}

/** 다크·라이트 모드 바꾸기. 고른 모드는 이 브라우저에 기억된다 */
export function ThemeToggle({ className }: { className?: string }) {
  const theme = useTheme()
  const next = theme === 'dark' ? 'light' : 'dark'
  const label = next === 'light' ? '라이트 모드로 바꾸기' : '다크 모드로 바꾸기'
  return (
    <button
      type="button"
      onClick={() => setTheme(next)}
      aria-label={label}
      title={label}
      data-testid="theme-toggle"
      data-theme-now={theme}
      className={cx(
        'oh-press inline-flex size-9 flex-none items-center justify-center rounded-full bg-ink-850 text-ink-100 [--press:var(--drop)]',
        className,
      )}
    >
      <svg viewBox="0 0 24 24" className="size-[18px]" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {theme === 'dark' ? (
          // 지금 어두움 → 해
          <>
            <circle cx="12" cy="12" r="4" />
            <path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6" />
          </>
        ) : (
          // 지금 밝음 → 달
          <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" />
        )}
      </svg>
    </button>
  )
}
