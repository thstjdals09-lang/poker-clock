// 홍보물 관리: 손님 화면(전체 목록 · 우리 매장 화면)에 보이는 포스터·이벤트 안내를 올리고 고친다.
import { useEffect, useRef, useState } from 'react'
import { useMyStore } from '../../auth/AuthProvider'
import { PromoPoster, PromoViewer } from '../../components/Promo'
import { Badge, Button, EmptyState, ErrorNote, Field, Input, Loading, Modal, PageHeader, Textarea, Toggle, useAction, useFeedback } from '../../components/ui'
import { useQuery } from '../../data/hooks'
import { PROMO_LIMIT, isHttpUrl, normalizeUrl, periodLabel, promoState, seoulDate, type PromoState } from '../../data/promos'
import { IMAGE_MAX_BYTES, loadPromos, removeImage, uploadImage, type PromoRow } from '../../data/store-api'
import { unwrap, userError } from '../../lib/api'
import { serverNow } from '../../lib/server-time'
import { staff } from '../../lib/supabase'

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']

export const PROMO_STATE: Record<PromoState, { label: string; tone: 'green' | 'blue' | 'gray' | 'red'; hint: string }> = {
  live: { label: '노출 중', tone: 'green', hint: '손님 화면에 보입니다.' },
  upcoming: { label: '시작 전', tone: 'blue', hint: '시작하는 날부터 손님 화면에 보입니다.' },
  ended: { label: '기간 끝남', tone: 'gray', hint: '기간이 끝나 손님 화면에 보이지 않습니다.' },
  hidden: { label: '숨김', tone: 'gray', hint: '손님 화면에 보이지 않습니다.' },
  blocked: { label: '관리자가 내림', tone: 'red', hint: '서비스 관리자가 내린 홍보물입니다. 손님 화면에 보이지 않습니다.' },
}

function imageProblem(file: File): string | null {
  if (!IMAGE_TYPES.includes(file.type)) return 'PNG · JPG · WEBP · GIF 이미지만 올릴 수 있습니다.'
  if (file.size > IMAGE_MAX_BYTES) return '이미지는 5MB 이하만 올릴 수 있습니다.'
  if (file.size === 0) return '빈 파일입니다.'
  return null
}

