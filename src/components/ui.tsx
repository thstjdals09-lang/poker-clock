// 공통 화면 부품. 운영 화면과 손님 화면이 함께 쓴다.
import {
  createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState,
  type ButtonHTMLAttributes, type HTMLAttributes, type InputHTMLAttributes, type ReactNode, type Ref, type SelectHTMLAttributes, type TextareaHTMLAttributes,
} from 'react'
import { messageOf } from '../lib/api'
import { CatSticker, Star } from './Brand'

export const cx = (...parts: (string | false | null | undefined)[]): string => parts.filter(Boolean).join(' ')

// ── 버튼 ────────────────────────────────────────────────────────────────
type Variant = 'primary' | 'secondary' | 'ghost' | 'danger'
type Size = 'sm' | 'md' | 'lg'

const VARIANT: Record<Variant, string> = {
  // 모양은 index.css 의 oh-press(윤곽선 + 단단한 그림자, 누르면 들어감)와 oh-wobble(손그림 모서리).
  // 가장 중요한 버튼은 주황, 그 밖의 버튼은 종이색에 색 그림자, 위험한 버튼은 빨간 윤곽선
  primary: 'oh-press oh-wobble bg-gold-400 text-night font-extrabold hover:brightness-105',
  secondary: 'oh-press oh-wobble-2 bg-ink-850 text-ink-100 font-bold [--press:var(--drop)] hover:bg-ink-800',
  ghost: 'rounded-lg text-ink-200 font-semibold underline-offset-4 decoration-2 decoration-gold-400 transition-colors hover:text-white hover:underline',
  danger: 'oh-press oh-wobble-2 bg-ink-850 text-red-300 font-bold border-red-400 [--press:var(--red-400)] hover:bg-red-500/10',
}
const SIZE: Record<Size, string> = {
  sm: 'h-8 px-3.5 text-[13px] gap-1.5',
  md: 'h-10 px-5 text-sm gap-2',
  lg: 'h-12 px-6 text-base gap-2',
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant
  size?: Size
  /** 처리 중: 누를 수 없고 표시가 돈다 */
  busy?: boolean
}

export function Button({ variant = 'secondary', size = 'md', busy = false, className, children, disabled, type = 'button', ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={cx(
        'inline-flex items-center justify-center whitespace-nowrap select-none',
        'disabled:opacity-45 disabled:cursor-not-allowed',
        VARIANT[variant], SIZE[size], className,
      )}
      {...rest}
    >
      {busy && <Spinner className="size-4" />}
      {children}
    </button>
  )
}

export function Spinner({ className }: { className?: string }) {
  return (
    <svg className={cx('animate-spin', className ?? 'size-5')} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  )
}

// ── 입력 ────────────────────────────────────────────────────────────────
const CONTROL =
  'w-full rounded-xl bg-ink-900 border-2 border-[color:var(--line-soft)] px-3 text-sm text-ink-100 placeholder:text-ink-400 transition-shadow ' +
  'focus:border-[color:var(--line)] focus:shadow-[3px_3px_0_0_var(--gold-400)] focus:outline-none focus-visible:outline-none disabled:opacity-50'

export function Input({ className, ...rest }: InputHTMLAttributes<HTMLInputElement> & { ref?: Ref<HTMLInputElement> }) {
  return <input className={cx(CONTROL, 'h-10', className)} {...rest} />
}

export function Textarea({ className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cx(CONTROL, 'py-2 min-h-20 resize-y', className)} {...rest} />
}

export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={cx(CONTROL, 'h-10 pr-8', className)} {...rest}>
      {children}
    </select>
  )
}

export function Field({ label, hint, error, children, className }: {
  label: string
  hint?: ReactNode
  error?: string | null
  children: ReactNode
  className?: string
}) {
  return (
    <label className={cx('block', className)}>
      <span className="mb-1.5 block text-sm font-medium text-ink-200">{label}</span>
      {children}
      {error ? <span className="mt-1 block text-xs text-red-300">{error}</span>
        : hint ? <span className="mt-1 block text-xs text-ink-400">{hint}</span> : null}
    </label>
  )
}

