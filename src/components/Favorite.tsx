// 즐겨찾기 별 버튼. 누르면 이 브라우저에 기억되고, 즐겨찾는 매장은 목록 맨 위에 온다.
import { toggleFavorite, useFavorites } from '../lib/favorites'
import { cx } from './ui'

export function FavoriteButton({ storeId, storeName, className }: { storeId: string; storeName: string; className?: string }) {
  const on = useFavorites().includes(storeId)
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={on ? `${storeName} 즐겨찾기 해제` : `${storeName} 즐겨찾기`}
      title={on ? '즐겨찾기 해제' : '즐겨찾기'}
      onClick={() => toggleFavorite(storeId)}
      data-testid="fav-toggle"
      className={cx(
        'grid size-9 flex-none place-items-center rounded-full border-2 transition-colors',
        on ? 'border-[color:var(--line)] bg-gold-400 text-night' : 'border-[color:var(--line-soft)] text-ink-300 hover:text-white',
        className,
      )}
    >
      <svg viewBox="0 0 24 24" className="size-[18px]" fill={on ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 3.2l2.6 5.5 6 .8-4.4 4.2 1.1 6-5.3-2.9-5.3 2.9 1.1-6L3.4 9.5l6-.8z" />
      </svg>
    </button>
  )
}
