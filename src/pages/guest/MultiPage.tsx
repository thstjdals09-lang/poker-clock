// 손님 멀티뷰: 고른 게임마다 창을 하나씩 연다 (한 화면을 나눠 쓰지 않는다).
// 고른 게임은 주소에 담긴다. 주소를 그대로 즐겨찾기하거나 다른 사람에게 보낼 수 있다.
//   /multi?ids=a,b,c&cols=2&k=id:열쇠
import { useEffect, useMemo, useState } from 'react'
import { useLocation, useSearchParams } from 'react-router'
import { ClockRow } from '../../components/ClockRow'
import { BlockedNote, WINDOW_HINT, WindowState, useClockWindows, type WindowItem } from '../../components/ClockWindows'
import { LiveNote, StatusBadge } from '../../components/status'
import { Button, Card, EmptyState, Loading, Modal, PageHeader, Select } from '../../components/ui'
import { useClockFeed, useStatuses } from '../../data/hooks'
import { clocksSource, lobbySource } from '../../data/sources'
import { clockTitle } from '../../data/types'
import { parseIdList, parseKeyMap } from '../../lib/ids'
import { MAX_WINDOWS as MAX, viewUrl } from '../../lib/windows'

const LAST_KEY = 'pc-multi-last'

function readLast(): string {
  try {
    return localStorage.getItem(LAST_KEY) ?? ''
  } catch {
    return ''
  }
}

