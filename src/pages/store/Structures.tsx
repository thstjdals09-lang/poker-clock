// 스트럭쳐 관리: 저장한 스트럭쳐 목록 · 복제 · 기본 지정 · 토너먼트에 적용 · 삭제.
import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { useMyStore } from '../../auth/AuthProvider'
import { Badge, Button, EmptyState, ErrorNote, Field, Input, Loading, Modal, PageHeader, useAction, useFeedback } from '../../components/ui'
import { applyStructure } from '../../data/commands'
import { useQuery } from '../../data/hooks'
import { formatDuration, loadStructures, loadTournaments, type SharedStructure, type StructureSummary } from '../../data/store-api'
import { formatChips } from '../../engine/clock'
import { rpc, unwrap, userError } from '../../lib/api'
import { staff } from '../../lib/supabase'
import { useStoreData } from './StoreLayout'

const SHARE_LIMIT = 10
const AFTER_LAST = { hold: '마지막 레벨 유지', repeat: '마지막 레벨 반복', finish: '자동 종료' } as const

/** 저장한 스트럭쳐를 다른 토너먼트에 적용한다 */
function ApplyDialog({ structure, onClose }: { structure: StructureSummary; onClose(): void }) {
  const { feed } = useStoreData()
  const feedback = useFeedback()
  const q = useQuery('tournaments', loadTournaments)
  const [picked, setPicked] = useState<string[]>([])
  const [run, busy] = useAction()
  const open = (q.data ?? []).filter((t) => t.archived_at === null)

  const submit = () => run(async () => {
    if (picked.length === 0) throw userError('적용할 토너먼트를 골라 주세요.')
    const started = feed.clocks.filter((c) => picked.includes(c.tournament_id) && c.status !== 'scheduled')
    if (started.length > 0) {
      const sure = await feedback.confirm({
        title: '진행 중인 게임이 포함돼 있습니다',
        body: '진행 중인 게임은 지금 레벨 번호와 지난 시간을 유지한 채 블라인드와 레벨 시간만 바뀝니다. 계속할까요?',
        confirmLabel: '적용',
      })
      if (!sure) return
    }
    unwrap(await staff().from('tournaments').update({ structure_id: structure.id }).in('id', picked).select('id'))
    const failed = await applyStructure(feed.clocks.filter((c) => picked.includes(c.tournament_id)).map((c) => c.id), structure.id)
    await feed.refresh()
    if (failed > 0) throw userError(`클락 ${failed}개에 적용하지 못했습니다. 다시 시도해 주세요.`)
    feedback.ok(`토너먼트 ${picked.length}개에 적용했습니다.`)
    onClose()
  })

  return (
    <Modal
      title={`“${structure.name}” 을(를) 토너먼트에 적용`}
      onClose={onClose}
      footer={<><Button onClick={onClose}>취소</Button><Button variant="primary" busy={busy} disabled={picked.length === 0} onClick={() => void submit()}>적용</Button></>}
    >
      {q.loading && !q.data ? <Loading /> : open.length === 0 ? (
        <p className="py-6 text-center text-sm text-ink-300">적용할 토너먼트가 없습니다.</p>
      ) : (
        <ul className="divide-y divide-ink-700 rounded-xl border-2 border-ink-700">
          {open.map((t) => (
            <li key={t.id}>
              <label className="flex cursor-pointer items-center gap-3 px-3 py-2.5 hover:bg-ink-800">
                <input
                  type="checkbox"
                  className="size-5 accent-gold-400"
                  checked={picked.includes(t.id)}
                  onChange={() => setPicked((list) => (list.includes(t.id) ? list.filter((x) => x !== t.id) : [...list, t.id]))}
                />
                <span className="min-w-0 flex-1 truncate text-sm text-white">{t.name}</span>
                {t.structure_id === structure.id && <Badge tone="gold">사용 중</Badge>}
              </label>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  )
}

/** 다른 매장이 공유해 둔 스트럭쳐를 골라 우리 매장으로 가져온다 */
function ImportDialog({ onClose, onImported }: { onClose(): void; onImported(id: string): void }) {
  const q = useQuery('shared-structures', () => rpc<SharedStructure[]>(staff(), 'shared_structures'))
  const [open, setOpen] = useState<string | null>(null)
  const [run, busy] = useAction()
  const list = q.data ?? []
  const take = (s: SharedStructure) => run(async () => {
    onImported(await rpc<string>(staff(), 'import_structure', { p_id: s.id }))
  })
  return (
    <Modal title="다른 매장 스트럭쳐 가져오기" onClose={onClose} wide>
      <div data-testid="structure-import">
        {q.error ? <ErrorNote message={q.error} onRetry={() => void q.reload()} /> : q.loading && !q.data ? <Loading /> : list.length === 0 ? (
          <p className="py-6 text-center text-sm text-ink-300">다른 매장이 공유해 둔 스트럭쳐가 아직 없습니다.</p>
        ) : (
          <ul className="divide-y divide-ink-700 rounded-xl border-2 border-ink-700">
            {list.map((s) => (
              <li key={s.id} className="px-3 py-2.5" data-testid="shared-structure">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  <div className="min-w-0 flex-1 basis-48">
                    <p className="truncate text-sm font-bold text-white">{s.name}</p>
                    <p className="truncate text-xs text-ink-300">{s.store_name} · 레벨 {s.levels}개 · 브레이크 {s.breaks}회 · 전체 {formatDuration(s.total_sec)}</p>
                  </div>
                  <Button size="sm" onClick={() => setOpen(open === s.id ? null : s.id)} aria-expanded={open === s.id}>{open === s.id ? '접기' : '미리 보기'}</Button>
                  <Button size="sm" variant="primary" disabled={busy} onClick={() => void take(s)}>가져오기</Button>
                </div>
                {open === s.id && (
                  <ol className="mt-2 grid grid-cols-1 gap-x-4 font-num text-xs text-ink-100 sm:grid-cols-2" data-testid="shared-rows">
                    {s.rows.map((r, i) => (
                      <li key={i} className="flex justify-between gap-2 border-b border-ink-700 py-1">
                        <span className={r.kind === 'break' ? 'text-sky-300' : undefined}>
                          {r.kind === 'break' ? 'BREAK' : `${formatChips(r.sb)} / ${formatChips(r.bb)}${r.ante > 0 ? ` (${formatChips(r.ante)})` : ''}`}
                        </span>
                        <span className="text-ink-300">{formatDuration(r.sec)}</span>
                      </li>
                    ))}
                  </ol>
                )}
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-xs text-ink-400">가져온 스트럭쳐는 우리 매장의 사본입니다. 고쳐도 원래 매장에는 영향이 없습니다.</p>
      </div>
    </Modal>
  )
}

export default function Structures() {
  const store = useMyStore()
  const navigate = useNavigate()
  const feedback = useFeedback()
  const q = useQuery('structures', loadStructures, { client: staff(), topic: `ops:${store.id}`, tables: ['structures'] })
  const [applying, setApplying] = useState<StructureSummary | null>(null)
  const [copying, setCopying] = useState<StructureSummary | null>(null)
  const [copyName, setCopyName] = useState('')
  const [importing, setImporting] = useState(false)
  const [run, busy] = useAction()

  const list = q.data ?? []

  const share = (s: StructureSummary) => run(async () => {
    // 매장당 10개까지 공유한다 (서버도 같은 한도로 막는다)
    if (!s.is_shared && (q.data ?? []).filter((x) => x.is_shared).length >= SHARE_LIMIT) {
      throw userError(`공유는 ${SHARE_LIMIT}개까지 할 수 있습니다. 다른 것의 공유를 끄고 다시 시도해 주세요.`)
    }
    unwrap(await staff().from('structures').update({ is_shared: !s.is_shared }).eq('id', s.id).select('id'))
    await q.reload()
    feedback.ok(s.is_shared ? '공유를 껐습니다.' : '다른 매장이 가져갈 수 있게 공유했습니다.')
  })

  const makeDefault = (s: StructureSummary) => run(async () => {
    const client = staff()
    // 기본은 하나뿐이다: 먼저 기존 기본을 풀고 지정한다
    unwrap(await client.from('structures').update({ is_default: false }).eq('is_default', true).neq('id', s.id).select('id'))
    unwrap(await client.from('structures').update({ is_default: true }).eq('id', s.id).select('id'))
    await q.reload()
    feedback.ok(`“${s.name}” 을(를) 기본 스트럭쳐로 지정했습니다.`)
  })

  const duplicate = () => run(async () => {
    if (!copying) return
    if (copyName.trim() === '') throw userError('이름을 입력해 주세요.')
    const id = await rpc<string>(staff(), 'duplicate_structure', { p_id: copying.id, p_name: copyName.trim() })
    setCopying(null)
    navigate(`/store/structures/${id}`)
  })

  const remove = (s: StructureSummary) => run(async () => {
    const sure = await feedback.confirm({
      title: `“${s.name}” 을(를) 삭제할까요?`,
      body: '이미 만든 게임의 클락은 스트럭쳐의 사본을 갖고 있어 영향을 받지 않습니다. 삭제한 스트럭쳐는 되돌릴 수 없습니다.',
      confirmLabel: '삭제',
      danger: true,
    })
    if (!sure) return
    unwrap(await staff().from('structures').delete().eq('id', s.id).select('id'))
    await q.reload()
    feedback.ok('삭제했습니다.')
  })

  return (
    <div>
      <PageHeader
        title="스트럭쳐 관리"
        description="레벨·블라인드·브레이크 구성을 저장해 두고 여러 게임에 씁니다."
        actions={<><Button onClick={() => setImporting(true)} data-testid="structure-import-open">다른 매장 것 가져오기</Button><Link to="/store/structures/new"><Button variant="primary">새 스트럭쳐</Button></Link></>}
      />
      {q.error && <div className="mb-4"><ErrorNote message={q.error} onRetry={() => void q.reload()} /></div>}
      {q.loading && !q.data ? <Loading /> : list.length === 0 ? (
        <EmptyState title="저장한 스트럭쳐가 없습니다" action={<Link to="/store/structures/new"><Button variant="primary">새 스트럭쳐 만들기</Button></Link>} />
      ) : (
        <ul className="grid gap-3 lg:grid-cols-2">
          {list.map((s) => (
            <li key={s.id} className="flex flex-col oh-card p-4" data-testid="structure-card">
              <div className="flex flex-wrap items-center gap-2">
                <Link to={`/store/structures/${s.id}`} className="truncate text-base font-bold text-white hover:text-gold-300">{s.name}</Link>
                {s.is_default && <Badge tone="gold">기본</Badge>}
                {s.is_template && <Badge tone="blue">템플릿</Badge>}
                {s.is_shared && <Badge tone="green">공유 중</Badge>}
              </div>
              {s.description && <p className="mt-1 line-clamp-2 text-sm text-ink-300">{s.description}</p>}
              <p className="mt-2 font-num text-sm text-ink-100">
                레벨 {s.levels}개 · 브레이크 {s.breaks}회 · 전체 {formatDuration(s.total_sec)}
              </p>
              <p className="mt-0.5 text-xs text-ink-400">
                {s.auto_advance ? '자동 레벨 진행' : '수동 레벨 진행'} · {s.allow_manual ? '수동 변경 허용' : '수동 변경 잠금'} · 마지막 레벨 뒤 {AFTER_LAST[s.after_last]}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Link to={`/store/structures/${s.id}`}><Button size="sm" variant="primary">편집</Button></Link>
                <Button size="sm" onClick={() => setApplying(s)}>토너먼트에 적용</Button>
                <Button size="sm" onClick={() => { setCopying(s); setCopyName(`${s.name} (복사)`) }}>복제</Button>
                {!s.is_default && <Button size="sm" disabled={busy} onClick={() => void makeDefault(s)}>기본으로 지정</Button>}
                <Button size="sm" disabled={busy} aria-pressed={s.is_shared} onClick={() => void share(s)} data-testid="structure-share">{s.is_shared ? '공유 끄기' : '다른 매장에 공유'}</Button>
                <Button size="sm" variant="danger" disabled={busy} onClick={() => void remove(s)}>삭제</Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {applying && <ApplyDialog structure={applying} onClose={() => setApplying(null)} />}
      {importing && <ImportDialog onClose={() => setImporting(false)} onImported={(id) => { setImporting(false); navigate(`/store/structures/${id}`) }} />}
      {copying && (
        <Modal
          title="스트럭쳐 복제"
          onClose={() => setCopying(null)}
          footer={<><Button onClick={() => setCopying(null)}>취소</Button><Button variant="primary" busy={busy} onClick={() => void duplicate()}>복제</Button></>}
        >
          <Field label="새 스트럭쳐 이름">
            <Input value={copyName} maxLength={60} onChange={(e) => setCopyName(e.target.value)} autoFocus />
          </Field>
        </Modal>
      )}
    </div>
  )
}
