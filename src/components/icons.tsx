// 직접 그린 작은 아이콘. 이모지는 기기마다 모양이 달라 쓰지 않는다. 글자 옆에 놓으면 글자 색·크기를 따른다.
import type { ReactNode } from 'react'

function Icon({ children, className, filled = false }: { children: ReactNode; className?: string; filled?: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className ?? 'inline-block size-[1.15em] flex-none align-[-0.18em]'}
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={filled ? 0 : 2.1}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  )
}

type P = { className?: string }

export const BellIcon = ({ className }: P) => (
  <Icon className={className}><path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.6 2H4.4z" /><path d="M10 21h4" /><path d="M12 3v2" /></Icon>
)
export const BellOffIcon = ({ className }: P) => (
  <Icon className={className}><path d="M6 16.5V11a6 6 0 0 1 9.6-4.8M18 12v4.5l1.6 2H8" /><path d="M10 21h4" /><path d="M4 4l16 16" /></Icon>
)
export const PlayIcon = ({ className }: P) => (
  <Icon className={className} filled><path d="M7.5 4.6v14.8a1 1 0 0 0 1.5.86l12-7.4a1 1 0 0 0 0-1.72l-12-7.4a1 1 0 0 0-1.5.86z" /></Icon>
)
export const SoundIcon = ({ className }: P) => (
  <Icon className={className}><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" /><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" /></Icon>
)
export const SoundOffIcon = ({ className }: P) => (
  <Icon className={className}><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" /><path d="M16 9.5l5 5M21 9.5l-5 5" /></Icon>
)
export const CloseIcon = ({ className }: P) => (
  <Icon className={className}><path d="M6 6l12 12M18 6L6 18" /></Icon>
)
export const CalendarIcon = ({ className }: P) => (
  <Icon className={className}><path d="M4.5 6.5h15v13h-15z" /><path d="M4.5 10.5h15M8.5 4v4M15.5 4v4" /></Icon>
)
export const StarIcon = ({ className }: P) => (
  <Icon className={className} filled><path d="M12 3.2l2.6 5.5 6 .8-4.4 4.2 1.1 6-5.3-2.9-5.3 2.9 1.1-6L3.4 9.5l6-.8z" /></Icon>
)
