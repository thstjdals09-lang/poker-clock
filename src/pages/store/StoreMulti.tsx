// 운영자용 멀티 클락: 고른 클락마다 창을 하나씩 연다 (한 화면을 나눠 쓰지 않는다).
// 창은 클락만 보이는 화면이라 TV·모니터로 끌어다 놓고 전체 화면으로 쓴다. 조작은 이 목록이나 조작 창에서 한다.
// 고른 클락과 열 수는 주소에 담겨 새로 고쳐도 유지되고, 창 자리까지 이름을 붙여 저장해 둘 수 있다.
import { CloseIcon } from '../../components/icons'
import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router'
import { useIsOperator, useMyStore } from '../../auth/AuthProvider'
import { ClockRow } from '../../components/ClockRow'
import { QuickControls } from '../../components/ClockControls'
import { BlockedNote, WINDOW_HINT, WindowState, useClockWindows, type WindowItem } from '../../components/ClockWindows'
import { StatusBadge } from '../../components/status'
import { Button, Card, EmptyState, ErrorNote, Field, Input, Loading, Modal, PageHeader, Select, useAction, useFeedback } from '../../components/ui'
import { useQuery, useStatuses } from '../../data/hooks'
import { loadLayouts, type LayoutConfig, type LayoutRow } from '../../data/store-api'
import { clockTitle, type ClockData } from '../../data/types'
import { unwrap, userError } from '../../lib/api'
import { parseIdList } from '../../lib/ids'
import { staff } from '../../lib/supabase'
import { MAX_WINDOWS as MAX, controlUrl, openWindow, packRect, sanitizeRect, screenArea, viewUrl, windowName, type Rect } from '../../lib/windows'
import { useStoreData } from './StoreLayout'

/** 창에 띄울 주소. 비공개·숨김 게임은 전용 열쇠가 있어야 클락 화면이 열린다. */
const itemOf = (clock: ClockData): WindowItem => ({
  id: clock.id,
  url: viewUrl(clock.id, (!clock.is_public || clock.is_hidden === true) && clock.display_key ? clock.display_key : ''),
})

const layoutNote = (config: LayoutConfig): string => {
  const placed = Object.keys(config.pos).length
  return `클락 ${config.ids.length}개 · ${config.cols > 0 ? `${config.cols}열` : '자동 배치'}${placed > 0 ? ` · 창 자리 ${placed}개 기억` : ''}`
}