/** 창으로 띄울 게임 고르기 */
function Picker({ selected, onClose, onApply }: { selected: string[]; onClose(): void; onApply(ids: string[]): void }) {
  const feed = useClockFeed('multi-picker', lobbySource)
  const statuses = useStatuses(feed.clocks)
  const [picked, setPicked] = useState<string[]>(selected)
  const stores = feed.extra?.stores ?? []
  const toggle = (id: string) =>
    setPicked((list) => (list.includes(id) ? list.filter((x) => x !== id) : list.length >= MAX ? list : [...list, id]))

  return (
    <Modal
      title={`창으로 띄울 게임 고르기 (${picked.length}/${MAX})`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>취소</Button>
          <Button variant="primary" onClick={() => onApply(picked)} data-testid="multi-apply">적용</Button>
        </>
      }
    >
      {feed.status === 'loading' ? <Loading /> : feed.clocks.length === 0 ? (
        <p className="py-8 text-center text-sm text-ink-300">지금 볼 수 있는 게임이 없습니다.</p>
      ) : (
        <div className="space-y-4">
          {stores.filter((s) => feed.clocks.some((c) => c.store_id === s.id)).map((store) => (
            <div key={store.id}>
              <p className="mb-1.5 text-xs font-semibold tracking-wide text-ink-300">{store.name}</p>
              <ul className="divide-y divide-ink-700 rounded-lg border border-ink-700">
                {feed.clocks.filter((c) => c.store_id === store.id).map((c) => (
                  <li key={c.id}>
                    <label className="flex cursor-pointer items-center gap-3 px-3 py-2.5 hover:bg-ink-800">
                      <input type="checkbox" className="size-5 accent-gold-400" checked={picked.includes(c.id)} onChange={() => toggle(c.id)} />
                      <span className="min-w-0 flex-1 truncate text-sm text-white">{clockTitle(c)}</span>
                      <StatusBadge status={statuses.get(c.id) ?? 'scheduled'} />
                    </label>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </Modal>
  )
}

export default function MultiPage() {
  const [params, setParams] = useSearchParams()
  const location = useLocation()
  const ids = useMemo(() => parseIdList(params.get('ids'), MAX), [params])
  const keys = useMemo(() => parseKeyMap(params.get('k')), [params])
  const cols = Math.min(6, Math.max(0, Number(params.get('cols')) || 0))
  const [picking, setPicking] = useState(false)

  const feed = useClockFeed(`multi:${ids.join(',')}:${params.get('k') ?? ''}`, () => (ids.length > 0 ? clocksSource(ids, keys) : null))
  const items = useMemo<WindowItem[]>(() => feed.clocks.map((c) => ({ id: c.id, url: viewUrl(c.id, keys[c.id]) })), [feed.clocks, keys])
  // 목록 화면에서 골라 바로 열고 넘어온 경우, 그때 브라우저가 막은 창을 이어받아 안내한다
  const blockedBefore = (location.state as { blocked?: unknown } | null)?.blocked
  const win = useClockWindows(items, cols, {}, Array.isArray(blockedBefore) ? blockedBefore.filter((x): x is string => typeof x === 'string') : [])

  const update = (next: { ids?: string[]; cols?: number }) => {
    const p = new URLSearchParams(params)
    const nextIds = next.ids ?? ids
    const nextCols = next.cols ?? cols
    if (nextIds.length > 0) p.set('ids', nextIds.join(','))
    else p.delete('ids')
    if (nextCols > 0) p.set('cols', String(nextCols))
    else p.delete('cols')
    setParams(p, { replace: true })
  }

  // 마지막으로 고른 것을 기억해 두었다가 다음에 바로 불러올 수 있게 한다
  const search = params.toString()
  useEffect(() => {
    if (ids.length === 0) return
    try {
      localStorage.setItem(LAST_KEY, search)
    } catch {
      // 저장 공간을 쓸 수 없는 브라우저에서는 기억하지 않는다
    }
  }, [ids.length, search])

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

  const last = ids.length === 0 ? readLast() : ''
  const missing = feed.extra?.missing.length ?? 0

  return (
    <div>
      <PageHeader
        title="멀티뷰"
        description="고른 게임마다 창이 하나씩 열립니다. 여러 매장의 게임을 창으로 나란히 띄워 놓고 볼 수 있습니다."
        actions={
          <>
            <LiveNote live={feed.live || ids.length === 0} error={feed.error} />
            <Select value={String(cols)} onChange={(e) => update({ cols: Number(e.target.value) })} aria-label="창을 나눠 놓을 열 수" className="w-32!">
              <option value="0">자동 배치</option>
              {[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n}열</option>)}
            </Select>
            <Button onClick={() => setPicking(true)} data-testid="multi-pick">게임 고르기</Button>
          </>
        }
      />

      {ids.length === 0 ? (
        <EmptyState
          title="창으로 띄울 게임을 골라 주세요"
          description={`여러 매장의 게임을 최대 ${MAX}개까지, 게임마다 창 하나씩 띄울 수 있습니다.`}
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Button variant="primary" onClick={() => setPicking(true)}>게임 고르기</Button>
              {last && <Button onClick={() => setParams(new URLSearchParams(last), { replace: true })}>지난번에 고른 게임 불러오기</Button>}
            </div>
          }
        />
      ) : feed.status === 'loading' ? (
        <Loading label="게임을 불러오는 중" />
      ) : feed.clocks.length === 0 ? (
        <EmptyState
          title={feed.status === 'error' ? '불러오지 못했습니다' : '볼 수 있는 게임이 없습니다'}
          description={feed.status === 'error' ? feed.error : '고른 게임이 삭제되었거나 비공개로 바뀌었습니다.'}
          action={<Button variant="primary" onClick={() => (feed.status === 'error' ? void feed.refresh() : setPicking(true))}>{feed.status === 'error' ? '다시 시도' : '게임 고르기'}</Button>}
        />
      ) : (
        <>
          <BlockedNote count={win.blocked.length} onRetry={() => void win.launch(items, cols, {}, win.blocked)} />
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <Button variant="primary" onClick={() => void win.openAll()} data-testid="multi-open">창 {feed.clocks.length}개 열기</Button>
            <Button disabled={win.openCount === 0} onClick={win.arrange}>창 나란히 놓기</Button>
            <Button disabled={win.openCount === 0} onClick={win.closeAll} data-testid="multi-close">창 모두 닫기</Button>
            <span className="text-sm text-ink-300" data-testid="multi-count">열린 창 {win.openCount} / {feed.clocks.length}</span>
            {missing > 0 && <span className="text-xs text-amber-300">볼 수 없는 게임 {missing}개 제외</span>}
          </div>
          <Card className="overflow-hidden">
            <ul className="divide-y divide-ink-700">
              {feed.clocks.map((c, index) => {
                const open = win.isOpen(c.id)
                const title = clockTitle(c)
                return (
                  <li key={c.id} data-testid="multi-row">
                    <ClockRow
                      clock={c}
                      showStore
                      leading={
                        <div className="flex flex-none flex-col gap-1">
                          <button type="button" aria-label={`${title} 앞으로 옮기기`} disabled={index === 0} onClick={() => move(c.id, -1)} className="flex size-7 items-center justify-center rounded-md border border-ink-600 text-xs text-ink-100 hover:bg-ink-700 disabled:opacity-30">▲</button>
                          <button type="button" aria-label={`${title} 뒤로 옮기기`} disabled={index === feed.clocks.length - 1} onClick={() => move(c.id, 1)} className="flex size-7 items-center justify-center rounded-md border border-ink-600 text-xs text-ink-100 hover:bg-ink-700 disabled:opacity-30">▼</button>
                        </div>
                      }
                      trailing={
                        <div className="flex flex-wrap items-center justify-end gap-1.5">
                          <WindowState open={open} />
                          <Button size="sm" variant={open ? 'secondary' : 'primary'} onClick={() => void win.openOne(c.id)} data-testid="window-open">{open ? '창 앞으로' : '창 열기'}</Button>
                          {open && <Button size="sm" onClick={() => win.closeOne(c.id)} data-testid="window-close">창 닫기</Button>}
                          <Button size="sm" variant="ghost" aria-label={`${title} 목록에서 빼기`} title="목록에서 빼기" onClick={() => remove(c.id)}>✕</Button>
                        </div>
                      }
                    />
                  </li>
                )
              })}
            </ul>
          </Card>
          <p className="mt-3 text-xs text-ink-400">{WINDOW_HINT}</p>
        </>
      )}

      {picking && (
        <Picker
          selected={ids}
          onClose={() => setPicking(false)}
          onApply={(next) => {
            setPicking(false)
            // 이미 있던 것은 순서를 유지하고 새로 고른 것을 뒤에 붙인다
            update({ ids: [...ids.filter((id) => next.includes(id)), ...next.filter((id) => !ids.includes(id))] })
          }}
        />
      )}
    </div>
  )
}
