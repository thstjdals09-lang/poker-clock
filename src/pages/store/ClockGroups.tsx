// 클락 그룹: 여러 클락을 묶어 한 번에 조작한다 (예: 같은 게임의 TABLE A·B·C 를 동시에 시작).
import { useMemo, useState } from 'react'
import { useIsOperator, useMyStore } from '../../auth/AuthProvider'
import { StatusBadge } from '../../components/status'
import { Button, Card, Field, Input, Modal, useAction, useFeedback } from '../../components/ui'
import { groupCommand, type ClockCommand } from '../../data/commands'
import { useQuery, useStatuses } from '../../data/hooks'
import { loadGroups, type GroupRow } from '../../data/store-api'
import { clockTitle } from '../../data/types'
import { unwrap, userError } from '../../lib/api'
import { staff } from '../../lib/supabase'
import { useStoreData } from './StoreLayout'

const LABEL: Partial<Record<ClockCommand, string>> = {
  start: '모두 시작', pause: '모두 일시정지', resume: '모두 재개', prev: '이전 레벨', next: '다음 레벨',
  break_start: '브레이크 시작', break_end: '브레이크 종료', finish: '모두 종료',
}

function GroupDialog({ group, groups, onClose, onSaved }: { group: GroupRow | null; groups: GroupRow[]; onClose(): void; onSaved(): Promise<void> }) {
  const store = useMyStore()
  const feedback = useFeedback()
  const { feed } = useStoreData()
  const statuses = useStatuses(feed.clocks)
  const members = useMemo(() => (group ? feed.clocks.filter((c) => c.group_id === group.id).map((c) => c.id) : []), [feed.clocks, group])
  const [name, setName] = useState(group?.name ?? '')
  const [picked, setPicked] = useState<string[]>(members)
  const [run, busy] = useAction()
  const groupName = (id: string | null | undefined) => groups.find((g) => g.id === id)?.name

  const toggle = (id: string) => setPicked((list) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]))

  const save = () => run(async () => {
    const trimmed = name.trim()
    if (trimmed === '') throw userError('그룹 이름을 입력해 주세요.')
    let id = group?.id
    if (!id) {
      const row = unwrap(await staff().from('clock_groups').insert({ store_id: store.id, name: trimmed }).select('id').single()) as { id: string }
      id = row.id
    } else if (trimmed !== group!.name) {
      unwrap(await staff().from('clock_groups').update({ name: trimmed }).eq('id', id).select('id'))
    }
    const add = picked.filter((x) => !members.includes(x))
    const remove = members.filter((x) => !picked.includes(x))
    if (add.length > 0) unwrap(await staff().from('tournament_clocks').update({ group_id: id }).in('id', add).select('id'))
    if (remove.length > 0) unwrap(await staff().from('tournament_clocks').update({ group_id: null }).in('id', remove).select('id'))
    await onSaved()
    feedback.ok(group ? '그룹을 저장했습니다.' : '그룹을 만들었습니다.')
    onClose()
  })

  return (
    <Modal
      title={group ? '그룹 편집' : '새 그룹'}
      onClose={onClose}
      footer={<><Button onClick={onClose}>취소</Button><Button variant="primary" busy={busy} disabled={name.trim() === ''} onClick={() => void save()} data-testid="group-save">저장</Button></>}
    >
      <div className="space-y-4">
        <Field label="그룹 이름"><Input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="예: 메인 이벤트 전체 테이블" autoFocus name="group_name" /></Field>
        <div>
          <p className="mb-1.5 text-sm font-medium text-ink-100">함께 조작할 클락 <span className="text-ink-400">({picked.length}개 선택)</span></p>
          {feed.clocks.length === 0 ? (
            <p className="text-sm text-ink-400">클락이 없습니다. 토너먼트를 먼저 만들어 주세요.</p>
          ) : (
            <ul className="max-h-72 divide-y divide-ink-700 overflow-y-auto rounded-xl border-2 border-ink-700">
              {feed.clocks.map((c) => {
                const other = c.group_id && c.group_id !== group?.id ? groupName(c.group_id) : undefined
                return (
                  <li key={c.id}>
                    <label className="flex cursor-pointer items-center gap-3 px-3 py-2.5 hover:bg-ink-800">
                      <input type="checkbox" className="size-5 accent-gold-400" checked={picked.includes(c.id)} onChange={() => toggle(c.id)} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm text-white">{clockTitle(c)}</span>
                        {other && <span className="block text-xs text-amber-300">지금은 “{other}” 그룹 → 선택하면 이 그룹으로 옮깁니다</span>}
                      </span>
                      <StatusBadge status={statuses.get(c.id) ?? 'scheduled'} />
                    </label>
                  </li>
                )
              })}
            </ul>
          )}
          <p className="mt-1.5 text-xs text-ink-400">클락 하나는 한 그룹에만 들어갑니다.</p>
        </div>
      </div>
    </Modal>
  )
}

