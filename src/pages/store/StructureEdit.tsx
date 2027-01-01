// 스트럭쳐 빌더: 레벨·브레이크를 표로 편집하고 저장한다.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useBlocker, useNavigate, useParams, useSearchParams } from 'react-router'
import { useMyStore } from '../../auth/AuthProvider'
import { Button, Card, ErrorNote, Field, Input, Loading, Modal, Select, Textarea, Toggle, cx, useAction, useFeedback } from '../../components/ui'
import { applyStructure } from '../../data/commands'
import { useQuery } from '../../data/hooks'
import { formatDuration, loadStructure, loadStructures, loadVideos, saveStructure, type LevelRow, type StructureRow } from '../../data/store-api'
import { unwrap, userError } from '../../lib/api'
import { staff } from '../../lib/supabase'
import { useStoreData } from './StoreLayout'

interface Row extends LevelRow {
  key: string
}

type Meta = Omit<StructureRow, 'id' | 'updated_at'>

const newKey = () => crypto.randomUUID()
const MAX_ROWS = 300
const MIN_SEC = 10
const MAX_SEC = 86400

const BLANK_META: Meta = { name: '', description: '', is_default: false, is_template: false, is_shared: false, auto_advance: true, allow_manual: true, after_last: 'hold' }
const level = (sb: number, bb: number, ante: number, sec: number): Row => ({
  key: newKey(), kind: 'level', small_blind: sb, big_blind: bb, ante, duration_sec: sec, note: '', is_enabled: true, video_id: null,
})
const breakRow = (sec: number): Row => ({
  key: newKey(), kind: 'break', small_blind: 0, big_blind: 0, ante: 0, duration_sec: sec, note: '', is_enabled: true, video_id: null,
})

/** 칩 금액을 쓰기 좋은 단위로 맞춘다 (배율을 곱한 뒤) */
function niceRound(value: number): number {
  if (value <= 0) return 0
  const unit = value >= 100000 ? 5000 : value >= 10000 ? 1000 : value >= 1000 ? 100 : value >= 100 ? 25 : 5
  return Math.max(unit, Math.round(value / unit) * unit)
}

const rowError = (r: Row): string | null => {
  if (r.duration_sec < MIN_SEC || r.duration_sec > MAX_SEC) return '시간은 10초~24시간'
  if (r.kind === 'level' && r.big_blind <= 0) return 'BB 를 입력해 주세요'
  return null
}

/** 숫자 칸: 입력 중에는 그대로, 벗어나면 1,000 단위로 보여 준다 */
function NumCell({ value, onCommit, max, decimals = 0, label, disabled, className }: {
  value: number
  onCommit(next: number): void
  max: number
  decimals?: number
  label: string
  disabled?: boolean
  className?: string
}) {
  const [text, setText] = useState<string | null>(null)
  const plain = decimals > 0 ? String(Math.round(value * 10 ** decimals) / 10 ** decimals) : String(value)
  return (
    <input
      type="text"
      inputMode={decimals > 0 ? 'decimal' : 'numeric'}
      aria-label={label}
      disabled={disabled}
      value={text ?? (decimals > 0 ? plain : value.toLocaleString('en-US'))}
      onFocus={(e) => {
        setText(plain)
        requestAnimationFrame(() => e.target.select())
      }}
      onChange={(e) => {
        const cleaned = e.target.value.replace(decimals > 0 ? /[^0-9.]/g : /[^0-9]/g, '')
        setText(cleaned)
        const n = Number(cleaned)
        if (cleaned !== '' && Number.isFinite(n)) onCommit(Math.min(max, decimals > 0 ? n : Math.round(n)))
      }}
      onBlur={() => setText(null)}
      className={cx(
        'h-9 w-full rounded-lg border-2 border-ink-600 bg-ink-900 px-2 text-right font-num text-sm text-white focus:border-gold-400 focus:outline-none disabled:opacity-40',
        className,
      )}
    />
  )
}