export function Toggle({ checked, onChange, label, hint, disabled }: {
  checked: boolean
  onChange(next: boolean): void
  label: string
  hint?: string
  disabled?: boolean
}) {
  return (
    <label className={cx('flex items-start gap-3 select-none', disabled ? 'opacity-50' : 'cursor-pointer')}>
      <input
        type="checkbox"
        className="peer sr-only"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span
        aria-hidden="true"
        className={cx(
          'mt-0.5 h-6 w-11 flex-none rounded-full border-2 transition-colors relative peer-focus-visible:ring-2 peer-focus-visible:ring-gold-400',
          checked ? 'bg-gold-400 border-[color:var(--line)]' : 'bg-ink-800 border-[color:var(--line-soft)]',
        )}
      >
        <span className={cx('absolute top-[1px] size-[18px] rounded-full transition-all', checked ? 'left-[21px] bg-night' : 'left-[1px] bg-ink-300')} />
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-medium text-ink-100">{label}</span>
        {hint && <span className="block text-xs text-ink-400">{hint}</span>}
      </span>
    </label>
  )
}

// ── 묶음·안내 ───────────────────────────────────────────────────────────
export function Card({ className, children, ...rest }: { className?: string; children: ReactNode } & Omit<HTMLAttributes<HTMLElement>, 'className' | 'children'>) {
  return <section className={cx('oh-card', className)} {...rest}>{children}</section>
}

export function PageHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="flex items-center gap-2.5 text-2xl font-black tracking-tight text-white sm:text-[28px]"><Star className="h-[0.62em] text-gold-400" />{title}</h1>
        {description && <p className="mt-1 text-sm text-ink-300">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  )
}

export function EmptyState({ title, description, action }: { title: string; description?: ReactNode; action?: ReactNode }) {
  return (
    <div className="oh-wobble-3 border-2 border-dashed border-[color:var(--line-soft)] px-6 py-10 text-center">
      <CatSticker className="mx-auto mb-3 w-24 opacity-90" />
      <p className="text-base font-bold text-ink-100">{title}</p>
      {description && <p className="mx-auto mt-1.5 max-w-md text-sm text-ink-300">{description}</p>}
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  )
}

export function ErrorNote({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border-2 border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-200">
      <span>{message}</span>
      {onRetry && <Button size="sm" onClick={onRetry}>다시 시도</Button>}
    </div>
  )
}

export function Loading({ label = '불러오는 중' }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-3 py-16 text-sm text-ink-300" role="status">
      <Spinner />
      {label}
    </div>
  )
}

export function Badge({ tone = 'gray', children }: { tone?: 'gray' | 'green' | 'blue' | 'amber' | 'red' | 'violet' | 'gold'; children: ReactNode }) {
  const tones = {
    gray: 'bg-ink-700 text-ink-200 border-ink-500/60',
    green: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/40',
    blue: 'bg-sky-400/15 text-sky-300 border-sky-400/40',
    amber: 'bg-amber-500/15 text-amber-300 border-amber-400/40',
    red: 'bg-red-500/15 text-red-300 border-red-400/40',
    violet: 'bg-grape-500/25 text-grape-200 border-grape-400/50',
    gold: 'bg-gold-400/15 text-gold-300 border-gold-400/40',
  }
  return <span className={cx('inline-flex items-center rounded-full border px-2.5 py-px text-xs font-bold whitespace-nowrap', tones[tone])}>{children}</span>
}

