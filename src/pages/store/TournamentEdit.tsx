// 토너먼트 만들기·설정.
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { useMyStore } from '../../auth/AuthProvider'
import { Badge, Button, Card, ErrorNote, Field, Input, Loading, PageHeader, Select, Textarea, Toggle, cx, useAction, useFeedback } from '../../components/ui'
import { applyStructure } from '../../data/commands'
import { useQuery } from '../../data/hooks'
import { PRIZE_LABEL_MAX, cleanLabel, labelLength, payoutPreset, placeLabel, sanitizeLabels, sanitizePayouts, trimLabel } from '../../engine/prize'
import {
  combineDateTime, formatDuration, loadDesigns, loadStructures, loadTournament, removeImage, splitDateTime, uploadImage,
  type DesignRow, type TournamentRow,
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
  design_id: string
  is_public: boolean
  logo_path: string | null
  reg_close_level: string
  reg_close_after_break: boolean
  buy_in: string
  prize_unit: string
  guarantee: string
  addon_chips: string
  addon_price: string
  /** 입상 상금을 넣는 방법: 직접 적기(text) · 비율로 계산(pct) */
  prize_mode: 'text' | 'pct'
  /** 직접 적은 등수별 상금, 1등부터 */
  prize_labels: string[]
  /** 입상 비율(%), 1등부터 */
  payouts: string[]
  /** 매주 반복할 요일 (0=일 … 6=토) */
  repeat_days: number[]
}

const WEEKDAY_NAMES = ['일', '월', '화', '수', '목', '금', '토']

const EMPTY: Form = {
  name: '', description: '', date: '', time: '', auto_start: false, entries: '', starting_chips: '', structure_id: '', design_id: '',
  is_public: true, logo_path: null, reg_close_level: '', reg_close_after_break: false,
  buy_in: '', prize_unit: '', guarantee: '', addon_chips: '', addon_price: '', prize_mode: 'text', prize_labels: [], payouts: [], repeat_days: [],
}

const numText = (v: number | null): string => (v === null ? '' : String(v))

function toForm(t: TournamentRow): Form {
  const { date, time } = splitDateTime(t.start_at)
  const labels = sanitizeLabels(t.prize_labels)
  const payouts = sanitizePayouts(t.payouts).map(String)
  return {
    name: t.name,
    description: t.description,
    date: t.start_at ? date : t.event_date ?? '',
    time,
    auto_start: t.auto_start,
    entries: t.entries === null ? '' : String(t.entries),
    starting_chips: t.starting_chips === null ? '' : String(t.starting_chips),
    structure_id: t.structure_id ?? '',
    design_id: t.design_id ?? '',
    is_public: t.is_public,
    logo_path: t.logo_path,
    reg_close_level: t.reg_close_level === null ? '' : String(t.reg_close_level),
    reg_close_after_break: t.reg_close_after_break,
    buy_in: numText(t.buy_in),
    prize_unit: t.prize_unit ?? '',
    guarantee: numText(t.guarantee),
    addon_chips: numText(t.addon_chips),
    addon_price: numText(t.addon_price),
    // 직접 적은 상금이 있으면 그쪽이 쓰인다. 둘 다 없으면 직접 적기부터 보여 준다
    prize_mode: labels.length > 0 || payouts.length === 0 ? 'text' : 'pct',
    prize_labels: labels,
    payouts,
    repeat_days: Array.isArray(t.repeat_days) ? [...t.repeat_days].sort() : [],
  }
}

const optionalInt = (value: string, max: number): number | null | undefined => {
  if (value.trim() === '') return null
  const n = Number(value)
  return Number.isInteger(n) && n >= 0 && n <= max ? n : undefined
}