export default function StructureEdit() {
  const { structureId = 'new' } = useParams()
  const isNew = structureId === 'new'
  const [params, setParams] = useSearchParams()
  const from = isNew ? params.get('from') ?? '' : ''
  const navigate = useNavigate()
  const store = useMyStore()
  const feedback = useFeedback()
  const { feed } = useStoreData()

  const sourceId = isNew ? from : structureId
  const q = useQuery(sourceId ? `structure:${sourceId}` : null, () => loadStructure(sourceId))
  const others = useQuery(isNew ? 'structures' : null, loadStructures)
  const videoList = useQuery('videos', loadVideos)
  const videos = videoList.data ?? []

  const [meta, setMeta] = useState<Meta>(BLANK_META)
  const [rows, setRows] = useState<Row[]>(() => [level(100, 200, 0, 1200)])
  const [saved, setSaved] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [dragKey, setDragKey] = useState<string | null>(null)
  const [overKey, setOverKey] = useState<string | null>(null)
  const [dialog, setDialog] = useState<'breaks' | 'duration' | 'scale' | null>(null)
  const [run, busy] = useAction()
  const leaving = useRef(false)

  const signature = (m: Meta, list: Row[]) => JSON.stringify([m, list.map(({ key: _key, ...r }) => r)])

  // 불러온 스트럭쳐(또는 새로 만들 때 고른 바탕)를 편집 상태로 옮긴다
  const loaded = q.data
  useEffect(() => {
    if (isNew && !from) {
      const blank = [level(100, 200, 0, 1200)]
      setMeta(BLANK_META)
      setRows(blank)
      setSaved(signature(BLANK_META, blank))
      setSelected(new Set())
      return
    }
    if (!loaded) return
    const s = loaded.structure
    const m: Meta = {
      name: isNew ? `${s.name} (복사)` : s.name, description: s.description, is_default: isNew ? false : s.is_default,
      is_template: isNew ? false : s.is_template, is_shared: isNew ? false : s.is_shared, auto_advance: s.auto_advance, allow_manual: s.allow_manual, after_last: s.after_last,
    }
    const list = loaded.levels.map((l) => ({ ...l, key: newKey() }))
    setMeta(m)
    setRows(list)
    setSaved(isNew ? '' : signature(m, list))   // 바탕에서 시작한 새 스트럭쳐는 아직 저장 전이다
    setSelected(new Set())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, isNew, from])

  const dirty = saved !== signature(meta, rows)

  // 저장하지 않고 나가려 할 때 확인
  const dirtyRef = useRef(dirty)
  useEffect(() => {
    dirtyRef.current = dirty
  }, [dirty])
  const blocker = useBlocker(() => dirtyRef.current && !leaving.current)
  useEffect(() => {
    if (blocker.state !== 'blocked') return
    void feedback.confirm({ title: '저장하지 않고 나갈까요?', body: '고친 내용이 사라집니다.', confirmLabel: '나가기', danger: true })
      .then((sure) => (sure ? blocker.proceed() : blocker.reset()))
  }, [blocker, feedback])
  useEffect(() => {
    if (!dirty) return
    const onUnload = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', onUnload)
    return () => window.removeEventListener('beforeunload', onUnload)
  }, [dirty])

  const numbers = useMemo(() => {
    const map = new Map<string, number>()
    let n = 0
    for (const r of rows) if (r.kind === 'level' && r.is_enabled) map.set(r.key, ++n)
    return map
  }, [rows])

  const summary = useMemo(() => {
    const on = rows.filter((r) => r.is_enabled)
    return {
      levels: on.filter((r) => r.kind === 'level').length,
      breaks: on.filter((r) => r.kind === 'break').length,
      total: on.reduce((sum, r) => sum + r.duration_sec, 0),
    }
  }, [rows])

  const errors = rows.map(rowError)
  const firstError = errors.find((e) => e !== null) ?? null
  const valid = meta.name.trim() !== '' && summary.levels > 0 && firstError === null

  if (sourceId && q.loading && !loaded) return <Loading />
  if (!isNew && !loaded) {
    return <ErrorNote message={q.error ?? '스트럭쳐를 찾을 수 없습니다. 이미 삭제되었을 수 있습니다.'} onRetry={() => navigate('/store/structures')} />
  }

  // ── 행 편집 ──
  const patch = (key: string, values: Partial<Row>) => setRows((list) => list.map((r) => (r.key === key ? { ...r, ...values } : r)))
  const insertAfterSelection = (row: Row) => setRows((list) => {
    if (list.length >= MAX_ROWS) return list
    let at = -1
    list.forEach((r, i) => {
      if (selected.has(r.key)) at = i
    })
    const next = [...list]
    next.splice(at < 0 ? list.length : at + 1, 0, row)
    return next
  })
  const addLevel = () => {
    const last = [...rows].reverse().find((r) => r.kind === 'level')
    insertAfterSelection(last ? level(last.small_blind, last.big_blind, last.ante, last.duration_sec) : level(100, 200, 0, 1200))
  }
  const addBreak = () => insertAfterSelection(breakRow(600))
  const move = (index: number, delta: number) => setRows((list) => {
    const target = index + delta
    if (target < 0 || target >= list.length) return list
    const next = [...list]
    ;[next[index], next[target]] = [next[target], next[index]]
    return next
  })
  const moveTo = (fromKey: string, toKey: string) => setRows((list) => {
    const fromIndex = list.findIndex((r) => r.key === fromKey)
    const toIndex = list.findIndex((r) => r.key === toKey)
    if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return list
    const next = [...list]
    const [item] = next.splice(fromIndex, 1)
    next.splice(toIndex, 0, item)
    return next
  })
  /** 레벨 번호를 직접 고치면 그 번호 자리로 옮긴다 */
  const renumber = (key: string, n: number) => setRows((list) => {
    const item = list.find((r) => r.key === key)
    if (!item) return list
    const rest = list.filter((r) => r.key !== key)
    const levels = rest.filter((r) => r.kind === 'level' && r.is_enabled)
    const target = Math.max(1, Math.min(levels.length + 1, Math.round(n)))
    const before = levels[target - 1]
    const at = before ? rest.indexOf(before) : rest.length
    const next = [...rest]
    next.splice(at, 0, item)
    return next
  })
  const duplicate = (key: string) => setRows((list) => {
    if (list.length >= MAX_ROWS) return list
    const index = list.findIndex((r) => r.key === key)
    const next = [...list]
    next.splice(index + 1, 0, { ...list[index], key: newKey() })
    return next
  })
  const remove = (key: string) => {
    setRows((list) => list.filter((r) => r.key !== key))
    setSelected((s) => {
      const next = new Set(s)
      next.delete(key)
      return next
    })
  }
  const toggleSelect = (key: string) => setSelected((s) => {
    const next = new Set(s)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    return next
  })
  const allSelected = rows.length > 0 && rows.every((r) => selected.has(r.key))
  /** 선택한 행이 있으면 그 행들, 없으면 조건에 맞는 모든 행 */
  const targets = (kind?: Row['kind']) => (r: Row) => (selected.size > 0 ? selected.has(r.key) : true) && (!kind || r.kind === kind)

  // ── 저장 ──
  const save = () => run(async () => {
    if (meta.name.trim() === '') throw userError('스트럭쳐 이름을 입력해 주세요.')
    if (summary.levels === 0) throw userError('사용하는 레벨이 하나 이상 있어야 합니다.')
    if (firstError) throw userError(`레벨 입력을 확인해 주세요: ${firstError}`)
    // 그 사이 지워진 영상은 지정을 풀고 저장한다 (영상 목록을 읽었을 때만 판단한다)
    const known = videoList.data ? new Set(videoList.data.map((v) => v.id)) : null
    const input = {
      ...meta,
      name: meta.name.trim(),
      levels: rows.map(({ key: _key, ...r }) => ({ ...r, video_id: r.kind === 'break' && r.video_id && (!known || known.has(r.video_id)) ? r.video_id : null })),
    }
    const id = await saveStructure(isNew ? null : structureId, input)
    setSaved(signature(meta, rows))
    if (isNew) {
      feedback.ok('스트럭쳐를 저장했습니다.')
      leaving.current = true
      navigate(`/store/structures/${id}`, { replace: true })
      return
    }
    await q.reload()
    // 클락은 스트럭쳐의 사본을 갖고 있다. 아직 시작하지 않은 게임에는 바로 반영할 수 있게 묻는다.
    const using = unwrap(await staff().from('tournaments').select('id').eq('structure_id', id).is('archived_at', null)) as { id: string }[]
    const ids = new Set(using.map((t) => t.id))
    const waiting = feed.clocks.filter((c) => ids.has(c.tournament_id) && c.status === 'scheduled')
    const started = feed.clocks.filter((c) => ids.has(c.tournament_id) && c.status !== 'scheduled').length
    if (waiting.length === 0) {
      feedback.ok(started > 0 ? '저장했습니다. 진행 중인 게임에는 토너먼트 설정의 “고친 스트럭쳐 다시 적용”으로 반영할 수 있습니다.' : '저장했습니다.')
      return
    }
    const sure = await feedback.confirm({
      title: '시작 전인 게임에도 반영할까요?',
      body: `이 스트럭쳐를 쓰는 게임 중 아직 시작하지 않은 클락이 ${waiting.length}개 있습니다. 지금 고친 내용을 반영합니다.${started > 0 ? ' (진행 중인 게임은 바뀌지 않습니다. 토너먼트 설정에서 따로 적용할 수 있습니다.)' : ''}`,
      confirmLabel: '반영',
    })
    if (sure) {
      const failed = await applyStructure(waiting.map((c) => c.id), id)
      await feed.refresh()
      if (failed > 0) throw userError(`클락 ${failed}개에 반영하지 못했습니다.`)
      feedback.ok('저장하고 시작 전 게임에 반영했습니다.')
    } else feedback.ok('저장했습니다.')
  })

  const selectedCount = selected.size
  const cell = 'px-1.5 py-1 align-middle'

  return (
    <div className="space-y-4 pb-24">
      <div className="flex flex-wrap items-center gap-3">
        <Link to="/store/structures" className="text-sm text-ink-300 hover:text-white">‹ 스트럭쳐 관리</Link>
        <h1 className="min-w-0 flex-1 truncate text-xl font-bold text-white">{isNew ? '새 스트럭쳐' : meta.name || '스트럭쳐'}</h1>
      </div>

      <Card className="grid gap-4 p-5 sm:grid-cols-2">
        {isNew && (
          <Field label="바탕으로 쓸 스트럭쳐" hint="저장해 둔 스트럭쳐나 템플릿에서 시작할 수 있습니다." className="sm:col-span-2">
            <Select value={from} onChange={(e) => setParams(e.target.value ? { from: e.target.value } : {}, { replace: true })}>
              <option value="">빈 스트럭쳐에서 시작</option>
              {(others.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}{s.is_template ? ' (템플릿)' : ''}</option>)}
            </Select>
          </Field>
        )}
        <Field label="스트럭쳐 이름">
          <Input value={meta.name} maxLength={60} onChange={(e) => setMeta({ ...meta, name: e.target.value })} placeholder="예: 메인 이벤트 30분" name="structure_name" />
        </Field>
        <Field label="마지막 레벨이 끝난 뒤">
          <Select value={meta.after_last} onChange={(e) => setMeta({ ...meta, after_last: e.target.value as Meta['after_last'] })}>
            <option value="hold">마지막 레벨을 유지 (시간 00:00 에서 멈춤)</option>
            <option value="repeat">마지막 레벨을 반복</option>
            <option value="finish">토너먼트를 자동 종료</option>
          </Select>
        </Field>
        <Field label="설명 (선택)" className="sm:col-span-2">
          <Textarea value={meta.description} maxLength={500} onChange={(e) => setMeta({ ...meta, description: e.target.value })} className="min-h-14" />
        </Field>
        <Toggle checked={meta.auto_advance} onChange={(v) => setMeta({ ...meta, auto_advance: v })} label="자동 레벨 진행" hint="레벨 시간이 끝나면 다음 레벨로 넘어갑니다. 끄면 운영자가 “다음 레벨”을 누를 때까지 기다립니다." />
        <Toggle checked={meta.allow_manual} onChange={(v) => setMeta({ ...meta, allow_manual: v })} label="수동 레벨 변경 허용" hint="조작 화면의 이전·다음·레벨 이동 버튼을 쓸 수 있습니다." />
        <Toggle checked={meta.is_default} onChange={(v) => setMeta({ ...meta, is_default: v })} label="기본 스트럭쳐로 지정" hint="새 토너먼트를 만들 때 먼저 선택됩니다." />
        <Toggle checked={meta.is_template} onChange={(v) => setMeta({ ...meta, is_template: v })} label="템플릿으로 표시" hint="새 스트럭쳐의 바탕으로 쓰기 좋게 목록에 표시합니다." />
      </Card>

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-ink-700 px-3 py-2.5">
          <Button size="sm" variant="primary" onClick={addLevel} disabled={rows.length >= MAX_ROWS} data-testid="add-level">+ 레벨</Button>
          <Button size="sm" onClick={addBreak} disabled={rows.length >= MAX_ROWS} data-testid="add-break">+ 브레이크</Button>
          <span className="mx-1 hidden h-5 w-px bg-ink-600 sm:block" />
          <Button size="sm" onClick={() => setDialog('duration')}>시간 일괄 설정</Button>
          <Button size="sm" onClick={() => setDialog('scale')}>블라인드 배율</Button>
          <Button size="sm" onClick={() => setDialog('breaks')}>브레이크 자동 배치</Button>
          {selectedCount > 0 && (
            <>
              <span className="mx-1 hidden h-5 w-px bg-ink-600 sm:block" />
              <span className="text-xs text-gold-300">{selectedCount}개 선택</span>
              <Button size="sm" onClick={() => setRows((list) => list.map((r) => (selected.has(r.key) ? { ...r, is_enabled: !list.filter((x) => selected.has(x.key)).every((x) => x.is_enabled) } : r)))}>사용 / 미사용</Button>
              <Button size="sm" onClick={() => setRows((list) => (list.length + selectedCount > MAX_ROWS ? list : [...list, ...list.filter((r) => selected.has(r.key)).map((r) => ({ ...r, key: newKey() }))]))}>끝에 복사</Button>
              <Button size="sm" variant="danger" onClick={() => { setRows((list) => list.filter((r) => !selected.has(r.key))); setSelected(new Set()) }}>삭제</Button>
              <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>선택 해제</Button>
            </>
          )}
        </div>
        <p className="border-b border-ink-700 px-3 py-1.5 text-xs text-ink-400">
          행을 선택하면 “+ 레벨 / + 브레이크”가 선택한 행 바로 아래에 들어가고, 일괄 기능이 선택한 행에만 적용됩니다.
        </p>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[960px] border-collapse text-sm" data-testid="level-table">
            <thead className="bg-ink-850 text-xs text-ink-300">
              <tr>
                <th className="w-9 px-1.5 py-2">
                  <input type="checkbox" className="size-4 accent-gold-400" aria-label="모두 선택" checked={allSelected} onChange={() => setSelected(allSelected ? new Set() : new Set(rows.map((r) => r.key)))} />
                </th>
                <th className="w-[4.5rem] px-1.5 py-2 text-left font-medium">순서</th>
                <th className="w-20 px-1.5 py-2 text-left font-medium">LEVEL</th>
                <th className="min-w-28 px-1.5 py-2 text-right font-medium">SB</th>
                <th className="min-w-28 px-1.5 py-2 text-right font-medium">BB</th>
                <th className="min-w-28 px-1.5 py-2 text-right font-medium">ANTE</th>
                <th className="w-20 px-1.5 py-2 text-right font-medium">시간(분)</th>
                <th className="min-w-36 px-1.5 py-2 text-left font-medium">설명</th>
                <th className="w-12 px-1.5 py-2 font-medium">사용</th>
                <th className="w-28 px-1.5 py-2" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r, index) => {
                const isBreak = r.kind === 'break'
                const n = numbers.get(r.key)
                const error = errors[index]
                return (
                  <tr
                    key={r.key}
                    draggable={dragKey === r.key}
                    onDragStart={(e) => {
                      e.dataTransfer.effectAllowed = 'move'
                      e.dataTransfer.setData('text/plain', r.key)
                    }}
                    onDragOver={(e) => {
                      if (!dragKey) return
                      e.preventDefault()
                      setOverKey(r.key)
                    }}
                    onDrop={(e) => {
                      e.preventDefault()
                      if (dragKey) moveTo(dragKey, r.key)
                      setDragKey(null)
                      setOverKey(null)
                    }}
                    onDragEnd={() => {
                      setDragKey(null)
                      setOverKey(null)
                    }}
                    className={cx(
                      'border-t border-ink-700',
                      isBreak ? 'bg-sky-500/10' : 'bg-ink-900',
                      !r.is_enabled && 'opacity-45',
                      selected.has(r.key) && 'outline outline-1 -outline-offset-1 outline-gold-400/60',
                      overKey === r.key && dragKey !== r.key && 'border-t-2 border-t-gold-400',
                    )}
                    data-testid={isBreak ? 'row-break' : 'row-level'}
                  >
                    <td className={cx(cell, 'text-center')}>
                      <input type="checkbox" className="size-4 accent-gold-400" aria-label={`${index + 1}번째 행 선택`} checked={selected.has(r.key)} onChange={() => toggleSelect(r.key)} />
                    </td>
                    <td className={cell}>
                      <div className="flex items-center gap-0.5">
                        <span
                          role="button"
                          tabIndex={-1}
                          aria-label="끌어서 순서 바꾸기"
                          title="끌어서 순서 바꾸기"
                          onMouseDown={() => setDragKey(r.key)}
                          onMouseUp={() => setDragKey(null)}
                          className="cursor-grab px-1 text-ink-400 select-none hover:text-white"
                        >
                          ⠿
                        </span>
                        <button type="button" aria-label="위로" disabled={index === 0} onClick={() => move(index, -1)} className="rounded px-1 text-ink-300 hover:bg-ink-700 disabled:opacity-25">↑</button>
                        <button type="button" aria-label="아래로" disabled={index === rows.length - 1} onClick={() => move(index, 1)} className="rounded px-1 text-ink-300 hover:bg-ink-700 disabled:opacity-25">↓</button>
                      </div>
                    </td>
                    <td className={cell}>
                      {isBreak && <span className="font-num font-semibold text-sky-300">BREAK</span>}
                      {!isBreak && n === undefined && <span className="text-ink-400" title="사용하지 않는 레벨">—</span>}
                      {!isBreak && n !== undefined && (
                        <input
                          type="text"
                          inputMode="numeric"
                          aria-label="레벨 번호 (바꾸면 그 순서로 이동)"
                          title="번호를 바꾸면 그 순서로 이동합니다"
                          key={`n:${r.key}:${n}`}
                          defaultValue={n}
                          onFocus={(e) => e.target.select()}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                          }}
                          onBlur={(e) => {
                            const next = Number(e.target.value.replace(/[^0-9]/g, ''))
                            if (Number.isInteger(next) && next >= 1 && next !== n) renumber(r.key, next)
                            else e.target.value = String(n)
                          }}
                          className="h-9 w-14 rounded-lg border-2 border-ink-600 bg-ink-900 px-2 text-center font-num text-sm font-semibold text-gold-300 focus:border-gold-400 focus:outline-none"
                        />
                      )}
                    </td>
                    {isBreak ? (
                      <td className={cell} colSpan={3}>
                        {videos.length > 0 || r.video_id ? (
                          <select
                            value={r.video_id && videos.some((v) => v.id === r.video_id) ? r.video_id : ''}
                            onChange={(e) => patch(r.key, { video_id: e.target.value || null })}
                            aria-label="이 브레이크에 틀 영상"
                            title="이 브레이크에만 다른 영상을 틀 때 고릅니다"
                            className="h-9 w-full min-w-40 rounded-lg border-2 border-ink-600 bg-ink-900 px-2 text-sm text-sky-100 focus:border-gold-400 focus:outline-none"
                            data-testid="break-video-select"
                          >
                            <option value="">영상: 게임 설정 따름</option>
                            {videos.map((v) => <option key={v.id} value={v.id}>{v.title}{v.is_enabled ? '' : ' (사용 안 함)'}</option>)}
                          </select>
                        ) : (
                          <span className="block text-center text-xs text-sky-200/70">브레이크</span>
                        )}
                      </td>
                    ) : (
                      <>
                        <td className={cell}><NumCell value={r.small_blind} max={100000000000} label="SMALL BLIND" onCommit={(v) => patch(r.key, { small_blind: v })} /></td>
                        <td className={cell}><NumCell value={r.big_blind} max={100000000000} label="BIG BLIND" onCommit={(v) => patch(r.key, { big_blind: v })} className={error && r.big_blind <= 0 ? 'border-red-400' : undefined} /></td>
                        <td className={cell}><NumCell value={r.ante} max={100000000000} label="ANTE" onCommit={(v) => patch(r.key, { ante: v })} /></td>
                      </>
                    )}
                    <td className={cell}>
                      <NumCell
                        value={r.duration_sec / 60}
                        max={1440}
                        decimals={2}
                        label="시간(분)"
                        onCommit={(v) => patch(r.key, { duration_sec: Math.round(v * 60) })}
                        className={error && (r.duration_sec < MIN_SEC || r.duration_sec > MAX_SEC) ? 'border-red-400' : undefined}
                      />
                    </td>
                    <td className={cell}>
                      <input
                        type="text"
                        value={r.note}
                        maxLength={120}
                        aria-label="설명"
                        placeholder={isBreak ? '예: 컬러업' : ''}
                        onChange={(e) => patch(r.key, { note: e.target.value })}
                        className="h-9 w-full min-w-24 rounded-lg border-2 border-ink-600 bg-ink-900 px-2 text-sm text-white placeholder:text-ink-500 focus:border-gold-400 focus:outline-none"
                      />
                    </td>
                    <td className={cx(cell, 'text-center')}>
                      <input type="checkbox" className="size-4 accent-gold-400" aria-label="사용" checked={r.is_enabled} onChange={(e) => patch(r.key, { is_enabled: e.target.checked })} />
                    </td>
                    <td className={cell}>
                      <div className="flex justify-end gap-1">
                        <button type="button" onClick={() => duplicate(r.key)} disabled={rows.length >= MAX_ROWS} className="rounded-lg border-2 border-ink-600 px-2 py-1 text-xs whitespace-nowrap text-ink-200 hover:bg-ink-700 disabled:opacity-30">복사</button>
                        <button type="button" onClick={() => remove(r.key)} aria-label={`${index + 1}번째 행 삭제`} className="rounded-md border border-red-500/40 px-2 py-1 text-xs whitespace-nowrap text-red-300 hover:bg-red-500/15">삭제</button>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {rows.length === 0 && <p className="px-4 py-8 text-center text-sm text-ink-400">“+ 레벨”을 눌러 첫 레벨을 추가해 주세요.</p>}
      </Card>

      {/* 아래에 고정된 저장 줄 */}
      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-ink-700 bg-ink-950/95 backdrop-blur lg:left-[232px]">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3 px-4 py-3 sm:px-6">
          <p className="min-w-0 flex-1 font-num text-sm text-ink-100" data-testid="structure-summary">
            레벨 {summary.levels}개 · 브레이크 {summary.breaks}회 · 전체 {formatDuration(summary.total)}
            {firstError && <span className="ml-3 text-red-300">{firstError}</span>}
            {!firstError && summary.levels === 0 && <span className="ml-3 text-red-300">사용하는 레벨이 없습니다</span>}
          </p>
          {dirty && <span className="text-xs text-amber-300">저장하지 않은 변경이 있습니다</span>}
          <Button variant="primary" busy={busy} disabled={!dirty || !valid} onClick={() => void save()} data-testid="structure-save">저장</Button>
        </div>
      </div>

      {dialog === 'duration' && (
        <BulkDialog
          title="레벨 시간 일괄 설정"
          label="레벨 시간 (분)"
          initial="20"
          note={selectedCount > 0 ? `선택한 ${selectedCount}개 행에 적용합니다 (브레이크 포함).` : '모든 레벨에 적용합니다 (브레이크는 그대로).'}
          onClose={() => setDialog(null)}
          onApply={(minutes) => {
            const sec = Math.round(minutes * 60)
            if (sec < MIN_SEC || sec > MAX_SEC) return '10초~24시간 사이로 입력해 주세요.'
            setRows((list) => list.map((r) => (targets(selectedCount > 0 ? undefined : 'level')(r) ? { ...r, duration_sec: sec } : r)))
            return null
          }}
        />
      )}
      {dialog === 'scale' && (
        <BulkDialog
          title="블라인드 배율"
          label="배율 (예: 2 = 두 배, 0.5 = 절반)"
          initial="2"
          note={`${selectedCount > 0 ? `선택한 레벨` : '모든 레벨'}의 SB · BB · ANTE 에 곱한 뒤 쓰기 좋은 단위로 맞춥니다.`}
          onClose={() => setDialog(null)}
          onApply={(factor) => {
            if (factor <= 0 || factor > 1000) return '0 보다 크고 1000 이하인 값을 입력해 주세요.'
            setRows((list) => list.map((r) => (targets('level')(r) ? {
              ...r, small_blind: niceRound(r.small_blind * factor), big_blind: niceRound(r.big_blind * factor), ante: niceRound(r.ante * factor),
            } : r)))
            return null
          }}
        />
      )}
      {dialog === 'breaks' && (
        <AutoBreaks
          onClose={() => setDialog(null)}
          onApply={(every, sec, limit) => setRows((list) => {
            const levels = list.filter((r) => r.kind === 'level')
            const next: Row[] = []
            let count = 0
            let placed = 0
            levels.forEach((r, i) => {
              next.push(r)
              if (r.is_enabled) count += 1
              const isLast = i === levels.length - 1
              if (r.is_enabled && count % every === 0 && !isLast && (limit === 0 || placed < limit) && next.length < MAX_ROWS) {
                next.push(breakRow(sec))
                placed += 1
              }
            })
            return next
          })}
        />
      )}
      <p className="text-xs text-ink-400">매장 {store.name} 의 스트럭쳐입니다. 다른 매장에서는 보이지 않습니다.</p>
    </div>
  )
}