// ── 창 ──────────────────────────────────────────────────────────────────
export function Modal({ title, onClose, children, footer, wide, center, tone }: {
  title: string
  onClose(): void
  children: ReactNode
  footer?: ReactNode
  wide?: boolean
  /** 좁은 화면에서도 아래에 붙이지 않고 화면 가운데에 띄운다 (짧은 알림 창) */
  center?: boolean
  /** 오류 창은 그림자를 빨갛게 */
  tone?: 'error'
}) {
  const ref = useRef<HTMLDivElement>(null)
  const titleId = useId()

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    const first = ref.current?.querySelector<HTMLElement>('[data-autofocus]')
      ?? ref.current?.querySelector<HTMLElement>('[autofocus], input, select, textarea, button')
    ;(first ?? ref.current)?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      // 창이 겹쳐 있으면 맨 위 창만 닫는다
      const open = document.querySelectorAll('[role="dialog"][aria-modal="true"]')
      if (open[open.length - 1] === ref.current) onClose()
    }
    document.addEventListener('keydown', onKey)
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = overflow
      previous?.focus?.()
    }
    // 창이 열릴 때 한 번만
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <div
      className={cx('fixed inset-0 z-50 flex justify-center bg-black/70', center ? 'items-center p-4' : 'items-end p-0 sm:items-center sm:p-4')}
      style={{ animation: 'fade-in 0.12s ease-out' }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={cx(
          'flex max-h-[92dvh] w-full flex-col overflow-hidden border-2 border-[color:var(--line)] bg-ink-850',
          center ? 'rounded-3xl' : 'rounded-t-3xl sm:rounded-3xl',
          tone === 'error'
            ? (center ? 'shadow-[5px_5px_0_0_var(--red-400)]' : 'sm:shadow-[6px_6px_0_0_var(--red-400)]')
            : (center ? 'shadow-[5px_5px_0_0_var(--drop)]' : 'sm:shadow-[6px_6px_0_0_var(--drop)]'),
          wide ? 'sm:max-w-3xl' : center ? 'max-w-md' : 'sm:max-w-lg',
        )}
      >
        <div className="flex items-center justify-between gap-3 border-b-2 border-ink-700 px-5 py-4">
          <h2 id={titleId} className="flex min-w-0 items-center gap-2 text-base font-extrabold text-white"><Star /><span className="min-w-0">{title}</span></h2>
          <button type="button" onClick={onClose} aria-label="닫기" className="rounded-md p-1.5 text-ink-300 hover:bg-ink-700 hover:text-white">
            <svg viewBox="0 0 20 20" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M5 5l10 10M15 5L5 15" /></svg>
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-2 border-t-2 border-ink-700 px-5 py-3.5">{footer}</div>}
      </div>
    </div>
  )
}

// ── 알림·확인 ───────────────────────────────────────────────────────────
/** 화면 낭독기에만 전하는 성공 알림 */
interface SaidItem {
  id: number
  text: string
}

/** 확인 버튼이 있는 창으로 띄우는 알림 (오류, 꼭 알아야 하는 안내) */
interface NoticeItem {
  id: number
  tone: 'error' | 'info'
  text: string
}

interface ConfirmOptions {
  title: string
  body?: ReactNode
  confirmLabel?: string
  danger?: boolean
  /** 이 글자를 그대로 입력해야 확인 버튼이 켜진다 (되돌릴 수 없는 삭제) */
  typeToConfirm?: string
}

interface Feedback {
  ok(text: string): void
  info(text: string): void
  /** 오류를 사용자용 안내로 바꿔 보여 준다 */
  error(err: unknown): void
  confirm(options: ConfirmOptions): Promise<boolean>
}

const FeedbackContext = createContext<Feedback | null>(null)

