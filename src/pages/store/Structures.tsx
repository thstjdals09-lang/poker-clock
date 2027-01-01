// 스트럭쳐 관리: 저장한 스트럭쳐 목록 · 복제 · 기본 지정 · 토너먼트에 적용 · 삭제.
import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { useMyStore } from '../../auth/AuthProvider'
import { Badge, Button, EmptyState, ErrorNote, Field, Input, Loading, Modal, PageHeader, useAction, useFeedback } from '../../components/ui'
import { applyStructure } from '../../data/commands'
import { useQuery } from '../../data/hooks'
import { formatDuration, loadStructures, loadTournaments, type StructureSummary } from '../../data/store-api'
import { rpc, unwrap, userError } from '../../lib/api'
import { staff } from '../../lib/supabase'
import { useStoreData } from './StoreLayout'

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

export default function Structures() {
  const store = useMyStore()
  const navigate = useNavigate()
  const feedback = useFeedback()
  const q = useQuery('structures', loadStructures, { client: staff(), topic: `ops:${store.id}`, tables: ['structures'] })
  const [applying, setApplying] = useState<StructureSummary | null>(null)
  const [copying, setCopying] = useState<StructureSummary | null>(null)
  const [copyName, setCopyName] = useState('')
  const [run, busy] = useAction()

  const list = q.data ?? []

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
        actions={<Link to="/store/structures/new"><Button variant="primary">새 스트럭쳐</Button></Link>}
      />
      {q.error && <div className="mb-4"><ErrorNote message={q.error} onRetry={() => void q.reload()} /></div>}
      {q.loading && !q.data ? <Loading /> : list.length === 0 ? (
        <EmptyState title="저장한 스트럭쳐가 없습니다" action={<Link to="/store/structures/new"><Button variant="primary">새 스트럭쳐 만들기</Button></Link>} />
      ) : (
        <ul className="grid gap-3 lg:grid-cols-2">
          {list.map((s) => (
            <li key={s.id} className="flex flex-col rounded-2xl border-2 border-ink-700 bg-ink-850 p-4" data-testid="structure-card">
              <div className="flex flex-wrap items-center gap-2">
                <Link to={`/store/structures/${s.id}`} className="truncate text-base font-bold text-white hover:text-gold-300">{s.name}</Link>
                {s.is_default && <Badge tone="gold">기본</Badge>}
                {s.is_template && <Badge tone="blue">템플릿</Badge>}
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
                <Button size="sm" variant="danger" disabled={busy} onClick={() => void remove(s)}>삭제</Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {applying && <ApplyDialog structure={applying} onClose={() => setApplying(null)} />}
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
