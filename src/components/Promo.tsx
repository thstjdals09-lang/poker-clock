// 홍보물(포스터·이벤트 안내) 카드와 크게 보기 창. 손님 화면과 운영 화면의 미리 보기가 함께 쓴다.
import { useState } from 'react'
import { Link } from 'react-router'
import { endingLabel, isHttpUrl, periodLabel, seoulDate } from '../data/promos'
import type { Promo, StoreBrief } from '../data/types'
import { serverNow } from '../lib/server-time'
import { assetUrl } from '../lib/supabase'
import { Modal, cx } from './ui'

export type PromoLike = Pick<Promo, 'title' | 'body' | 'image_path' | 'link_url' | 'starts_on' | 'ends_on'>

const today = () => seoulDate(serverNow())

/** 링크 모양의 버튼 (바깥 주소·다른 화면으로 가는 것은 button 이 아니라 a 로 둔다) */
export const linkButton = (tone: 'gold' | 'plain' = 'plain') => cx(
  'inline-flex h-10 items-center justify-center gap-1.5 rounded-xl px-4 text-sm whitespace-nowrap transition-colors',
  tone === 'gold'
    ? 'sticker border-2 border-night bg-gold-400 font-bold text-night [--sticker:var(--gold-600)] hover:brightness-110'
    : 'border-2 border-ink-600 bg-ink-800 font-medium text-ink-100 hover:border-ink-400 hover:bg-ink-700',
)

/** 이미지가 없거나 불러오지 못했을 때의 포스터 자리: 제목을 크게 적는다 */
function TextPoster({ title }: { title: string }) {
  return (
    <span
      aria-hidden="true"
      className="absolute inset-0 flex items-center justify-center bg-[radial-gradient(120%_90%_at_50%_0%,#3a3166_0%,#18282e_58%,#0d181c_100%)] p-3 text-center"
    >
      <span className="line-clamp-4 text-base leading-snug font-extrabold break-keep [overflow-wrap:anywhere] text-gold-300 sm:text-lg">{title}</span>
    </span>
  )
}

/** 세로 포스터 카드 (3:4). 누르면 크게 본다. */
export function PromoPoster({ promo, storeName, onOpen, className }: {
  promo: PromoLike
  /** 전체 목록에서는 어느 매장 것인지 함께 적는다 */
  storeName?: string
  onOpen(): void
  className?: string
}) {
  const src = assetUrl('images', promo.image_path)
  const [broken, setBroken] = useState(false)
  const image = src && !broken
  const period = periodLabel(promo)
  const ending = endingLabel(promo, today())
  return (
    <button
      type="button"
      onClick={onOpen}
      data-testid="promo-card"
      data-theme="dark"
      aria-label={`${storeName ? `${storeName} ` : ''}${promo.title} 자세히 보기`}
      className={cx('group relative block aspect-[3/4] w-full overflow-hidden rounded-2xl border-2 border-ink-700 bg-ink-850 text-left hover:border-gold-500/60', className)}
    >
      {image
        ? <img src={src} alt="" loading="lazy" onError={() => setBroken(true)} className="absolute inset-0 size-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" />
        : <TextPoster title={promo.title} />}
      {ending && <span className="absolute top-1.5 left-1.5 rounded-full border-2 border-night bg-pink-400 px-2 py-px font-num text-[11px] font-semibold text-night">{ending}</span>}
      <span className="absolute inset-x-0 bottom-0 block bg-gradient-to-t from-black/95 via-black/70 to-transparent px-2.5 pt-8 pb-2">
        {storeName && <span className="block truncate text-[11px] font-semibold text-gold-300">{storeName}</span>}
        {image && <span className="block truncate text-sm font-bold text-white">{promo.title}</span>}
        {period && <span className="block truncate font-num text-xs text-ink-200">{period}</span>}
      </span>
    </button>
  )
}

/** 홍보물 크게 보기 */
export function PromoViewer({ promo, store, onClose }: {
  promo: PromoLike
  /** 주면 매장 이름과 “매장 정보 보기”가 함께 나온다 (전체 목록에서 열었을 때) */
  store?: Pick<StoreBrief, 'name' | 'slug'> | null
  onClose(): void
}) {
  const src = assetUrl('images', promo.image_path)
  const [broken, setBroken] = useState(false)
  const image = src !== null && !broken
  const period = periodLabel(promo)
  const ending = endingLabel(promo, today())
  const link = isHttpUrl(promo.link_url) ? promo.link_url : null
  return (
    <Modal
      title={promo.title}
      onClose={onClose}
      wide
      footer={(store || link) ? (
        <>
          {store && <Link to={`/s/${store.slug}`} onClick={onClose} className={linkButton()} data-testid="promo-store-link">매장 정보 보기</Link>}
          {link && <a href={link} target="_blank" rel="noopener noreferrer nofollow" className={linkButton('gold')} data-testid="promo-link">자세히 보기 ↗</a>}
        </>
      ) : undefined}
    >
      {/* 넓은 화면에서는 포스터와 안내를 나란히, 휴대폰에서는 위아래로 (안내가 포스터에 밀려 안 보이지 않게 높이를 줄인다) */}
      <div className={cx('grid grid-cols-1 gap-4', image && 'sm:grid-cols-2 sm:items-start')} data-testid="promo-viewer">
        {image && (
          <a href={src} target="_blank" rel="noopener noreferrer" aria-label="이미지를 새 탭에서 크게 보기" className="block overflow-hidden rounded-xl bg-black">
            <img src={src} alt={promo.title} onError={() => setBroken(true)} className="mx-auto max-h-[52dvh] w-auto max-w-full object-contain sm:max-h-[68dvh]" />
          </a>
        )}
        <div className="min-w-0 space-y-3">
          {(store || period) && (
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
              {store && <span className="font-semibold text-gold-300">{store.name}</span>}
              {period && <span className="font-num text-ink-200">{period}</span>}
              {ending && <span className="rounded-full bg-red-500 px-2 py-0.5 font-num text-[11px] font-semibold text-white">{ending}</span>}
            </p>
          )}
          {promo.body.trim() !== ''
            ? <p className="text-sm leading-relaxed break-words whitespace-pre-line text-ink-100">{promo.body}</p>
            : !image && !period && !store && <p className="text-sm text-ink-400">자세한 내용은 매장에 문의해 주세요.</p>}
        </div>
      </div>
    </Modal>
  )
}