export function useFeedback(): Feedback {
  const value = useContext(FeedbackContext)
  if (!value) throw new Error('FeedbackProvider is missing')
  return value
}

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [said, setSaid] = useState<SaidItem[]>([])
  const [notices, setNotices] = useState<NoticeItem[]>([])
  const [ask, setAsk] = useState<(ConfirmOptions & { resolve(value: boolean): void }) | null>(null)
  const [typed, setTyped] = useState('')
  const seq = useRef(0)

  const say = useCallback((text: string) => {
    const id = ++seq.current
    setSaid((list) => [...list.slice(-3), { id, text }])
    setTimeout(() => setSaid((list) => list.filter((t) => t.id !== id)), 3200)
  }, [])

  // 오류와 안내는 창으로 하나씩 띄운다. 같은 글이 이미 기다리고 있으면 또 쌓지 않는다
  const notify = useCallback((tone: NoticeItem['tone'], text: string) => {
    const id = ++seq.current
    setNotices((list) => (list.some((n) => n.text === text) ? list : [...list, { id, tone, text }]))
  }, [])

  const value = useMemo<Feedback>(() => ({
    ok: (text) => say(text),
    info: (text) => notify('info', text),
    error: (err) => {
      console.error(err)
      notify('error', messageOf(err))
    },
    confirm: (options) => new Promise<boolean>((resolve) => {
      setTyped('')
      setAsk({ ...options, resolve })
    }),
  }), [say, notify])

  const notice = notices[0]
  const dismiss = () => setNotices((list) => list.slice(1))

  const answer = (result: boolean) => {
    ask?.resolve(result)
    setAsk(null)
  }

  return (
    <FeedbackContext.Provider value={value}>
      {children}
      {ask && (
        <Modal
          title={ask.title}
          onClose={() => answer(false)}
          footer={
            <>
              <Button onClick={() => answer(false)}>취소</Button>
              <Button
                variant={ask.danger ? 'danger' : 'primary'}
                disabled={ask.typeToConfirm !== undefined && typed.trim() !== ask.typeToConfirm}
                onClick={() => answer(true)}
              >
                {ask.confirmLabel ?? '확인'}
              </Button>
            </>
          }
        >
          {ask.body && <div className="text-sm leading-relaxed text-ink-200">{ask.body}</div>}
          {ask.typeToConfirm !== undefined && (
            <Field label={`확인을 위해 "${ask.typeToConfirm}" 를 입력해 주세요`} className="mt-4">
              <Input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
            </Field>
          )}
        </Modal>
      )}
      {/* 오류와 안내는 화면 아래 상자가 아니라, 확인을 눌러 닫는 창으로 띄운다 */}
      {notice && (
        <Modal
          key={notice.id}
          center
          tone={notice.tone === 'error' ? 'error' : undefined}
          title={notice.tone === 'error' ? '확인해 주세요' : '알려 드립니다'}
          onClose={dismiss}
          footer={<Button variant="primary" data-autofocus data-testid="notice-ok" onClick={dismiss}>확인</Button>}
        >
          <div className="flex items-start gap-3.5" data-testid="notice" data-tone={notice.tone}>
            <span
              aria-hidden="true"
              className={cx(
                'oh-wobble-3 grid size-10 shrink-0 place-items-center border-2 border-[color:var(--line)] text-xl font-black',
                notice.tone === 'error' ? 'bg-red-400 text-night' : 'bg-gold-400 text-night',
              )}
            >
              {notice.tone === 'error' ? '!' : 'i'}
            </span>
            <p
              role={notice.tone === 'error' ? 'alert' : 'status'}
              className="min-w-0 flex-1 pt-1.5 text-[15px] leading-relaxed font-medium whitespace-pre-line text-ink-100 select-text [overflow-wrap:anywhere]"
            >
              {notice.text}
            </p>
          </div>
        </Modal>
      )}
      {/* 성공 알림("저장했습니다" 등)은 화면에 띄우지 않는다. 결과는 화면이 바뀌는 것으로 보이고, 화면 낭독기에는 이 줄로 전한다 */}
      <div className="sr-only" aria-live="polite">
        {said.map((t) => <div key={t.id} role="status">{t.text}</div>)}
      </div>
    </FeedbackContext.Provider>
  )
}

/** 비동기 작업의 진행 표시와 오류 알림을 한 번에: const [run, busy] = useAction() */
export function useAction(): [(work: () => Promise<void>) => Promise<void>, boolean] {
  const feedback = useFeedback()
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const run = useCallback(async (work: () => Promise<void>) => {
    if (running.current) return   // 두 번 눌러도 한 번만
    running.current = true
    setBusy(true)
    try {
      await work()
    } catch (err) {
      feedback.error(err)
    } finally {
      running.current = false
      setBusy(false)
    }
  }, [feedback])
  return [run, busy]
}
