// 운영자용 멀티 클락: 우리 매장의 여러 클락을 한 화면에서 보고 바로 조작한다.
// 구성(어떤 클락·몇 열·무엇을 크게)은 주소에 담겨 새로 고쳐도 유지되고, 이름을 붙여 저장해 둘 수 있다.
import { AlertSoundButton } from '../../components/AlertSoundButton'
import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { useMyStore } from '../../auth/AuthProvider'
import { RequireRole } from '../../auth/RequireRole'
import { QuickControls, useClockSend } from '../../components/ClockControls'
import { MultiGrid, TileButton } from '../../components/MultiGrid'
import { LiveNote, StatusBadge } from '../../components/status'
import { Button, EmptyState, ErrorNote, Field, Input, Loading, Modal, Select, cx, useAction, useFeedback } from '../../components/ui'
import { useClockFeed, useQuery, useStatuses } from '../../data/hooks'
import { staffSource } from '../../data/sources'
import { loadLayouts, type LayoutConfig, type LayoutRow } from '../../data/store-api'
import { clockTitle, type ClockData } from '../../data/types'
import { unwrap, userError } from '../../lib/api'
import { parseIdList } from '../../lib/ids'
import { staff } from '../../lib/supabase'
import { useFullscreen, useIdle, useWakeLock } from '../../lib/tv'

const MAX = 24

