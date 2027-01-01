// 디자인 관리: 저장한 클락 화면 디자인의 목록. 매장 기본 디자인을 정한다.
import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { useAuth, useMyStore } from '../../auth/AuthProvider'
import { ClockFace } from '../../components/ClockFace'
import { Badge, Button, EmptyState, ErrorNote, Loading, Modal, PageHeader, useAction, useFeedback } from '../../components/ui'
import { useQuery } from '../../data/hooks'
import { loadDesigns, type DesignRow } from '../../data/store-api'
import { TEMPLATES, sanitizeDesign, type TemplateId } from '../../design/config'
import { sampleClock } from '../../design/sample'
import { unwrap } from '../../lib/api'
import { staff } from '../../lib/supabase'

/** 새 디자인의 바탕 고르기 */
export function TemplatePicker({ onClose, onPick }: { onClose(): void; onPick(id: TemplateId): void }) {
  const store = useMyStore()
  const clock = useMemo(() => sampleClock(store, 'running'), [store])
  return (
    <Modal title="바탕이 될 템플릿 고르기" onClose={onClose} wide>
      <ul className="grid gap-3 sm:grid-cols-2">
        {TEMPLATES.map((t) => (
          <li key={t.id}>
            <button type="button" onClick={() => onPick(t.id)} className="block w-full rounded-2xl border-2 border-ink-600 p-2 text-left hover:border-gold-400" data-testid={`template-${t.id}`}>
              <div className="aspect-video overflow-hidden rounded-lg"><ClockFace clock={clock} design={t.config} compact /></div>
              <p className="mt-2 text-sm font-bold text-white">{t.name}</p>
              <p className="text-xs text-ink-300">{t.description}</p>
            </button>
          </li>
        ))}
      </ul>
    </Modal>
  )
}

export default function Designs() {
  const store = useMyStore()
  const auth = useAuth()
  const navigate = useNavigate()
  const feedback = useFeedback()
  const q = useQuery('designs', loadDesigns, { client: staff(), topic: `ops:${store.id}`, tables: ['designs'] })
  const [picking, setPicking] = useState(false)
  const [run, busy] = useAction()
  const clock = useMemo(() => sampleClock(store, 'running'), [store])

  const setDefault = (id: string | null) => run(async () => {
    unwrap(await staff().from('stores').update({ default_design_id: id }).eq('id', store.id).select('id'))
    await auth.reload()
    feedback.ok(id ? '매장 기본 디자인으로 지정했습니다. 디자인을 따로 정하지 않은 게임에 적용됩니다.' : '매장 기본 디자인을 해제했습니다.')
  })

  const duplicate = (d: DesignRow) => run(async () => {
    const row = unwrap(await staff().from('designs').insert({ store_id: store.id, name: `${d.name} (복사)`.slice(0, 60), config: sanitizeDesign(d.config) }).select('id').single()) as { id: string }
    await q.reload()
    navigate(`/store/designs/${row.id}`)
  })

  const remove = async (d: DesignRow) => {
    const sure = await feedback.confirm({ title: `“${d.name}” 디자인을 삭제할까요?`, body: '이 디자인을 쓰던 게임은 매장 기본 디자인(없으면 기본 템플릿)으로 보입니다.', confirmLabel: '삭제', danger: true })
    if (!sure) return
    await run(async () => {
      unwrap(await staff().from('designs').delete().eq('id', d.id).select('id'))
      await Promise.all([q.reload(), auth.reload()])
      feedback.ok('삭제했습니다.')
    })
  }

  if (q.loading && !q.data) return <Loading />
  if (!q.data) return <ErrorNote message={q.error ?? '불러오지 못했습니다.'} onRetry={() => void q.reload()} />

  return (
    <div>
      <PageHeader
        title="디자인 관리"
        description="클락 화면의 색·글꼴·배치를 정해 저장해 두고 게임마다 골라 씁니다. 기본으로 지정한 디자인은 따로 정하지 않은 모든 게임에 적용됩니다."
        actions={<Button variant="primary" onClick={() => setPicking(true)} data-testid="design-new">새 디자인</Button>}
      />
      {q.data.length === 0 ? (
        <EmptyState
          title="저장한 디자인이 없습니다"
          description="지금은 모든 게임이 기본 템플릿(클래식 포커)으로 보입니다. 템플릿을 골라 우리 매장에 맞게 고쳐 보세요."
          action={<Button variant="primary" onClick={() => setPicking(true)}>새 디자인 만들기</Button>}
        />
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {q.data.map((d) => {
            const isDefault = store.default_design_id === d.id
            return (
              <li key={d.id} className="flex flex-col rounded-2xl border-2 border-ink-700 bg-ink-850 p-3" data-testid="design-card">
                <Link to={`/store/designs/${d.id}`} className="block aspect-video overflow-hidden rounded-lg" aria-label={`${d.name} 편집`}>
                  <ClockFace clock={clock} design={sanitizeDesign(d.config)} compact />
                </Link>
                <div className="mt-3 flex items-center gap-2">
                  <Link to={`/store/designs/${d.id}`} className="min-w-0 truncate text-base font-bold text-white hover:text-gold-300">{d.name}</Link>
                  {isDefault && <Badge tone="gold">매장 기본</Badge>}
                </div>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  <Link to={`/store/designs/${d.id}`}><Button size="sm" variant="primary">편집</Button></Link>
                  <Button size="sm" disabled={busy} onClick={() => void setDefault(isDefault ? null : d.id)}>{isDefault ? '기본 해제' : '기본으로 지정'}</Button>
                  <Button size="sm" disabled={busy} onClick={() => void duplicate(d)}>복제</Button>
                  <Button size="sm" variant="danger" disabled={busy} onClick={() => void remove(d)}>삭제</Button>
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {picking && <TemplatePicker onClose={() => setPicking(false)} onPick={(id) => navigate(`/store/designs/new?template=${id}`)} />}
    </div>
  )
}