function PromoDialog({ promo, topOrder, onClose, onSaved }: {
  /** 있으면 고치기, 없으면 새 홍보물 */
  promo: PromoRow | null
  /** 새 홍보물이 맨 앞에 오게 하는 순서 값 */
  topOrder: number
  onClose(): void
  onSaved(): void
}) {
  const store = useMyStore()
  const feedback = useFeedback()
  const fileRef = useRef<HTMLInputElement>(null)
  const [title, setTitle] = useState(promo?.title ?? '')
  const [body, setBody] = useState(promo?.body ?? '')
  const [link, setLink] = useState(promo?.link_url ?? '')
  const [starts, setStarts] = useState(promo?.starts_on ?? '')
  const [ends, setEnds] = useState(promo?.ends_on ?? '')
  const [visible, setVisible] = useState(promo?.is_visible ?? true)
  const [keepImage, setKeepImage] = useState(promo?.image_path ?? null)
  const [file, setFile] = useState<File | null>(null)
  const [fileUrl, setFileUrl] = useState<string | null>(null)
  const [run, busy] = useAction()

  // 고른 파일의 미리 보기 주소는 창을 닫거나 파일을 바꿀 때 놓아 준다
  useEffect(() => {
    if (!file) {
      setFileUrl(null)
      return
    }
    const url = URL.createObjectURL(file)
    setFileUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  const fileError = file ? imageProblem(file) : null
  const url = normalizeUrl(link)
  const linkError = url !== '' && !isHttpUrl(url) ? 'https:// 로 시작하는 주소를 적어 주세요. 공백이나 따옴표는 넣을 수 없습니다.' : null
  const dateError = starts !== '' && ends !== '' && ends < starts ? '끝나는 날이 시작하는 날보다 빠릅니다.' : null
  const ready = title.trim() !== '' && !fileError && !linkError && !dateError

  const save = () => run(async () => {
    if (title.trim() === '') throw userError('제목을 입력해 주세요.')
    if (fileError || linkError || dateError) throw userError(fileError ?? linkError ?? dateError ?? '')
    let uploaded: string | null = null
    try {
      if (file) uploaded = await uploadImage(store.id, file, 'promo')
      const row = {
        title: title.trim(), body: body.trim(), link_url: url,
        starts_on: starts || null, ends_on: ends || null, is_visible: visible,
        image_path: uploaded ?? keepImage,
      }
      if (promo) unwrap(await staff().from('promos').update(row).eq('id', promo.id).select('id'))
      else unwrap(await staff().from('promos').insert({ ...row, store_id: store.id, sort_order: topOrder }).select('id'))
    } catch (err) {
      // 등록하지 못한 파일은 남기지 않는다
      void removeImage(uploaded)
      throw err
    }
    // 바꾸거나 뺀 예전 이미지는 지운다
    if (promo?.image_path && promo.image_path !== (uploaded ?? keepImage)) void removeImage(promo.image_path)
    feedback.ok(promo ? '홍보물을 고쳤습니다.' : '홍보물을 올렸습니다.')
    onSaved()
  })

  const shownPath = file ? null : keepImage
  const preview = { title: title.trim() || '제목', body, image_path: shownPath, link_url: url, starts_on: starts || null, ends_on: ends || null }

  return (
    <Modal
      title={promo ? '홍보물 고치기' : '새 홍보물'}
      onClose={onClose}
      wide
      footer={(
        <>
          <Button onClick={onClose}>취소</Button>
          <Button variant="primary" busy={busy} disabled={!ready} onClick={() => void save()} data-testid="promo-save">{promo ? '저장' : '올리기'}</Button>
        </>
      )}
    >
      <form className="grid gap-5 sm:grid-cols-[11rem_1fr]" onSubmit={(e) => { e.preventDefault(); void save() }}>
        <div>
          <span className="mb-1.5 block text-sm font-medium text-ink-200">포스터 이미지 (선택)</span>
          <div className="mx-auto w-40 sm:w-full">
            {fileUrl && !fileError ? (
              <div className="relative aspect-[3/4] overflow-hidden rounded-2xl border-2 border-ink-700 bg-ink-850">
                <img src={fileUrl} alt="고른 이미지 미리 보기" className="absolute inset-0 size-full object-cover" data-testid="promo-file-preview" />
              </div>
            ) : (
              <PromoPoster promo={preview} onOpen={() => fileRef.current?.click()} />
            )}
          </div>
          <input
            ref={fileRef}
            type="file"
            name="promo_image"
            accept={IMAGE_TYPES.join(',')}
            className="hidden"
            onChange={(e) => { setFile(e.target.files?.[0] ?? null); e.target.value = '' }}
          />
          <div className="mt-2 flex flex-wrap justify-center gap-2 sm:justify-start">
            <Button size="sm" disabled={busy} onClick={() => fileRef.current?.click()}>{file || keepImage ? '이미지 바꾸기' : '이미지 고르기'}</Button>
            {(file || keepImage) && <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setFile(null); setKeepImage(null) }}>빼기</Button>}
          </div>
          {fileError
            ? <p className="mt-1.5 text-xs text-red-300" role="alert">{fileError}</p>
            : <p className="mt-1.5 text-xs text-ink-400">세로로 긴 포스터(3:4)가 가장 잘 보입니다. PNG · JPG · WEBP · GIF, 5MB 이하. 이미지가 없으면 제목이 포스터 자리에 적힙니다.</p>}
        </div>

        <div className="space-y-4">
          <Field label="제목">
            <Input value={title} maxLength={60} onChange={(e) => setTitle(e.target.value)} placeholder="예: 금요일 메인 토너먼트 GTD 300만" name="promo_title" autoFocus />
          </Field>
          <Field label="내용 (선택)" hint="포스터를 눌렀을 때 함께 보이는 안내입니다.">
            <Textarea value={body} maxLength={1000} onChange={(e) => setBody(e.target.value)} className="min-h-24" name="promo_body" placeholder="일시, 참가 방법, 혜택 등을 적어 주세요." />
          </Field>
          <Field label="링크 (선택)" error={linkError} hint="예약·문의 주소가 있으면 적어 주세요. “자세히 보기” 버튼이 됩니다.">
            <Input value={link} maxLength={300} onChange={(e) => setLink(e.target.value)} placeholder="https://open.kakao.com/o/…" name="promo_link" inputMode="url" autoCapitalize="none" spellCheck={false} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="시작하는 날 (선택)" hint="비워 두면 바로 보입니다.">
              <Input type="date" value={starts} onChange={(e) => setStarts(e.target.value)} name="promo_starts" />
            </Field>
            <Field label="끝나는 날 (선택)" error={dateError} hint="이 날까지 보이고, 다음 날부터 자동으로 내려갑니다.">
              <Input type="date" value={ends} min={starts || undefined} onChange={(e) => setEnds(e.target.value)} name="promo_ends" />
            </Field>
          </div>
          <Toggle checked={visible} onChange={setVisible} label="손님 화면에 보이기" hint="끄면 지우지 않고 숨겨 둘 수 있습니다." />
        </div>
      </form>
    </Modal>
  )
}

