// 홍보물(포스터·이벤트 안내) 카드와 크게 보기 창. 손님 화면과 운영 화면의 미리 보기가 함께 쓴다.
import { useState } from 'react'
import { Link } from 'react-router'
import { endingLabel, isHttpUrl, periodLabel, seoulDate } from '../data/promos'
import type { Promo, StoreBrief } from '../data/types'
import { rpc, userError } from '../lib/api'
import { serverNow } from '../lib/server-time'
import { assetUrl, guest } from '../lib/supabase'
import { CatMark } from './Brand'
import { Button, Modal, Select, Textarea, cx, useAction, useFeedback } from './ui'

export type PromoLike = Pick<Promo, 'title' | 'body' | 'image_path' | 'link_url' | 'starts_on' | 'ends_on'>

const today = () => seoulDate(serverNow())

/** 링크 모양의 버튼 (바깥 주소·다른 화면으로 가는 것은 button 이 아니라 a 로 둔다) */
export const linkButton = (tone: 'gold' | 'plain' = 'plain') => cx(
  'oh-press inline-flex h-10 items-center justify-center gap-1.5 px-5 text-sm whitespace-nowrap',
  tone === 'gold'
    ? 'oh-wobble bg-gold-400 font-extrabold text-night hover:brightness-105'
    : 'oh-wobble-2 bg-ink-850 font-bold text-ink-100 [--press:var(--drop)] hover:bg-ink-800',
)

/** 이미지가 없거나 불러오지 못했을 때의 포스터 자리: 제목을 크게 적는다 */
function TextPoster({ title }: { title: string }) {
  return (
    <span aria-hidden="true" className="absolute inset-0 flex flex-col bg-grape-700 text-center">
      {/* 로고의 보라 바탕에 체크무늬 띠와 고양이 그림자 */}
      <span className="checker-strip flex-none" />
      <CatMark className="pointer-events-none absolute top-1/2 left-1/2 w-[130%] max-w-none -translate-x-1/2 -translate-y-[60%] text-night opacity-20" />
      <span className="relative flex flex-1 items-center justify-center px-3 pb-8">
        <span className="line-clamp-4 text-base leading-snug font-black break-keep [overflow-wrap:anywhere] text-paper sm:text-lg">{title}</span>
      </span>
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
      aria-label={`${storeName ? `${storeName} ` : ''}${promo.title} 자세히 보기`}
      className={cx('group relative block aspect-[3/4] w-full overflow-hidden oh-card text-left transition-transform duration-150 hover:-translate-y-0.5', className)}
    >
      {/* 포스터 안쪽은 모드와 상관없이 늘 어둡다 (그림 위의 글자). 윤곽선과 그림자는 바깥 모드를 따른다 */}
      <span data-theme="dark" className="absolute inset-0 block bg-night">
      {image
        ? <img src={src} alt="" loading="lazy" onError={() => setBroken(true)} className="absolute inset-0 size-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" />
        : <TextPoster title={promo.title} />}
      {ending && <span className="absolute top-1.5 left-1.5 rounded-full border-2 border-night bg-pink-400 px-2 py-px font-num text-[11px] font-semibold text-night">{ending}</span>}
      <span className="absolute inset-x-0 bottom-0 block bg-gradient-to-t from-black/95 via-black/70 to-transparent px-2.5 pt-8 pb-2">
        {storeName && <span className="block truncate text-[11px] font-semibold text-gold-300">{storeName}</span>}
        {image && <span className="block truncate text-sm font-bold text-white">{promo.title}</span>}
        {period && <span className="block truncate font-num text-xs text-ink-200">{period}</span>}
      </span>
      </span>
    </button>
  )
}

/** 홍보물 크게 보기 */
const REPORT_REASONS: [string, string][] = [
  ['spam', '광고성 도배'], ['illegal', '불법 행위 안내'], ['wrong', '사실과 다른 내용'], ['adult', '선정적이거나 불쾌한 내용'], ['other', '그 밖의 문제'],
]

/** 손님이 문제가 있는 홍보물을 관리자에게 알린다 */
function ReportForm({ promoId, onDone }: { promoId: string; onDone(): void }) {
  const feedback = useFeedback()
  const [reason, setReason] = useState('spam')
  const [detail, setDetail] = useState('')
  const [run, busy] = useAction()
  const send = () => run(async () => {
    const res = await rpc<{ ok: boolean; error?: string }>(guest(), 'report_promo', { p_promo_id: promoId, p_reason: reason, p_detail: detail })
    if (!res.ok) {
      throw userError(res.error === 'not_found' ? '이미 내려간 홍보물입니다.'
        : res.error === 'busy' ? '오늘은 신고를 더 받을 수 없습니다. 내일 다시 시도해 주세요.' : '신고를 접수하지 못했습니다.')
    }
    onDone()
    feedback.info('신고가 접수되었습니다. 관리자가 확인합니다.')
  })
  return (
    <div className="space-y-2 rounded-xl border-2 border-ink-700 p-3" data-testid="promo-report-form">
      <Select value={reason} onChange={(e) => setReason(e.target.value)} aria-label="신고하는 이유" name="report_reason">
        {REPORT_REASONS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </Select>
      <Textarea value={detail} maxLength={300} rows={2} onChange={(e) => setDetail(e.target.value)} placeholder="자세한 내용 (선택)" aria-label="자세한 내용" name="report_detail" />
      <div className="flex gap-2">
        <Button size="sm" variant="primary" busy={busy} onClick={() => void send()} data-testid="promo-report-send">신고 보내기</Button>
        <Button size="sm" variant="ghost" onClick={onDone}>취소</Button>
      </div>
    </div>
  )
}

export function PromoViewer({ promo, store, onClose, reportable }: {
  promo: PromoLike & { id?: string }
  /** 손님 화면에서만 켠다: 아래에 "신고"가 나온다 */
  reportable?: boolean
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
  const [reporting, setReporting] = useState(false)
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
          {reportable && promo.id && (
            reporting
              ? <ReportForm promoId={promo.id} onDone={() => setReporting(false)} />
              : <button type="button" className="text-xs text-ink-400 underline underline-offset-2 hover:text-ink-200" onClick={() => setReporting(true)} data-testid="promo-report">문제가 있는 내용인가요? 신고</button>
          )}
        </div>
      </div>
    </Modal>
  )
}