function BulkDialog({ title, label, initial, note, onClose, onApply }: {
  title: string
  label: string
  initial: string
  note: string
  onClose(): void
  /** 오류 문구를 돌려주면 창을 닫지 않는다 */
  onApply(value: number): string | null
}) {
  const [text, setText] = useState(initial)
  const [error, setError] = useState<string | null>(null)
  const apply = () => {
    const value = Number(text)
    const problem = text.trim() === '' || !Number.isFinite(value) ? '숫자를 입력해 주세요.' : onApply(value)
    if (problem) setError(problem)
    else onClose()
  }
  return (
    <Modal title={title} onClose={onClose} footer={<><Button onClick={onClose}>취소</Button><Button variant="primary" onClick={apply}>적용</Button></>}>
      <form onSubmit={(e) => { e.preventDefault(); apply() }}>
        <Field label={label} hint={note} error={error}>
          <Input type="number" inputMode="decimal" step="any" value={text} onChange={(e) => setText(e.target.value)} autoFocus />
        </Field>
      </form>
    </Modal>
  )
}

function AutoBreaks({ onClose, onApply }: { onClose(): void; onApply(every: number, sec: number, limit: number): void }) {
  const [every, setEvery] = useState('4')
  const [minutes, setMinutes] = useState('10')
  const [limit, setLimit] = useState('0')
  const [error, setError] = useState<string | null>(null)
  const apply = () => {
    const e = Number(every)
    const sec = Math.round(Number(minutes) * 60)
    const l = Number(limit)
    if (!Number.isInteger(e) || e < 1 || e > 100) return setError('반복 주기는 1~100 사이의 정수로 입력해 주세요.')
    if (!Number.isFinite(sec) || sec < MIN_SEC || sec > MAX_SEC) return setError('브레이크 시간은 10초~24시간 사이로 입력해 주세요.')
    if (!Number.isInteger(l) || l < 0 || l > 100) return setError('횟수 제한은 0~100 사이의 정수로 입력해 주세요.')
    onApply(e, sec, l)
    onClose()
  }
  return (
    <Modal title="브레이크 자동 배치" onClose={onClose} footer={<><Button onClick={onClose}>취소</Button><Button variant="primary" onClick={apply}>배치</Button></>}>
      <p className="text-sm text-ink-300">지금 있는 브레이크를 모두 지우고, 정한 주기마다 새로 넣습니다. 넣은 뒤에도 하나씩 고치거나 옮길 수 있습니다.</p>
      <div className="mt-4 grid grid-cols-3 gap-3">
        <Field label="몇 레벨마다"><Input type="number" inputMode="numeric" min={1} value={every} onChange={(e) => setEvery(e.target.value)} autoFocus /></Field>
        <Field label="브레이크 (분)"><Input type="number" inputMode="decimal" min={1} value={minutes} onChange={(e) => setMinutes(e.target.value)} /></Field>
        <Field label="횟수 제한" hint="0 = 제한 없음"><Input type="number" inputMode="numeric" min={0} value={limit} onChange={(e) => setLimit(e.target.value)} /></Field>
      </div>
      {error && <p role="alert" className="mt-3 text-sm text-red-300">{error}</p>}
    </Modal>
  )
}
