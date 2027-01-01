// 토너먼트 만들기·설정.
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { useMyStore } from '../../auth/AuthProvider'
import { Badge, Button, Card, ErrorNote, Field, Input, Loading, PageHeader, Select, Textarea, Toggle, useAction, useFeedback } from '../../components/ui'
import { applyStructure } from '../../data/commands'
import { useQuery } from '../../data/hooks'
import {
  combineDateTime, formatDuration, loadStructures, loadTournament, removeImage, splitDateTime, uploadImage, type TournamentRow,
} from '../../data/store-api'
import { rpc, unwrap, userError } from '../../lib/api'
import { assetUrl, staff } from '../../lib/supabase'
import { useStoreData } from './StoreLayout'
import { DuplicateDialog } from './Tournaments'

interface Form {
  name: string
  description: string
  date: string
  time: string
  auto_start: boolean
  entries: string
  starting_chips: string
  structure_id: string
  is_public: boolean
  logo_path: string | null
}

const EMPTY: Form = {
  name: '', description: '', date: '', time: '', auto_start: false, entries: '', starting_chips: '', structure_id: '', is_public: true, logo_path: null,
}

function toForm(t: TournamentRow): Form {
  const { date, time } = splitDateTime(t.start_at)
  return {
    name: t.name,
    description: t.description,
    date: t.start_at ? date : t.event_date ?? '',
    time,
    auto_start: t.auto_start,
    entries: t.entries === null ? '' : String(t.entries),
    starting_chips: t.starting_chips === null ? '' : String(t.starting_chips),
    structure_id: t.structure_id ?? '',
    is_public: t.is_public,
    logo_path: t.logo_path,
  }
}

const optionalInt = (value: string, max: number): number | null | undefined => {
  if (value.trim() === '') return null
  const n = Number(value)
  return Number.isInteger(n) && n >= 0 && n <= max ? n : undefined
}

/** 이 토너먼트의 클락들: 이름(TABLE A·B·C) · 손님 화면 숨김 · 추가 · 삭제 */
function ClockList({ tournamentId }: { tournamentId: string }) {
  const { feed } = useStoreData()
  const feedback = useFeedback()
  const clocks = feed.clocks.filter((c) => c.tournament_id === tournamentId)
  const [label, setLabel] = useState('')
  const [run, busy] = useAction()

  const add = () => run(async () => {
    await rpc(staff(), 'add_clock', { p_tournament_id: tournamentId, p_label: label.trim() })
    setLabel('')
    await feed.refresh()
    feedback.ok('클락을 추가했습니다.')
  })
  const patch = (id: string, values: Record<string, unknown>) => run(async () => {
    unwrap(await staff().from('tournament_clocks').update(values).eq('id', id).select('id'))
    await feed.refresh()
  })
  const remove = (id: string, name: string) => run(async () => {
    const sure = await feedback.confirm({ title: `클락 “${name || '이름 없음'}” 을(를) 삭제할까요?`, body: '이 클락의 운영 기록도 함께 지워지며 되돌릴 수 없습니다.', confirmLabel: '삭제', danger: true })
    if (!sure) return
    unwrap(await staff().from('tournament_clocks').delete().eq('id', id).select('id'))
    await feed.refresh()
    feedback.ok('삭제했습니다.')
  })

  return (
    <Card className="p-5">
      <h2 className="text-base font-bold text-white">클락</h2>
      <p className="mt-1 text-sm text-ink-300">같은 게임을 여러 테이블에서 따로 진행할 때 클락을 추가하세요 (예: TABLE A, TABLE B). 각 클락은 시간을 따로 조작합니다.</p>
      <ul className="mt-3 divide-y divide-ink-700 rounded-lg border border-ink-700">
        {clocks.map((c) => (
          <li key={c.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5" data-testid="tournament-clock">
            <Input
              defaultValue={c.label}
              key={`${c.id}:${c.label}`}
              maxLength={40}
              placeholder="클락 이름 (예: TABLE A)"
              aria-label="클락 이름"
              className="h-9 min-w-0 flex-1 basis-40"
              onBlur={(e) => {
                const next = e.target.value.trim()
                if (next !== c.label) void patch(c.id, { label: next })
              }}
            />
            <Toggle checked={c.is_hidden === true} onChange={(v) => void patch(c.id, { is_hidden: v })} label="손님 화면에서 숨김" disabled={busy} />
            <Link to={`/store/clocks/${c.id}`}><Button size="sm">조작</Button></Link>
            <Button size="sm" variant="danger" disabled={busy || clocks.length <= 1} title={clocks.length <= 1 ? '마지막 클락은 지울 수 없습니다' : undefined} onClick={() => void remove(c.id, c.label)}>삭제</Button>
          </li>
        ))}
      </ul>
      <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); void add() }}>
        <Input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={40} placeholder="새 클락 이름 (예: TABLE B)" aria-label="새 클락 이름" className="max-w-xs" />
        <Button type="submit" busy={busy} disabled={clocks.length >= 24}>클락 추가</Button>
      </form>
    </Card>
  )
}