export default function Promos() {
  const store = useMyStore()
  const feedback = useFeedback()
  const q = useQuery('promos', loadPromos, { client: staff(), topic: `ops:${store.id}`, tables: ['promos'] })
  const [dialog, setDialog] = useState<PromoRow | 'new' | null>(null)
  const [preview, setPreview] = useState<PromoRow | null>(null)
  const [run, busy] = useAction()

  const rows = q.data ?? []
  const today = seoulDate(serverNow())
  const full = rows.length >= PROMO_LIMIT
  const topOrder = rows.reduce((min, r) => Math.min(min, r.sort_order), 0) - 1
  const liveCount = rows.filter((r) => promoState(r, today) === 'live').length

  const setVisible = (p: PromoRow, on: boolean) => run(async () => {
    unwrap(await staff().from('promos').update({ is_visible: on }).eq('id', p.id).select('id'))
    await q.reload()
  })

  /** 순서를 한 칸 옮긴다. 바뀐 줄만 저장한다. */
  const move = (index: number, by: -1 | 1) => run(async () => {
    const next = [...rows]
    const target = index + by
    if (target < 0 || target >= next.length) return
    ;[next[index], next[target]] = [next[target], next[index]]
    const changed = next.map((r, i) => ({ id: r.id, from: r.sort_order, to: i })).filter((r) => r.from !== r.to)
    for (const r of changed) unwrap(await staff().from('promos').update({ sort_order: r.to }).eq('id', r.id).select('id'))
    await q.reload()
  })

  const remove = async (p: PromoRow) => {
    const sure = await feedback.confirm({
      title: `“${p.title}” 홍보물을 삭제할까요?`,
      body: '손님 화면에서 바로 사라지며 되돌릴 수 없습니다. 잠시 내려 두려면 “손님에게 보이기”를 꺼 주세요.',
      confirmLabel: '삭제',
      danger: true,
    })
    if (!sure) return
    await run(async () => {
      unwrap(await staff().from('promos').delete().eq('id', p.id).select('id'))
      await removeImage(p.image_path)
      await q.reload()
      feedback.ok('삭제했습니다.')
    })
  }

  const saved = () => {
    setDialog(null)
    void q.reload()
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="홍보물 관리"
        description="손님 화면의 전체 목록과 우리 매장 화면에 보이는 포스터·이벤트 안내입니다. 맨 앞의 것부터 순서대로 보입니다."
        actions={(
          <>
            <a href={`#/s/${store.slug}`} target="_blank" rel="noreferrer" className="text-sm text-gold-300 hover:underline">손님 화면에서 보기 ↗</a>
            <Button variant="primary" disabled={full} title={full ? `홍보물은 ${PROMO_LIMIT}개까지 올릴 수 있습니다` : undefined} onClick={() => setDialog('new')} data-testid="promo-new">새 홍보물</Button>
          </>
        )}
      />

      {q.data && (
        <p className="text-xs text-ink-300" data-testid="promo-usage">
          <span className="font-num">{rows.length} / {PROMO_LIMIT}</span>개 · 지금 손님에게 보이는 것 <span className="font-num">{liveCount}</span>개
          {full && ' · 더 올리려면 지난 홍보물을 지워 주세요.'}
        </p>
      )}
      {!store.is_listed && (
        <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-sm text-amber-200" role="note">
          지금은 “손님 화면의 매장 목록에 표시”가 꺼져 있어 홍보물도 손님에게 보이지 않습니다. 매장·계정 설정에서 켤 수 있습니다.
        </p>
      )}

      {q.loading && !q.data ? <Loading /> : q.error && !q.data ? <ErrorNote message={q.error} onRetry={() => void q.reload()} /> : rows.length === 0 ? (
        <EmptyState
          title="올린 홍보물이 없습니다"
          description="토너먼트 포스터, 이벤트, 신규 손님 혜택 같은 안내를 올리면 손님 화면에 포스터로 보입니다."
          action={<Button variant="primary" onClick={() => setDialog('new')}>새 홍보물</Button>}
        />
      ) : (
        <ul className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {rows.map((p, index) => {
            const state = promoState(p, today)
            const meta = PROMO_STATE[state]
            const period = periodLabel(p)
            return (
              <li key={p.id} className={`flex min-w-0 gap-4 rounded-2xl border-2 border-ink-700 bg-ink-850 p-3 ${state === 'live' ? '' : 'opacity-80'}`} data-testid="promo-row" data-state={state}>
                <div className="w-24 flex-none sm:w-28"><PromoPoster promo={p} onOpen={() => setPreview(p)} /></div>
                <div className="flex min-w-0 flex-1 flex-col gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold text-white" title={p.title}>{p.title}</p>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      <Badge tone={meta.tone}>{meta.label}</Badge>
                      <span className="font-num text-xs text-ink-300">{period || '기간 제한 없음'}</span>
                    </div>
                    {state !== 'live' && <p className="mt-1 text-xs text-ink-400">{meta.hint}</p>}
                    {p.body && <p className="mt-1.5 line-clamp-2 text-xs break-words text-ink-300">{p.body}</p>}
                    {p.link_url && <p className="mt-1 truncate text-xs text-ink-400">링크 {p.link_url}</p>}
                  </div>
                  <div className="mt-auto flex flex-wrap items-center justify-between gap-2">
                    <Toggle checked={p.is_visible} onChange={(on) => void setVisible(p, on)} label="보이기" disabled={busy} />
                    <div className="flex flex-wrap gap-1.5">
                      <Button size="sm" disabled={busy || index === 0} onClick={() => void move(index, -1)} aria-label={`${p.title} 앞으로`}>▲</Button>
                      <Button size="sm" disabled={busy || index === rows.length - 1} onClick={() => void move(index, 1)} aria-label={`${p.title} 뒤로`}>▼</Button>
                      <Button size="sm" onClick={() => setDialog(p)}>고치기</Button>
                      <Button size="sm" variant="danger" disabled={busy} onClick={() => void remove(p)}>삭제</Button>
                    </div>
                  </div>
                </div>
              </li>
            )
          })}
        </ul>
      )}

      {dialog && <PromoDialog promo={dialog === 'new' ? null : dialog} topOrder={topOrder} onClose={() => setDialog(null)} onSaved={saved} />}
      {preview && <PromoViewer promo={preview} onClose={() => setPreview(null)} />}
    </div>
  )
}