/** 이 토너먼트의 클락들: 이름(TABLE A·B·C) · 손님 화면 숨김 · 추가 · 삭제 */
function ClockList({ tournamentId, designs }: { tournamentId: string; designs: DesignRow[] }) {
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
      <ul className="mt-3 divide-y divide-ink-700 rounded-xl border-2 border-ink-700">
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
            {(designs.length > 0 || c.design_id) && (
              <Select
                value={c.design_id ?? ''}
                disabled={busy}
                onChange={(e) => void patch(c.id, { design_id: e.target.value || null })}
                aria-label="이 클락의 디자인"
                title="이 클락만 다른 디자인으로 보여 줄 때 고릅니다"
                className="h-9! w-44!"
                data-testid="clock-design"
              >
                <option value="">디자인: 게임 설정 따름</option>
                {designs.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </Select>
            )}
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
  const designs = useQuery('designs', loadDesigns, { client: staff(), topic: `ops:${store.id}`, tables: ['designs'] })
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
  // 반복으로 만들어진 게임은 다시 반복의 원본이 되지 않는다
  const isChild = !isNew && !!loaded?.repeat_source_id
  const entries = optionalInt(form.entries, 100000)
  const chips = optionalInt(form.starting_chips, 100000000000)
  const startAt = combineDateTime(form.date, form.time)
  const regLevel = optionalInt(form.reg_close_level, 200)
  const regValid = regLevel !== undefined && regLevel !== 0
  const MONEY_MAX = 1_000_000_000_000
  const buyIn = optionalInt(form.buy_in, MONEY_MAX)
  const guarantee = optionalInt(form.guarantee, MONEY_MAX * 1000)
  const addonChips = optionalInt(form.addon_chips, 100000000000)
  const addonPrice = optionalInt(form.addon_price, MONEY_MAX)
  const payoutValues = form.payouts.map((p) => Number(p))
  const payoutSum = payoutValues.reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0)
  const payoutsValid = payoutValues.every((p) => Number.isFinite(p) && p > 0 && p <= 100) && payoutSum <= 100.0001
  const textMode = form.prize_mode === 'text'
  const labelValues = form.prize_labels.map(trimLabel)
  const labelsValid = labelValues.every((x) => x !== '' && labelLength(x) <= PRIZE_LABEL_MAX)
  const placeCount = textMode ? form.prize_labels.length : form.payouts.length
  /** 입상 인원을 고른다: 상금 글자는 적어 둔 값을 남기고 자리만 맞춘다. 비율은 10명까지 기본 비율로 채운다 */
  const setPlaces = (n: number) => {
    const resize = (list: string[]) => [...list, ...Array<string>(Math.max(0, n - list.length)).fill('')].slice(0, n)
    if (textMode) set({ prize_labels: resize(form.prize_labels) })
    else set({ payouts: n === 0 ? [] : n <= 10 ? payoutPreset(n).map(String) : resize(form.payouts) })
  }
  /** 자리 추가·빼기: 넣어 둔 값은 건드리지 않고 마지막 자리만 붙이거나 뺀다 */
  const addPlace = () => (textMode ? set({ prize_labels: [...form.prize_labels, ''] }) : set({ payouts: [...form.payouts, ''] }))
  const dropPlace = () => (textMode ? set({ prize_labels: form.prize_labels.slice(0, -1) }) : set({ payouts: form.payouts.slice(0, -1) }))
  // 고른 방법에 자리가 없으면 다른 방법으로 넣어 둔 값이 그대로 쓰인다 (방법 버튼만 눌러 보고 저장해도 지워지지 않는다)
  const otherInUse = placeCount === 0 && (textMode ? form.payouts.length > 0 : form.prize_labels.length > 0)
  // 이미 입력한 탈락 수보다 엔트리를 적게 고칠 수는 없다
  const bustsNow = isNew ? 0 : loaded?.busts ?? 0
  const entriesTooFew = typeof entries === 'number' ? entries < bustsNow : entries === null && bustsNow > 0
  const prizeValid = buyIn !== undefined && guarantee !== undefined && addonChips !== undefined && addonPrice !== undefined && (textMode ? labelsValid : payoutsValid)
  const valid = form.name.trim() !== '' && entries !== undefined && !entriesTooFew && chips !== undefined && regValid && prizeValid
  const dirty = isNew || (loaded !== undefined && loaded !== null && JSON.stringify(toForm(loaded)) !== JSON.stringify(form))
  const clocks = isNew ? [] : feed.clocks.filter((c) => c.tournament_id === tournamentId)
  const selected = structures.data?.find((s) => s.id === form.structure_id)
  const hasOwnDesign = !isNew && loaded!.design_config !== null && typeof loaded!.design_config === 'object'
  const storeDesign = designs.data?.find((d) => d.id === store.default_design_id)
  // 이 게임의 클락 어디에도 그 레벨이 없으면 알려 준다 (클락에는 스트럭쳐 사본이 들어 있다)
  const regMissing = typeof regLevel === 'number' && regLevel > 0 && clocks.length > 0
    && !clocks.some((c) => c.timeline.some((seg) => seg.k === 'L' && seg.n === regLevel))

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
      // 엔트리는 조작 화면의 +1 버튼으로도 바뀐다. 여기서 고치지 않았으면 보내지 않아 그 사이의 변화를 덮어쓰지 않는다
      ...(isNew || form.entries !== toForm(loaded!).entries ? { entries } : {}),
      starting_chips: chips,
      buy_in: buyIn ?? null,
      prize_unit: form.prize_unit.trim(),
      guarantee: guarantee ?? null,
      addon_chips: addonChips ?? null,
      addon_price: addonPrice ?? null,
      // 고른 방법에 자리를 넣었으면 그 값을 저장하고 다른 방법의 값은 비운다.
      // 자리가 없으면 그 방법의 값만 비우고, 다른 방법으로 저장해 둔 값은 건드리지 않는다
      ...(textMode
        ? (labelValues.length > 0 ? { prize_labels: labelValues, payouts: [] } : { prize_labels: [] })
        : (payoutValues.length > 0 ? { payouts: payoutValues, prize_labels: [] } : { payouts: [] })),
      structure_id: form.structure_id || null,
      design_id: form.design_id || null,
      is_public: form.is_public,
      reg_close_level: regLevel ?? null,
      reg_close_after_break: form.reg_close_after_break && regLevel !== null,
    }
    // 매주 반복: 요일을 적어 두고, 앞으로 7일 안의 빠진 날짜 게임을 바로 만든다
    const repeats = isChild ? [] : form.repeat_days
    // 게임 만들기가 실패해도 저장은 끝난 것이다. 빠진 날짜는 운영 화면을 다시 열 때 만들어진다
    const materialize = async () => {
      if (repeats.length > 0) await rpc<number>(staff(), 'repeat_materialize').catch(() => 0)
    }
    if (isNew) {
      const res = await rpc<{ tournament_id: string; clock_id: string }>(staff(), 'create_tournament', { p: values })
      if (repeats.length > 0) {
        unwrap(await staff().from('tournaments').update({ repeat_days: repeats }).eq('id', res.tournament_id).select('id'))
        await materialize()
      }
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
    unwrap(await staff().from('tournaments').update(isChild ? values : { ...values, repeat_days: repeats }).eq('id', before.id).select('id'))
    await materialize()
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
          <div className="sm:col-span-2" data-testid="repeat-field">
            <span className="mb-1.5 block text-sm font-medium text-ink-200">매주 반복 (선택)</span>
            {isChild ? (
              <p className="text-sm text-ink-300">
                반복 게임으로 만들어진 게임입니다. 요일은 <Link to={`/store/tournaments/${loaded!.repeat_source_id}`} className="font-semibold text-gold-300 underline underline-offset-2">원본 게임</Link>에서 바꿉니다.
              </p>
            ) : (
              <>
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="반복할 요일">
                  {WEEKDAY_NAMES.map((name, day) => {
                    const on = form.repeat_days.includes(day)
                    return (
                      <button
                        key={day}
                        type="button"
                        aria-pressed={on}
                        aria-label={`${name}요일`}
                        onClick={() => set({ repeat_days: on ? form.repeat_days.filter((d) => d !== day) : [...form.repeat_days, day].sort() })}
                        className={cx('oh-wobble-2 size-10 border-2 text-sm font-extrabold', on ? 'border-[color:var(--line)] bg-gold-400 text-night shadow-[2px_2px_0_0_var(--line)]' : 'border-[color:var(--line-soft)] text-ink-200 hover:bg-ink-800')}
                      >
                        {name}
                      </button>
                    )
                  })}
                </div>
                <p className="mt-1.5 text-xs text-ink-400">
                  {form.repeat_days.length === 0
                    ? '요일을 고르면 같은 설정의 게임이 그 요일마다 자동으로 만들어집니다 (앞으로 7일치, 엔트리는 비운 채로).'
                    : `매주 ${form.repeat_days.map((d) => WEEKDAY_NAMES[d]).join('·')}요일${form.time ? ` ${form.time}` : ''}에 같은 설정의 게임이 만들어집니다. 쉬는 날의 게임은 지우면 다시 만들어지지 않습니다.`}
                </p>
              </>
            )}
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
          <Field
            label="화면 디자인"
            className="sm:col-span-2"
            hint={hasOwnDesign
              ? '이 게임에는 전용 디자인이 저장돼 있어 그 디자인이 먼저 쓰입니다.'
              : form.design_id === '' ? `지금 매장 기본 디자인: ${storeDesign ? storeDesign.name : '없음 (클래식 포커 템플릿)'}` : undefined}
          >
            <div className="flex flex-wrap gap-2">
              <Select value={form.design_id} onChange={(e) => set({ design_id: e.target.value })} className="min-w-0 flex-1 basis-56" name="design_id">
                <option value="">매장 기본 디자인</option>
                {(designs.data ?? []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </Select>
              <Link to="/store/designs"><Button>디자인 관리</Button></Link>
              {!isNew && (dirty ? (
                <Button disabled title="바꾼 내용을 먼저 저장해 주세요">{hasOwnDesign ? '전용 디자인 고치기' : '이 게임 전용 디자인 만들기'}</Button>
              ) : (
                <Link to={`/store/tournaments/${tournamentId}/design`}><Button data-testid="own-design">{hasOwnDesign ? '전용 디자인 고치기' : '이 게임 전용 디자인 만들기'}</Button></Link>
              ))}
            </div>
          </Field>
          <Field
            label="엔트리 (선택)"
            error={entries === undefined ? '0 이상의 숫자로 입력해 주세요.' : entriesTooFew ? `이미 탈락 ${bustsNow}명을 입력했습니다. 그보다 적게 고칠 수 없습니다.` : null}
            hint="지금까지 참가한 수입니다. 게임 중에는 조작 화면의 +1 버튼으로 올립니다."
          >
            <Input type="number" inputMode="numeric" min={0} name="entries" value={form.entries} onChange={(e) => set({ entries: e.target.value })} />
          </Field>
          <Field label="시작 칩 (선택)" error={chips === undefined ? '0 이상의 숫자로 입력해 주세요.' : null}>
            <Input type="number" inputMode="numeric" min={0} value={form.starting_chips} onChange={(e) => set({ starting_chips: e.target.value })} />
          </Field>
          <Field
            label="레지 마감 레벨 (선택)"
            error={!regValid ? '1 이상의 레벨 번호로 입력해 주세요.' : null}
            hint={regMissing
              ? `지금 스트럭쳐에는 LEVEL ${regLevel} 이 없어 클락에 표시되지 않습니다.`
              : '이 레벨이 끝날 때 레지가 마감됩니다. 클락과 목록에 마감까지 남은 시간이 나옵니다. 비워 두면 표시하지 않습니다.'}
          >
            <Input type="number" inputMode="numeric" min={1} max={200} placeholder="예: 8" name="reg_close_level" value={form.reg_close_level} onChange={(e) => set({ reg_close_level: e.target.value })} />
          </Field>
          <div className="self-end pb-1">
            <Toggle
              checked={form.reg_close_after_break}
              onChange={(v) => set({ reg_close_after_break: v })}
              label="바로 뒤 브레이크가 끝날 때까지 받기"
              hint="마감 레벨 다음이 브레이크이면 브레이크 종료 시점에 마감합니다."
            />
          </div>
          <fieldset className="rounded-2xl border-2 border-ink-700 p-4 sm:col-span-2" data-testid="prize-fields">
            <legend className="px-1.5 text-sm font-bold text-white">프라이즈 (선택)</legend>
            <p className="mb-3 text-xs text-ink-300">바이인이나 개런티를 넣으면 클락과 손님 화면에 프라이즈 풀이 나오고, 개런티에 모자라면 모자라는 비율이 오버레이(%)로 표시됩니다. 등수별 상금은 아래 “입상 상금”에 적습니다. 비워 두면 아무것도 나오지 않습니다.</p>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <Field label="바이인" error={buyIn === undefined ? '0 이상의 숫자로 입력해 주세요.' : null} hint="엔트리 하나가 프라이즈에 보태는 금액">
                <Input type="number" inputMode="numeric" min={0} name="buy_in" value={form.buy_in} onChange={(e) => set({ buy_in: e.target.value })} />
              </Field>
              <Field label="개런티 (GTD)" error={guarantee === undefined ? '0 이상의 숫자로 입력해 주세요.' : null} hint="모인 금액이 적어도 이만큼은 지급">
                <Input type="number" inputMode="numeric" min={0} name="guarantee" value={form.guarantee} onChange={(e) => set({ guarantee: e.target.value })} />
              </Field>
              <Field label="단위" hint="금액 뒤에 붙는 글자 (예: P, 포인트, 만원)">
                <Input name="prize_unit" maxLength={8} value={form.prize_unit} onChange={(e) => set({ prize_unit: e.target.value })} placeholder="없음" />
              </Field>
              <Field label="애드온 칩" error={addonChips === undefined ? '0 이상의 숫자로 입력해 주세요.' : null} hint="애드온 한 번에 받는 칩">
                <Input type="number" inputMode="numeric" min={0} name="addon_chips" value={form.addon_chips} onChange={(e) => set({ addon_chips: e.target.value })} />
              </Field>
              <Field label="애드온 금액" error={addonPrice === undefined ? '0 이상의 숫자로 입력해 주세요.' : null} hint="애드온 한 번이 프라이즈에 보태는 금액">
                <Input type="number" inputMode="numeric" min={0} name="addon_price" value={form.addon_price} onChange={(e) => set({ addon_price: e.target.value })} />
              </Field>
            </div>
            <div className="mt-4" data-testid="prize-places">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium text-ink-200">입상 상금</span>
                <div className="flex gap-1.5" role="group" aria-label="상금 넣는 방법">
                  <Button size="sm" variant={textMode ? 'primary' : 'secondary'} aria-pressed={textMode} onClick={() => set({ prize_mode: 'text' })} data-testid="prize-mode-text">직접 적기</Button>
                  <Button size="sm" variant={textMode ? 'secondary' : 'primary'} aria-pressed={!textMode} onClick={() => set({ prize_mode: 'pct' })} data-testid="prize-mode-pct">비율로 계산</Button>
                </div>
                <Select aria-label="입상 인원" name="payout_places" className="w-auto!" value={String(placeCount)} onChange={(e) => setPlaces(Number(e.target.value))}>
                  <option value="0">정하지 않음</option>
                  {Array.from({ length: Math.max(10, placeCount) }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}명 입상</option>)}
                </Select>
                {placeCount > 0 && <Button size="sm" disabled={placeCount >= 50} onClick={addPlace}>자리 추가</Button>}
                {!textMode && form.payouts.length > 0 && (
                  <span className={cx('text-xs font-semibold', !payoutsValid ? 'text-red-300' : Math.abs(payoutSum - 100) < 0.0001 ? 'text-emerald-300' : 'text-amber-300')} data-testid="payout-sum">
                    합계 {Number(payoutSum.toFixed(2))}%{payoutSum > 100.0001 ? ' — 100%를 넘을 수 없습니다' : Math.abs(payoutSum - 100) < 0.0001 ? '' : ' — 100%가 아닙니다'}
                  </span>
                )}
                {textMode && form.prize_labels.length > 0 && !labelsValid && <span className="text-xs font-semibold text-red-300" data-testid="prize-label-error">비어 있는 등수가 있습니다</span>}
              </div>
              <p className="mb-2 text-xs text-ink-300">
                {textMode
                  ? `등수마다 상금을 적으면 클락과 손님 화면에 그대로 나옵니다 (예: 300만, 티켓 10장. ${PRIZE_LABEL_MAX}자까지).`
                  : '프라이즈 풀을 비율대로 나눈 금액이 나옵니다. 엔트리가 늘면 금액도 함께 늘어납니다.'}
                {' '}게임이 시작되고 탈락을 세면 클락에는 아직 정해지지 않은 등수만 남습니다: 7등이 나오면 1~6등. 레지 마감 레벨을 정해 두면 마감 전에는 줄이지 않습니다.
              </p>
              {otherInUse && (
                <p className="mb-2 text-xs font-semibold text-amber-300" data-testid="prize-other-note">
                  {textMode
                    ? '지금은 비율로 계산한 금액이 나옵니다. 여기에 상금을 적어 저장하면 적은 글자로 바뀝니다.'
                    : '지금은 직접 적은 상금이 나옵니다. 여기에 비율을 넣어 저장하면 계산한 금액으로 바뀝니다.'}
                </p>
              )}
              {textMode && form.prize_labels.length > 0 && (
                <ol className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {form.prize_labels.map((label, i) => (
                    <li key={i} className="flex items-center gap-1.5">
                      <span className="w-9 flex-none text-right font-num text-xs font-semibold text-ink-300">{placeLabel(i + 1)}</span>
                      <Input
                        maxLength={PRIZE_LABEL_MAX} aria-label={`${i + 1}등 상금`} placeholder="상금"
                        aria-invalid={trimLabel(label) === ''}
                        value={label}
                        onChange={(e) => set({ prize_labels: form.prize_labels.map((x, j) => (j === i ? cleanLabel(e.target.value) : x)) })}
                      />
                    </li>
                  ))}
                </ol>
              )}
              {!textMode && form.payouts.length > 0 && (
                <ol className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                  {form.payouts.map((pct, i) => (
                    <li key={i} className="flex items-center gap-1.5">
                      <span className="w-9 flex-none text-right font-num text-xs font-semibold text-ink-300">{placeLabel(i + 1)}</span>
                      <Input
                        type="number" inputMode="decimal" min={0} max={100} step="0.1" aria-label={`${i + 1}등 비율(%)`}
                        aria-invalid={!(Number(pct) > 0 && Number(pct) <= 100)}
                        value={pct}
                        onChange={(e) => set({ payouts: form.payouts.map((x, j) => (j === i ? e.target.value : x)) })}
                      />
                      <span className="flex-none text-xs text-ink-300">%</span>
                    </li>
                  ))}
                </ol>
              )}
              {placeCount > 0 && (
                <div className="mt-2 flex justify-end">
                  <Button size="sm" variant="ghost" onClick={dropPlace}>마지막 자리 빼기</Button>
                </div>
              )}
            </div>
          </fieldset>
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

      {!isNew && <ClockList tournamentId={tournamentId} designs={designs.data ?? []} />}
      {copying && loaded && <DuplicateDialog source={loaded} onClose={() => setCopying(false)} />}
    </div>
  )
}