export function ClockGroups() {
  const store = useMyStore()
  const operator = useIsOperator()
  const feedback = useFeedback()
  const { feed } = useStoreData()
  const q = useQuery('clock-groups', loadGroups, { client: staff(), topic: `ops:${store.id}`, tables: ['clock_groups'] })
  const statuses = useStatuses(feed.clocks)
  const [editing, setEditing] = useState<GroupRow | 'new' | null>(null)
  const [breaking, setBreaking] = useState<GroupRow | null>(null)
  const [breakMin, setBreakMin] = useState('10')
  const [run, busy] = useAction()
  const groups = q.data ?? []

  const act = (g: GroupRow, cmd: ClockCommand, args: Record<string, unknown> = {}) => run(async () => {
    const res = await groupCommand(g.id, cmd, args)
    if (!res.ok) throw userError(res.error === 'not_found' ? '그룹을 찾을 수 없습니다. 이미 삭제되었을 수 있습니다.' : '그룹 조작을 하지 못했습니다.')
    const results = res.results ?? []
    for (const r of results) if (r.clock) feed.apply(r.clock)
    const done = results.filter((r) => r.ok).length
    if (results.length === 0) feedback.info('이 그룹에 클락이 없습니다.')
    else if (done === results.length) feedback.ok(`${LABEL[cmd]}: 클락 ${done}개에 적용했습니다.`)
    else feedback.info(`${LABEL[cmd]}: ${results.length}개 중 ${done}개에 적용했습니다. 나머지는 지금 상태에서 할 수 없는 조작입니다.`)
  })

  const finish = async (g: GroupRow) => {
    const sure = await feedback.confirm({ title: `“${g.name}” 의 모든 클락을 종료할까요?`, body: '진행 중인 클락이 모두 종료 상태가 됩니다. 각 클락의 조작 화면에서 “다시 열기”로 이어갈 수 있습니다.', confirmLabel: '모두 종료', danger: true })
    if (sure) await act(g, 'finish')
  }

  const remove = async (g: GroupRow) => {
    const sure = await feedback.confirm({ title: `“${g.name}” 그룹을 삭제할까요?`, body: '묶음만 풀립니다. 클락과 진행 상태는 그대로입니다.', confirmLabel: '삭제', danger: true })
    if (!sure) return
    await run(async () => {
      unwrap(await staff().from('clock_groups').delete().eq('id', g.id).select('id'))
      await Promise.all([q.reload(), feed.refresh()])
      feedback.ok('그룹을 삭제했습니다.')
    })
  }

  const startBreak = async () => {
    const minutes = Number(breakMin)
    if (!Number.isFinite(minutes) || minutes < 1 || minutes > 600) {
      feedback.error(userError('브레이크 시간은 1~600분으로 입력해 주세요.'))
      return
    }
    const g = breaking
    setBreaking(null)
    if (g) await act(g, 'break_start', { duration_sec: Math.round(minutes * 60) })
  }

  // 직원은 그룹을 만들 수 없다: 운영자가 만든 그룹이 없으면 이 칸을 보여 주지 않는다
  if (!operator && groups.length === 0) return null

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-700 px-4 py-2.5">
        <div>
          <h2 className="text-sm font-bold text-white">그룹 동시 조작</h2>
          <p className="text-xs text-ink-400">여러 클락을 묶어 두면 한 번에 시작·일시정지·레벨 이동을 할 수 있습니다.</p>
        </div>
        {operator && <Button size="sm" onClick={() => setEditing('new')} disabled={feed.clocks.length === 0} data-testid="group-new">새 그룹</Button>}
      </div>
      {groups.length === 0 ? (
        <p className="px-4 py-4 text-sm text-ink-400">{q.error ?? (q.loading ? '불러오는 중…' : '아직 그룹이 없습니다.')}</p>
      ) : (
        <ul className="divide-y divide-ink-700">
          {groups.map((g) => {
            const list = feed.clocks.filter((c) => c.group_id === g.id).map((c) => statuses.get(c.id) ?? 'scheduled')
            const has = (...wanted: string[]) => list.some((s) => wanted.includes(s))
            const active = has('running', 'break', 'paused')
            const count = (s: string) => list.filter((x) => x === s).length
            const summary = [
              `클락 ${list.length}개`,
              count('running') > 0 && `진행 ${count('running')}`,
              count('break') > 0 && `브레이크 ${count('break')}`,
              count('paused') > 0 && `일시정지 ${count('paused')}`,
              count('scheduled') > 0 && `예정 ${count('scheduled')}`,
              count('finished') > 0 && `종료 ${count('finished')}`,
            ].filter(Boolean).join(' · ')
            return (
              <li key={g.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3" data-testid="group-row">
                <div className="min-w-0 flex-1 basis-40">
                  <p className="truncate text-sm font-semibold text-white">{g.name}</p>
                  <p className="text-xs text-ink-300" data-testid="group-summary">{summary}</p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button size="sm" variant="primary" disabled={busy || !has('scheduled')} onClick={() => void act(g, 'start')} data-testid="group-start">모두 시작</Button>
                  <Button size="sm" disabled={busy || !has('running', 'break')} onClick={() => void act(g, 'pause')} data-testid="group-pause">모두 일시정지</Button>
                  <Button size="sm" disabled={busy || !has('paused')} onClick={() => void act(g, 'resume')} data-testid="group-resume">모두 재개</Button>
                  <Button size="sm" disabled={busy || !active} onClick={() => void act(g, 'prev')}>‹ 이전 레벨</Button>
                  <Button size="sm" disabled={busy || !active} onClick={() => void act(g, 'next')} data-testid="group-next">다음 레벨 ›</Button>
                  <Button size="sm" disabled={busy || !active} onClick={() => setBreaking(g)}>브레이크</Button>
                  <Button size="sm" disabled={busy || !has('break')} onClick={() => void act(g, 'break_end')}>브레이크 종료</Button>
                  <Button size="sm" variant="danger" disabled={busy || !active} onClick={() => void finish(g)}>모두 종료</Button>
                  {operator && (
                    <>
                      <span className="mx-0.5 hidden h-5 w-px bg-ink-600 sm:block" />
                      <Button size="sm" variant="ghost" disabled={busy} onClick={() => setEditing(g)}>편집</Button>
                      <Button size="sm" variant="ghost" disabled={busy} onClick={() => void remove(g)}>삭제</Button>
                    </>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}

      {editing && (
        <GroupDialog
          group={editing === 'new' ? null : editing}
          groups={groups}
          onClose={() => setEditing(null)}
          onSaved={async () => { await Promise.all([q.reload(), feed.refresh()]) }}
        />
      )}
      {breaking && (
        <Modal
          title={`“${breaking.name}” 브레이크 시작`}
          onClose={() => setBreaking(null)}
          footer={<><Button onClick={() => setBreaking(null)}>취소</Button><Button variant="primary" onClick={() => void startBreak()}>브레이크 시작</Button></>}
        >
          <p className="text-sm text-ink-200">그룹의 진행 중인 클락을 모두 멈추고 브레이크 시간이 흐릅니다. 끝나면 각자 멈춘 자리에서 이어집니다.</p>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {['5', '10', '15', '20', '30'].map((m) => (
              <Button key={m} variant={breakMin === m ? 'primary' : 'secondary'} onClick={() => setBreakMin(m)}>{m}분</Button>
            ))}
            <Input type="number" inputMode="numeric" min={1} max={600} value={breakMin} onChange={(e) => setBreakMin(e.target.value)} aria-label="브레이크 시간(분)" className="w-24" />
          </div>
        </Modal>
      )}
    </Card>
  )
}