function Picker({ clocks, selected, onClose, onApply }: { clocks: ClockData[]; selected: string[]; onClose(): void; onApply(ids: string[]): void }) {
  const statuses = useStatuses(clocks)
  const operator = useIsOperator()
  const [picked, setPicked] = useState<string[]>(selected)
  const toggle = (id: string) => setPicked((list) => (list.includes(id) ? list.filter((x) => x !== id) : list.length >= MAX ? list : [...list, id]))
  const live = clocks.filter((c) => ['running', 'break', 'paused'].includes(statuses.get(c.id) ?? '')).map((c) => c.id)
  return (
    <Modal
      title="창으로 띄울 클락 고르기"
      onClose={onClose}
      footer={<><Button onClick={onClose}>취소</Button><Button variant="primary" onClick={() => onApply(picked)} data-testid="multi-apply">적용 ({picked.length}개)</Button></>}
    >
      <div className="mb-3 flex flex-wrap gap-2">
        <Button size="sm" onClick={() => setPicked(clocks.slice(0, MAX).map((c) => c.id))}>모두 선택</Button>
        <Button size="sm" disabled={live.length === 0} onClick={() => setPicked(live.slice(0, MAX))}>진행 중인 것만</Button>
        <Button size="sm" variant="ghost" onClick={() => setPicked([])}>모두 해제</Button>
      </div>
      {clocks.length === 0 ? (
        <p className="text-sm text-ink-400">{operator ? '클락이 없습니다. 토너먼트를 먼저 만들어 주세요.' : '클락이 없습니다. 운영자가 토너먼트를 만들면 이곳에 나타납니다.'}</p>
      ) : (
        <ul className="divide-y divide-ink-700 rounded-xl border-2 border-ink-700">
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
      <p className="mt-2 text-xs text-ink-400">창은 한 번에 {MAX}개까지 열 수 있습니다.</p>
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
  const operator = useIsOperator()
  const feedback = useFeedback()
  const [name, setName] = useState('')
  const [run, busy] = useAction()

  const save = () => run(async () => {
    const trimmed = name.trim()
    if (trimmed === '') throw userError('레이아웃 이름을 입력해 주세요.')
    if (current.ids.length === 0) throw userError('먼저 창으로 띄울 클락을 골라 주세요.')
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
      {operator && <><form
        className="flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <Field label="지금 구성을 저장" hint={layoutNote(current)} className="min-w-0 flex-1">
          <Input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="예: 주말 메인 홀" name="layout_name" autoFocus />
        </Field>
        <Button type="submit" variant="primary" busy={busy} disabled={name.trim() === '' || current.ids.length === 0} className="mb-5" data-testid="layout-save">저장</Button>
      </form>
      <p className="text-xs text-ink-400">창을 TV·모니터에 놓아 둔 채로 저장하면 창 자리도 함께 기억합니다. 불러오면 그 자리에 창이 열립니다.</p></>}
      <p className={operator ? 'mt-4 mb-1.5 text-sm font-medium text-ink-100' : 'mb-1.5 text-sm font-medium text-ink-100'}>저장한 레이아웃</p>
      {layouts.length === 0 ? (
        <p className="text-sm text-ink-400">아직 없습니다.</p>
      ) : (
        <ul className="divide-y divide-ink-700 rounded-xl border-2 border-ink-700">
          {layouts.map((l) => (
            <li key={l.id} className="flex items-center gap-2 px-3 py-2" data-testid="layout-row">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm text-white">{l.name}</span>
                <span className="block text-xs text-ink-400">{layoutNote(l.config)}</span>
              </span>
              <Button size="sm" variant="primary" disabled={busy} onClick={() => onLoad(l)}>불러와서 열기</Button>
              {operator && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void remove(l)}>삭제</Button>}
            </li>
          ))}
        </ul>
      )}
    </Modal>
  )
}

const rectsOf = (pos: LayoutConfig['pos']): Record<string, Rect> => {
  const out: Record<string, Rect> = {}
  for (const [id, value] of Object.entries(pos)) {
    const rect = sanitizeRect(value)
    if (rect) out[id] = rect
  }
  return out
}

export default function StoreMulti() {
  const store = useMyStore()
  const feedback = useFeedback()
  const { feed, send } = useStoreData()
  const [params, setParams] = useSearchParams()
  const ids = useMemo(() => parseIdList(params.get('ids'), MAX), [params])
  const cols = Math.min(6, Math.max(0, Number(params.get('cols')) || 0))
  const [dialog, setDialog] = useState<'pick' | 'layouts' | null>(null)
  // 불러온 레이아웃의 창 자리. 창을 열 때 이 자리에 놓는다.
  const [saved, setSaved] = useState<Record<string, Rect>>({})
  const layouts = useQuery('multi-layouts', loadLayouts, { client: staff(), topic: `ops:${store.id}`, tables: ['multi_layouts'] })

  const shown = useMemo(() => ids.map((id) => feed.clocks.find((c) => c.id === id)).filter((c): c is ClockData => c !== undefined), [ids, feed.clocks])
  const items = useMemo(() => shown.map(itemOf), [shown])
  const win = useClockWindows(items, cols, saved)
  const missing = feed.status === 'ready' ? ids.length - shown.length : 0

  const update = (next: { ids?: string[]; cols?: number }) => {
    const nextIds = next.ids ?? ids
    const nextCols = next.cols ?? cols
    const p = new URLSearchParams()
    if (nextIds.length > 0) p.set('ids', nextIds.join(','))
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

  const remove = (id: string) => {
    win.closeOne(id)
    update({ ids: ids.filter((x) => x !== id) })
  }

  /** 조작 창: 메뉴 없이 조작 화면만 있는 좁은 창. 화면 오른쪽에 연다. */
  const openControl = (clock: ClockData) => {
    const area = screenArea()
    const w = Math.min(560, area.w)
    const opened = openWindow(windowName('ctl', clock.id), controlUrl(clock.id), { x: area.x + area.w - w, y: area.y, w, h: Math.min(940, area.h) })
    if (!opened) feedback.info('브라우저가 창을 막았습니다. 주소창의 팝업 차단 표시를 눌러 이 사이트의 팝업을 허용해 주세요.')
  }

  // 지금 구성: 열려 있는 창은 지금 자리, 닫혀 있는 창은 불러온 자리
  const current: LayoutConfig = {
    ids,
    cols,
    pos: Object.fromEntries(ids.flatMap((id) => {
      const rect = win.rectOf(id) ?? saved[id]
      return rect ? [[id, packRect(rect)]] : []
    })),
  }

  const load = (layout: LayoutRow) => {
    const positions = rectsOf(layout.config.pos)
    const list = layout.config.ids.map((id) => feed.clocks.find((c) => c.id === id)).filter((c): c is ClockData => c !== undefined)
    update({ ids: layout.config.ids, cols: layout.config.cols })
    setSaved(positions)
    setDialog(null)
    // 누른 김에 바로 연다 (브라우저는 누른 직후에만 창 열기를 허용한다)
    void win.launch(list.map(itemOf), layout.config.cols, positions)
    feedback.ok(`“${layout.name}” 레이아웃을 불러왔습니다.`)
  }

  if (feed.status === 'loading') return <Loading />
  if (feed.status === 'error') return <ErrorNote message={feed.error ?? '불러오지 못했습니다.'} onRetry={() => void feed.refresh()} />

  return (
    <div>
      <PageHeader
        title="멀티 클락"
        description="클락마다 창이 하나씩 열립니다. 여러 게임이나 TABLE A · B · C 를 각각의 TV·모니터에 띄울 때 씁니다."
        actions={
          <>
            <Select value={String(cols)} onChange={(e) => update({ cols: Number(e.target.value) })} aria-label="창을 나눠 놓을 열 수" className="w-32!">
              <option value="0">자동 배치</option>
              {[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n}열</option>)}
            </Select>
            <Button onClick={() => setDialog('pick')} data-testid="multi-pick">클락 고르기</Button>
            <Button onClick={() => setDialog('layouts')} data-testid="multi-layouts">레이아웃</Button>
          </>
        }
      />

      {shown.length === 0 ? (
        <EmptyState
          title="창으로 띄울 클락을 골라 주세요"
          description="고른 클락마다 창이 하나씩 열립니다. 창을 TV·모니터로 옮겨 놓고 전체 화면으로 쓰세요."
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Button variant="primary" onClick={() => setDialog('pick')}>클락 고르기</Button>
              {feed.clocks.length > 0 && <Button onClick={() => update({ ids: feed.clocks.slice(0, MAX).map((c) => c.id) })}>모든 클락 고르기</Button>}
              {(layouts.data?.length ?? 0) > 0 && <Button onClick={() => setDialog('layouts')}>저장한 레이아웃</Button>}
            </div>
          }
        />
      ) : (
        <>
          <BlockedNote count={win.blocked.length} onRetry={() => void win.launch(items, cols, saved, win.blocked)} />
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <Button variant="primary" onClick={() => void win.openAll()} data-testid="multi-open">창 {shown.length}개 열기</Button>
            <Button disabled={win.openCount === 0} onClick={win.arrange}>창 나란히 놓기</Button>
            <Button disabled={win.openCount === 0} onClick={win.closeAll} data-testid="multi-close">창 모두 닫기</Button>
            <span className="text-sm text-ink-300" data-testid="multi-count">열린 창 {win.openCount} / {shown.length}</span>
            {missing > 0 && <span className="text-xs text-amber-300">삭제·보관된 클락 {missing}개 제외</span>}
          </div>
          <Card className="overflow-hidden">
            <ul className="divide-y divide-ink-700">
              {shown.map((c, index) => {
                const open = win.isOpen(c.id)
                const title = clockTitle(c)
                return (
                  <li key={c.id} data-testid="multi-row">
                    <ClockRow
                      clock={c}
                      leading={
                        <div className="flex flex-none flex-col gap-1">
                          <button type="button" aria-label={`${title} 앞으로 옮기기`} disabled={index === 0} onClick={() => move(c.id, -1)} className="flex size-7 items-center justify-center rounded-lg border-2 border-ink-600 text-xs text-ink-100 hover:bg-ink-700 disabled:opacity-30">▲</button>
                          <button type="button" aria-label={`${title} 뒤로 옮기기`} disabled={index === shown.length - 1} onClick={() => move(c.id, 1)} className="flex size-7 items-center justify-center rounded-lg border-2 border-ink-600 text-xs text-ink-100 hover:bg-ink-700 disabled:opacity-30">▼</button>
                        </div>
                      }
                      trailing={
                        <div className="flex flex-wrap items-center justify-end gap-1.5">
                          <WindowState open={open} />
                          <QuickControls clock={c} send={send} />
                          <Button size="sm" variant={open ? 'secondary' : 'primary'} onClick={() => void win.openOne(c.id)} data-testid="window-open">{open ? '창 앞으로' : '창 열기'}</Button>
                          {open && <Button size="sm" onClick={() => win.closeOne(c.id)} data-testid="window-close">창 닫기</Button>}
                          <Button size="sm" onClick={() => openControl(c)} data-testid="window-control">조작 창</Button>
                          <Button size="sm" variant="ghost" aria-label={`${title} 목록에서 빼기`} title="목록에서 빼기" onClick={() => remove(c.id)}><CloseIcon /></Button>
                        </div>
                      }
                    />
                  </li>
                )
              })}
            </ul>
          </Card>
          <p className="mt-3 text-xs text-ink-400">
            {WINDOW_HINT} 창을 다른 모니터에 놓아 둔 자리는 “레이아웃”에 저장해 두면 다음에 그대로 열립니다 (브라우저가 창 관리 허락을 물으면 허용해 주세요).
          </p>
        </>
      )}

      {dialog === 'pick' && (
        <Picker
          clocks={feed.clocks}
          selected={ids}
          onClose={() => setDialog(null)}
          onApply={(next) => {
            // 이미 고른 것의 순서는 유지하고, 새로 고른 것은 뒤에 붙인다
            update({ ids: [...ids.filter((id) => next.includes(id)), ...next.filter((id) => !ids.includes(id))] })
            setDialog(null)
          }}
        />
      )}
      {dialog === 'layouts' && (
        <Layouts layouts={layouts.data ?? []} current={current} onClose={() => setDialog(null)} onLoad={load} onChanged={() => layouts.reload()} />
      )}
    </div>
  )
}