function Picker({ clocks, selected, onClose, onApply }: { clocks: ClockData[]; selected: string[]; onClose(): void; onApply(ids: string[]): void }) {
  const statuses = useStatuses(clocks)
  const [picked, setPicked] = useState<string[]>(selected)
  const toggle = (id: string) => setPicked((list) => (list.includes(id) ? list.filter((x) => x !== id) : list.length >= MAX ? list : [...list, id]))
  const live = clocks.filter((c) => ['running', 'break', 'paused'].includes(statuses.get(c.id) ?? '')).map((c) => c.id)
  return (
    <Modal
      title="볼 클락 고르기"
      onClose={onClose}
      footer={<><Button onClick={onClose}>취소</Button><Button variant="primary" onClick={() => onApply(picked)} data-testid="multi-apply">적용 ({picked.length}개)</Button></>}
    >
      <div className="mb-3 flex flex-wrap gap-2">
        <Button size="sm" onClick={() => setPicked(clocks.slice(0, MAX).map((c) => c.id))}>모두 선택</Button>
        <Button size="sm" disabled={live.length === 0} onClick={() => setPicked(live.slice(0, MAX))}>진행 중인 것만</Button>
        <Button size="sm" variant="ghost" onClick={() => setPicked([])}>모두 해제</Button>
      </div>
      {clocks.length === 0 ? (
        <p className="text-sm text-ink-400">클락이 없습니다. 토너먼트를 먼저 만들어 주세요.</p>
      ) : (
        <ul className="divide-y divide-ink-700 rounded-lg border border-ink-700">
          {clocks.map((c) => (
            <li key={c.id}>
              <label className="flex cursor-pointer items-center gap-3 px-3 py-2.5 hover:bg-ink-800">
                <input type="checkbox" className="size-5 accent-gold-400" checked={picked.includes(c.id)} onChange={() => toggle(c.id)} />
                <span className="min-w-0 flex-1 truncate text-sm text-white">{clockTitle(c)}</span>
                <StatusBadge status={statuses.get(c.id) ?? 'scheduled'} />
              </label>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-2 text-xs text-ink-400">한 화면에 {MAX}개까지 볼 수 있습니다.</p>
    </Modal>
  )
}

function Layouts({ layouts, current, onClose, onLoad, onChanged }: {
  layouts: LayoutRow[]
  current: LayoutConfig
  onClose(): void
  onLoad(layout: LayoutRow): void
  onChanged(): Promise<void>
}) {
  const store = useMyStore()
  const feedback = useFeedback()
  const [name, setName] = useState('')
  const [run, busy] = useAction()

  const save = () => run(async () => {
    const trimmed = name.trim()
    if (trimmed === '') throw userError('레이아웃 이름을 입력해 주세요.')
    if (current.ids.length === 0) throw userError('먼저 볼 클락을 골라 주세요.')
    const same = layouts.find((l) => l.name === trimmed)
    if (same) {
      const sure = await feedback.confirm({ title: `“${trimmed}” 을(를) 지금 구성으로 바꿀까요?`, body: '같은 이름의 레이아웃이 이미 있습니다.', confirmLabel: '바꾸기' })
      if (!sure) return
      unwrap(await staff().from('multi_layouts').update({ config: current }).eq('id', same.id).select('id'))
    } else {
      unwrap(await staff().from('multi_layouts').insert({ store_id: store.id, name: trimmed, config: current }).select('id'))
    }
    await onChanged()
    setName('')
    feedback.ok('레이아웃을 저장했습니다.')
  })

  const remove = (layout: LayoutRow) => run(async () => {
    const sure = await feedback.confirm({ title: `“${layout.name}” 레이아웃을 삭제할까요?`, confirmLabel: '삭제', danger: true })
    if (!sure) return
    unwrap(await staff().from('multi_layouts').delete().eq('id', layout.id).select('id'))
    await onChanged()
    feedback.ok('삭제했습니다.')
  })

  return (
    <Modal title="레이아웃" onClose={onClose} footer={<Button onClick={onClose}>닫기</Button>}>
      <form
        className="flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <Field label="지금 구성을 저장" hint={`클락 ${current.ids.length}개 · ${current.cols > 0 ? `${current.cols}열` : '자동 배치'}`} className="min-w-0 flex-1">
          <Input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="예: 주말 메인 홀" name="layout_name" autoFocus />
        </Field>
        <Button type="submit" variant="primary" busy={busy} disabled={name.trim() === '' || current.ids.length === 0} className="mb-5" data-testid="layout-save">저장</Button>
      </form>
      <p className="mt-4 mb-1.5 text-sm font-medium text-ink-100">저장한 레이아웃</p>
      {layouts.length === 0 ? (
        <p className="text-sm text-ink-400">아직 없습니다.</p>
      ) : (
        <ul className="divide-y divide-ink-700 rounded-lg border border-ink-700">
          {layouts.map((l) => (
            <li key={l.id} className="flex items-center gap-2 px-3 py-2" data-testid="layout-row">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm text-white">{l.name}</span>
                <span className="block text-xs text-ink-400">클락 {l.config.ids.length}개 · {l.config.cols > 0 ? `${l.config.cols}열` : '자동 배치'}</span>
              </span>
              <Button size="sm" variant="primary" disabled={busy} onClick={() => onLoad(l)}>불러오기</Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => void remove(l)}>삭제</Button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  )
}

function Screen() {
  const store = useMyStore()
  const feedback = useFeedback()
  const [params, setParams] = useSearchParams()
  const ids = useMemo(() => parseIdList(params.get('ids'), MAX), [params])
  const big = useMemo(() => parseIdList(params.get('big'), MAX), [params])
  const cols = Math.min(6, Math.max(0, Number(params.get('cols')) || 0))
  const [dialog, setDialog] = useState<'pick' | 'layouts' | null>(null)
  const fullscreen = useFullscreen()
  const idle = useIdle(3500)
  useWakeLock(ids.length > 0)

  const feed = useClockFeed(`staff-multi:${store.id}`, () => staffSource(store.id))
  const send = useClockSend(feed)
  const layouts = useQuery('multi-layouts', loadLayouts, { client: staff(), topic: `ops:${store.id}`, tables: ['multi_layouts'] })

  const shown = useMemo(() => ids.map((id) => feed.clocks.find((c) => c.id === id)).filter((c): c is ClockData => c !== undefined), [ids, feed.clocks])
  const missing = feed.status === 'ready' ? ids.length - shown.length : 0

  const update = (next: Partial<LayoutConfig>) => {
    const nextIds = next.ids ?? ids
    const nextBig = (next.big ?? big).filter((id) => nextIds.includes(id))
    const nextCols = next.cols ?? cols
    const p = new URLSearchParams()
    if (nextIds.length > 0) p.set('ids', nextIds.join(','))
    if (nextBig.length > 0) p.set('big', nextBig.join(','))
    if (nextCols > 0) p.set('cols', String(nextCols))
    setParams(p, { replace: true })
  }

  const move = (id: string, delta: number) => {
    const index = ids.indexOf(id)
    const target = index + delta
    if (index < 0 || target < 0 || target >= ids.length) return
    const next = [...ids]
    ;[next[index], next[target]] = [next[target], next[index]]
    update({ ids: next })
  }

  /** 손님·TV 용 주소: 조작 버튼이 없는 화면. 비공개·숨김 클락은 전용 열쇠를 함께 넣는다. */
  const copyGuestLink = async () => {
    if (shown.length === 0) return
    const p = new URLSearchParams()
    p.set('ids', shown.map((c) => c.id).join(','))
    const keep = big.filter((id) => shown.some((c) => c.id === id))
    if (keep.length > 0) p.set('big', keep.join(','))
    if (cols > 0) p.set('cols', String(cols))
    const keyed = shown.filter((c) => (!c.is_public || c.is_hidden) && c.display_key)
    if (keyed.length > 0) p.set('k', keyed.map((c) => `${c.id}:${c.display_key}`).join(','))
    p.set('tv', '1')
    const url = `${location.origin}${location.pathname}#/multi?${p.toString().replaceAll('%2C', ',').replaceAll('%3A', ':')}`
    try {
      await navigator.clipboard.writeText(url)
      feedback.ok(keyed.length > 0 ? 'TV 용 주소를 복사했습니다. 비공개 게임의 열쇠가 들어 있으니 매장 TV 에만 쓰세요.' : 'TV 용 주소를 복사했습니다.')
    } catch {
      feedback.info('복사하지 못했습니다. 브라우저의 클립보드 권한을 확인해 주세요.')
    }
  }

  const bare = fullscreen.active
  const chromeHidden = bare && idle
  const barButton = 'rounded-md px-2.5 py-1.5 text-sm font-medium text-ink-100 hover:bg-ink-700'

  return (
    <div className={cx('fixed inset-0 flex flex-col bg-black', chromeHidden && 'cursor-hidden')}>
      <div
        className={cx(
          'flex flex-wrap items-center gap-2 border-b border-ink-700 bg-ink-950 px-2 py-1.5',
          bare && 'absolute inset-x-0 top-0 z-20 transition-opacity duration-300',
          chromeHidden && 'pointer-events-none opacity-0',
        )}
      >
        <Link to="/store/clocks" className={barButton}>‹ 클락 실행</Link>
        <span className="text-sm font-semibold text-white">멀티 클락</span>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {missing > 0 && <span className="text-xs text-amber-300">삭제·보관된 클락 {missing}개 제외</span>}
          <LiveNote live={feed.live || feed.status !== 'ready'} error={feed.status === 'ready' ? feed.error : null} />
          <Select value={String(cols)} onChange={(e) => update({ cols: Number(e.target.value) })} aria-label="열 수" className="h-8! w-32!">
            <option value="0">자동 배치</option>
            {[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n}열</option>)}
          </Select>
          <Button size="sm" onClick={() => setDialog('pick')} data-testid="multi-pick">클락 고르기</Button>
          <Button size="sm" onClick={() => setDialog('layouts')} data-testid="multi-layouts">레이아웃</Button>
          <Button size="sm" disabled={shown.length === 0} onClick={() => void copyGuestLink()}>TV 용 주소 복사</Button>
          <AlertSoundButton className="rounded-lg border border-ink-600 bg-ink-800 px-3 py-1.5 text-sm font-medium whitespace-nowrap text-ink-100 hover:bg-ink-700" />
          {fullscreen.supported && <Button size="sm" onClick={fullscreen.toggle}>{fullscreen.active ? '전체 화면 끝내기' : '전체 화면'}</Button>}
        </div>
      </div>

      <div className="min-h-0 flex-1">
        {feed.status === 'loading' ? (
          <Loading />
        ) : feed.status === 'error' ? (
          <div className="mx-auto max-w-md px-4 py-24"><ErrorNote message={feed.error ?? '불러오지 못했습니다.'} onRetry={() => void feed.refresh()} /></div>
        ) : shown.length === 0 ? (
          <div className="mx-auto max-w-xl px-4 py-16">
            <EmptyState
              title="한 화면에 볼 클락을 골라 주세요"
              description="여러 게임이나 TABLE A · B · C 를 나란히 놓고 보면서 바로 조작할 수 있습니다."
              action={
                <div className="flex flex-wrap justify-center gap-2">
                  <Button variant="primary" onClick={() => setDialog('pick')}>클락 고르기</Button>
                  {feed.clocks.length > 0 && <Button onClick={() => update({ ids: feed.clocks.slice(0, MAX).map((c) => c.id) })}>모든 클락 보기</Button>}
                  {(layouts.data?.length ?? 0) > 0 && <Button onClick={() => setDialog('layouts')}>저장한 레이아웃</Button>}
                </div>
              }
            />
          </div>
        ) : (
          <MultiGrid
            clocks={shown}
            columns={cols}
            big={big}
            showOverlay={!chromeHidden}
            bar={(clock) => (
              <>
                <div className="flex items-center gap-1">
                  <TileButton label="앞으로 옮기기" onClick={() => move(clock.id, -1)}>‹</TileButton>
                  <TileButton label="뒤로 옮기기" onClick={() => move(clock.id, 1)}>›</TileButton>
                  <TileButton label={big.includes(clock.id) ? '작게' : '크게'} onClick={() => update({ big: big.includes(clock.id) ? big.filter((x) => x !== clock.id) : [...big, clock.id] })}>
                    {big.includes(clock.id) ? '−' : '+'}
                  </TileButton>
                  <TileButton label="이 화면에서 숨기기" onClick={() => update({ ids: ids.filter((x) => x !== clock.id) })}>✕</TileButton>
                  <Link to={`/store/clocks/${clock.id}`} title="조작 화면 열기" aria-label={`${clockTitle(clock)} 조작 화면 열기`} className="flex h-8 items-center rounded-md border border-ink-600 px-2.5 text-xs font-semibold text-ink-100 hover:bg-ink-700">
                    조작 화면
                  </Link>
                </div>
                <QuickControls clock={clock} send={send} />
              </>
            )}
          />
        )}
      </div>

      {dialog === 'pick' && (
        <Picker
          clocks={feed.clocks}
          selected={ids}
          onClose={() => setDialog(null)}
          onApply={(next) => {
            // 이미 보던 것의 순서는 유지하고, 새로 고른 것은 뒤에 붙인다
            update({ ids: [...ids.filter((id) => next.includes(id)), ...next.filter((id) => !ids.includes(id))] })
            setDialog(null)
          }}
        />
      )}
      {dialog === 'layouts' && (
        <Layouts
          layouts={layouts.data ?? []}
          current={{ ids, cols, big }}
          onClose={() => setDialog(null)}
          onLoad={(layout) => {
            update(layout.config)
            setDialog(null)
            feedback.ok(`“${layout.name}” 레이아웃을 불러왔습니다.`)
          }}
          onChanged={() => layouts.reload()}
        />
      )}
    </div>
  )
}

export default function StoreMulti() {
  return (
    <RequireRole role="store_operator">
      <Screen />
    </RequireRole>
  )
}
