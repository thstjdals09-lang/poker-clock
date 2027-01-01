// 공통 화면 부품. 운영 화면과 손님 화면이 함께 쓴다.
import {
  createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState,
  type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes,
} from 'react'
import { messageOf } from '../lib/api'
import { CatSticker, Star } from './Brand'

export const cx = (...parts: (string | false | null | undefined)[]): string => parts.filter(Boolean).join(' ')

// ── 버튼 ────────────────────────────────────────────────────────────────
type Variant = 'primary' | 'secondary' | 'ghost' | 'danger'
type Size = 'sm' | 'md' | 'lg'

const VARIANT: Record<Variant, string> = {
  // 주황 스티커: 아래로 떨어지는 단단한 그림자, 누르면 내려앉는다
  primary: 'bg-gold-400 text-night font-bold border-2 border-night [--sticker:var(--gold-600)] sticker hover:brightness-110 ' +
    'active:translate-y-[2px] active:shadow-[0_1px_0_0_var(--gold-600)] disabled:translate-y-0',
  secondary: 'bg-ink-800 text-ink-100 font-medium border-2 border-ink-600 hover:border-ink-400 hover:bg-ink-700 active:bg-ink-800',
  ghost: 'text-ink-200 font-medium hover:bg-ink-700 hover:text-white active:bg-ink-800',
  danger: 'bg-red-500/15 text-red-300 hover:bg-red-500/25 border-2 border-red-500/40 font-semibold',
}
const SIZE: Record<Size, string> = {
  sm: 'h-8 px-3 text-sm rounded-lg gap-1.5',
  md: 'h-10 px-4 text-sm rounded-xl gap-2',
  lg: 'h-12 px-5 text-base rounded-xl gap-2',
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
        'inline-flex items-center justify-center whitespace-nowrap select-none transition-[color,background-color,border-color,transform,box-shadow] duration-100',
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
  'w-full rounded-xl bg-ink-900 border-2 border-ink-600 px-3 text-sm text-ink-100 placeholder:text-ink-400 ' +
  'focus:border-gold-400 focus:outline-none disabled:opacity-50'

export function Input({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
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
          checked ? 'bg-gold-400 border-night' : 'bg-ink-700 border-ink-500',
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
export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <section className={cx('rounded-2xl border-2 border-ink-700 bg-ink-850', className)}>{children}</section>
}

export function PageHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="flex items-center gap-2 text-xl font-extrabold tracking-tight text-white sm:text-2xl"><Star />{title}</h1>
        {description && <p className="mt-1 text-sm text-ink-300">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  )
}

export function EmptyState({ title, description, action }: { title: string; description?: ReactNode; action?: ReactNode }) {
  return (
    <div className="rounded-2xl border-2 border-dashed border-ink-600 px-6 py-10 text-center">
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
export function Modal({ title, onClose, children, footer, wide }: {
  title: string
  onClose(): void
  children: ReactNode
  footer?: ReactNode
  wide?: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  const titleId = useId()

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    const first = ref.current?.querySelector<HTMLElement>('[autofocus], input, select, textarea, button')
    ;(first ?? ref.current)?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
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
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 sm:items-center sm:p-4"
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
          'flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-3xl border-2 border-ink-500 bg-ink-850 shadow-2xl sm:rounded-3xl',
          wide ? 'sm:max-w-3xl' : 'sm:max-w-lg',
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
interface ToastItem {
  id: number
  tone: 'ok' | 'error' | 'info'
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
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const [ask, setAsk] = useState<(ConfirmOptions & { resolve(value: boolean): void }) | null>(null)
  const [typed, setTyped] = useState('')
  const seq = useRef(0)

  const push = useCallback((tone: ToastItem['tone'], text: string) => {
    const id = ++seq.current
    setToasts((list) => [...list.slice(-3), { id, tone, text }])
    setTimeout(() => setToasts((list) => list.filter((t) => t.id !== id)), tone === 'error' ? 6000 : 3200)
  }, [])

  const value = useMemo<Feedback>(() => ({
    ok: (text) => push('ok', text),
    info: (text) => push('info', text),
    error: (err) => {
      console.error(err)
      push('error', messageOf(err))
    },
    confirm: (options) => new Promise<boolean>((resolve) => {
      setTyped('')
      setAsk({ ...options, resolve })
    }),
  }), [push])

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
      {/* 성공 알림("저장했습니다" 등)은 화면에 띄우지 않는다. 결과는 화면이 바뀌는 것으로 보이고, 화면 낭독기에는 이 줄로 전한다 */}
      <div className="sr-only" aria-live="polite">
        {toasts.filter((t) => t.tone === 'ok').map((t) => <div key={t.id} role="status">{t.text}</div>)}
      </div>
      {/* 화면에 보이는 것: 오류와, 사용자가 알아야 하는 안내(창이 막힘 등) */}
      <div className="pointer-events-none fixed inset-x-0 bottom-4 z-[60] flex flex-col items-center gap-2 px-4" aria-live="polite">
        {toasts.filter((t) => t.tone !== 'ok').map((t) => (
          <div
            key={t.id}
            role={t.tone === 'error' ? 'alert' : 'status'}
            style={{ animation: 'toast-in 0.18s ease-out' }}
            className={cx(
              'pointer-events-auto max-w-md rounded-xl border-2 px-4 py-2.5 text-sm font-medium shadow-xl',
              t.tone === 'info' && 'border-ink-500 bg-ink-800 text-ink-100',
              t.tone === 'error' && 'border-red-500/50 bg-red-950 text-red-100',
            )}
          >
            {t.text}
          </div>
        ))}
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