export default function TournamentEdit() {
  const { tournamentId = 'new' } = useParams()
  const isNew = tournamentId === 'new'
  const navigate = useNavigate()
  const store = useMyStore()
  const feedback = useFeedback()
  const { feed } = useStoreData()
  const q = useQuery(isNew ? null : `tournament:${tournamentId}`, () => loadTournament(tournamentId))
  const structures = useQuery('structures', loadStructures, { client: staff(), topic: `ops:${store.id}`, tables: ['structures'] })
  const [form, setForm] = useState<Form>(EMPTY)
  const [copying, setCopying] = useState(false)
  const [run, busy] = useAction()
  const fileRef = useRef<HTMLInputElement>(null)

  const loaded = q.data
  useEffect(() => {
    if (loaded) setForm(toForm(loaded))
  }, [loaded])

  // 새 게임은 기본 스트럭쳐를 미리 골라 둔다
  const defaultStructure = structures.data?.find((s) => s.is_default)?.id ?? structures.data?.[0]?.id ?? ''
  useEffect(() => {
    if (isNew && defaultStructure) setForm((f) => (f.structure_id === '' ? { ...f, structure_id: defaultStructure } : f))
  }, [isNew, defaultStructure])

  if (!isNew && q.loading && !loaded) return <Loading />
  if (!isNew && !loaded) {
    return <ErrorNote message={q.error ?? '토너먼트를 찾을 수 없습니다. 이미 삭제되었을 수 있습니다.'} onRetry={() => navigate('/store/tournaments')} />
  }

  const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }))
  const entries = optionalInt(form.entries, 100000)
  const chips = optionalInt(form.starting_chips, 100000000000)
  const startAt = combineDateTime(form.date, form.time)
  const valid = form.name.trim() !== '' && entries !== undefined && chips !== undefined
  const dirty = isNew || (loaded !== undefined && loaded !== null && JSON.stringify(toForm(loaded)) !== JSON.stringify(form))
  const clocks = isNew ? [] : feed.clocks.filter((c) => c.tournament_id === tournamentId)
  const selected = structures.data?.find((s) => s.id === form.structure_id)

  const pickLogo = async (file: File | undefined) => {
    if (!file) return
    await run(async () => {
      const path = await uploadImage(store.id, file, 'logo')
      // 저장 전까지는 이전 로고를 지우지 않는다
      set({ logo_path: path })
    })
    if (fileRef.current) fileRef.current.value = ''
  }

  const save = () => run(async () => {
    if (!valid) throw userError('입력한 값을 확인해 주세요.')
    const values = {
      name: form.name.trim(),
      description: form.description,
      logo_path: form.logo_path,
      event_date: form.date || null,
      start_at: startAt,
      auto_start: form.auto_start && startAt !== null,
      entries,
      starting_chips: chips,
      structure_id: form.structure_id || null,
      is_public: form.is_public,
    }
    if (isNew) {
      const res = await rpc<{ tournament_id: string; clock_id: string }>(staff(), 'create_tournament', { p: values })
      await feed.refresh()
      feedback.ok('토너먼트를 만들었습니다.')
      navigate(`/store/clocks/${res.clock_id}`, { replace: true })
      return
    }
    const before = loaded!
    const structureChanged = (before.structure_id ?? '') !== form.structure_id && form.structure_id !== ''
    if (structureChanged && clocks.some((c) => c.status !== 'scheduled')) {
      const sure = await feedback.confirm({
        title: '진행 중인 게임의 스트럭쳐를 바꿀까요?',
        body: '지금 레벨 번호와 지난 시간은 유지하고 블라인드와 레벨 시간만 새 스트럭쳐로 바뀝니다. 잘못 바꿨다면 조작 화면의 “방금 조작 되돌리기”로 복구할 수 있습니다.',
        confirmLabel: '바꾸기',
      })
      if (!sure) return
    }
    unwrap(await staff().from('tournaments').update(values).eq('id', before.id).select('id'))
    if (before.logo_path && before.logo_path !== form.logo_path) void removeImage(before.logo_path)
    let failed = 0
    if (structureChanged) {
      // 클락은 스트럭쳐의 사본을 갖고 있으므로 각 클락에 새 스트럭쳐를 적용한다
      failed = await applyStructure(clocks.map((c) => c.id), form.structure_id)
    }
    await Promise.all([q.reload(), feed.refresh()])
    if (failed > 0) throw userError(`저장했지만 클락 ${failed}개에는 스트럭쳐를 적용하지 못했습니다. “고친 스트럭쳐 다시 적용”을 눌러 주세요.`)
    feedback.ok('저장했습니다.')
  })

  const reapply = () => run(async () => {
    const sure = await feedback.confirm({
      title: '스트럭쳐를 다시 적용할까요?',
      body: '스트럭쳐 관리에서 고친 내용을 이 게임의 모든 클락에 반영합니다. 지금 레벨 번호와 지난 시간은 유지됩니다.',
      confirmLabel: '다시 적용',
    })
    if (!sure) return
    const failed = await applyStructure(clocks.map((c) => c.id), form.structure_id)
    await feed.refresh()
    if (failed > 0) throw userError(`클락 ${failed}개에 적용하지 못했습니다. 잠시 뒤 다시 시도해 주세요.`)
    feedback.ok('스트럭쳐를 다시 적용했습니다.')
  })

  const logoUrl = assetUrl('images', form.logo_path)

  return (
    <div className="space-y-5">
      <div>
        <Link to="/store/tournaments" className="text-sm text-ink-300 hover:text-white">‹ 토너먼트 관리</Link>
        <PageHeader
          title={isNew ? '새 토너먼트' : loaded!.name}
          description={isNew ? '게임 이름만 입력해도 됩니다. 나머지는 나중에 바꿀 수 있습니다.' : undefined}
          actions={!isNew && (
            <>
              {loaded!.archived_at && <Badge>보관됨</Badge>}
              <Button onClick={() => setCopying(true)}>복제</Button>
              {clocks[0] && <Link to={`/store/clocks/${clocks[0].id}`}><Button variant="primary">클락 실행</Button></Link>}
            </>
          )}
        />
      </div>

      <Card className="p-5">
        <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void save() }}>
          <Field label="게임 이름" className="sm:col-span-2">
            <Input value={form.name} maxLength={80} onChange={(e) => set({ name: e.target.value })} placeholder="예: MAIN EVENT" autoFocus={isNew} name="tournament_name" />
          </Field>
          <Field label="날짜">
            <Input type="date" value={form.date} onChange={(e) => set({ date: e.target.value, ...(e.target.value === '' ? { time: '', auto_start: false } : {}) })} />
          </Field>
          <Field label="시작 시간" hint={form.date === '' ? '날짜를 정하면 입력할 수 있습니다' : undefined}>
            <Input type="time" value={form.time} disabled={form.date === ''} onChange={(e) => set({ time: e.target.value, ...(e.target.value === '' ? { auto_start: false } : {}) })} />
          </Field>
          <div className="sm:col-span-2">
            <Toggle
              checked={form.auto_start && startAt !== null}
              disabled={startAt === null}
              onChange={(v) => set({ auto_start: v })}
              label="시작 시간에 자동으로 시작"
              hint={startAt === null ? '날짜와 시작 시간을 정하면 켤 수 있습니다.' : '켜 두면 그 시각에 클락이 스스로 시작합니다. 꺼 두면 운영자가 시작 버튼을 눌러야 합니다.'}
            />
          </div>
          <Field label="스트럭쳐" className="sm:col-span-2" hint={selected ? `레벨 ${selected.levels}개 · 브레이크 ${selected.breaks}회 · 전체 ${formatDuration(selected.total_sec)}` : undefined}>
            <div className="flex flex-wrap gap-2">
              <Select value={form.structure_id} onChange={(e) => set({ structure_id: e.target.value })} className="min-w-0 flex-1 basis-56" name="structure_id">
                {form.structure_id === '' && <option value="">스트럭쳐를 선택해 주세요</option>}
                {(structures.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}{s.is_default ? ' (기본)' : ''}</option>)}
              </Select>
              <Link to="/store/structures"><Button>스트럭쳐 관리</Button></Link>
              {!isNew && form.structure_id !== '' && (loaded!.structure_id ?? '') === form.structure_id && (
                <Button disabled={busy} onClick={() => void reapply()}>고친 스트럭쳐 다시 적용</Button>
              )}
            </div>
          </Field>
          <Field label="참가 인원 (선택)" error={entries === undefined ? '0 이상의 숫자로 입력해 주세요.' : null}>
            <Input type="number" inputMode="numeric" min={0} value={form.entries} onChange={(e) => set({ entries: e.target.value })} />
          </Field>
          <Field label="시작 칩 (선택)" error={chips === undefined ? '0 이상의 숫자로 입력해 주세요.' : null}>
            <Input type="number" inputMode="numeric" min={0} value={form.starting_chips} onChange={(e) => set({ starting_chips: e.target.value })} />
          </Field>
          <Field label="게임 설명 (선택)" className="sm:col-span-2">
            <Textarea value={form.description} maxLength={1000} onChange={(e) => set({ description: e.target.value })} />
          </Field>
          <div className="sm:col-span-2">
            <span className="mb-1.5 block text-sm font-medium text-ink-200">게임 로고 (선택)</span>
            <div className="flex flex-wrap items-center gap-3">
              {logoUrl ? <img src={logoUrl} alt="게임 로고" className="h-16 max-w-40 rounded-lg bg-ink-800 object-contain p-1" /> : (
                <span className="flex h-16 w-24 items-center justify-center rounded-lg border border-dashed border-ink-600 text-xs text-ink-400">없음</span>
              )}
              <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" onChange={(e) => void pickLogo(e.target.files?.[0])} />
              <Button disabled={busy} onClick={() => fileRef.current?.click()}>{logoUrl ? '바꾸기' : '이미지 올리기'}</Button>
              {logoUrl && <Button variant="ghost" disabled={busy} onClick={() => set({ logo_path: null })}>빼기</Button>}
              <span className="text-xs text-ink-400">PNG · JPG · WEBP · GIF, 5MB 이하. 클락 화면 왼쪽 위에 표시됩니다.</span>
            </div>
          </div>
          <div className="sm:col-span-2">
            <Toggle
              checked={form.is_public}
              onChange={(v) => set({ is_public: v })}
              label="손님 화면에 공개"
              hint="끄면 손님 화면의 목록에 나오지 않습니다. 매장 TV 에는 조작 화면의 전용 링크로 띄울 수 있습니다."
            />
          </div>
          <div className="flex justify-end gap-2 sm:col-span-2">
            {isNew && <Link to="/store/tournaments"><Button>취소</Button></Link>}
            <Button type="submit" variant="primary" busy={busy} disabled={!valid || !dirty} data-testid="tournament-save">
              {isNew ? '만들고 클락 열기' : '저장'}
            </Button>
          </div>
        </form>
      </Card>

      {!isNew && <ClockList tournamentId={tournamentId} />}
      {copying && loaded && <DuplicateDialog source={loaded} onClose={() => setCopying(false)} />}
    </div>
  )
}
