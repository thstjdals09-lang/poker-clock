// 손님 멀티뷰: 여러 매장·여러 게임의 클락을 한 화면에.
// 구성(어떤 클락을 어떤 순서·크기로)은 주소에 담긴다. 주소를 그대로 TV 에 띄우거나 다른 사람에게 보낼 수 있다.
//   /multi?ids=a,b,c&cols=2&big=a&k=id:열쇠
import { AlertSoundButton } from '../../components/AlertSoundButton'
import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { MultiGrid, TileButton } from '../../components/MultiGrid'
import { LiveNote, StatusBadge } from '../../components/status'
import { Button, EmptyState, Loading, Modal, Select, cx } from '../../components/ui'
import { useClockFeed, useStatuses } from '../../data/hooks'
import { clocksSource, lobbySource } from '../../data/sources'
import { clockTitle } from '../../data/types'
import { parseIdList, parseKeyMap } from '../../lib/ids'
import { useFullscreen, useIdle, useWakeLock } from '../../lib/tv'

const MAX = 12
const LAST_KEY = 'pc-multi-last'

function readLast(): string {
  try {
    return localStorage.getItem(LAST_KEY) ?? ''
  } catch {
    return ''
  }
}

/** 볼 게임 고르기 */
function Picker({ selected, onClose, onApply }: { selected: string[]; onClose(): void; onApply(ids: string[]): void }) {
  const feed = useClockFeed('multi-picker', lobbySource)
  const statuses = useStatuses(feed.clocks)
  const [picked, setPicked] = useState<string[]>(selected)
  const stores = feed.extra?.stores ?? []
  const toggle = (id: string) =>
    setPicked((list) => (list.includes(id) ? list.filter((x) => x !== id) : list.length >= MAX ? list : [...list, id]))

  return (
    <Modal
      title={`볼 게임 고르기 (${picked.length}/${MAX})`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>취소</Button>
          <Button variant="primary" onClick={() => onApply(picked)}>적용</Button>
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
  const ids = useMemo(() => parseIdList(params.get('ids'), MAX), [params])
  const keys = useMemo(() => parseKeyMap(params.get('k')), [params])
  const big = useMemo(() => parseIdList(params.get('big'), MAX), [params])
  const cols = Math.min(6, Math.max(0, Number(params.get('cols')) || 0))
  const tv = params.get('tv') === '1'
  const [picking, setPicking] = useState(false)
  const fullscreen = useFullscreen()
  const idle = useIdle(3000)
  useWakeLock(ids.length > 0)

  const feed = useClockFeed(`multi:${ids.join(',')}:${params.get('k') ?? ''}`, () => (ids.length > 0 ? clocksSource(ids, keys) : null))

  const update = (next: { ids?: string[]; cols?: number; big?: string[] }) => {
    const p = new URLSearchParams(params)
    const nextIds = next.ids ?? ids
    const nextBig = (next.big ?? big).filter((id) => nextIds.includes(id))
    const nextCols = next.cols ?? cols
    if (nextIds.length > 0) p.set('ids', nextIds.join(','))
    else p.delete('ids')
    if (nextBig.length > 0) p.set('big', nextBig.join(','))
    else p.delete('big')
    if (nextCols > 0) p.set('cols', String(nextCols))
    else p.delete('cols')
    setParams(p, { replace: true })
  }

  // 마지막 구성을 기억해 두었다가 다음에 바로 불러올 수 있게 한다
  const search = params.toString()
  useEffect(() => {
    if (ids.length === 0) return
    try {
      localStorage.setItem(LAST_KEY, search)
    } catch {
      // 저장 공간을 쓸 수 없는 브라우저에서는 기억하지 않는다
    }
  }, [ids.length, search])

  const move = (index: number, delta: number) => {
    const target = index + delta
    if (target < 0 || target >= ids.length) return
    const next = [...ids]
    ;[next[index], next[target]] = [next[target], next[index]]
    update({ ids: next })
  }

  const chromeHidden = (tv || fullscreen.active) && idle
  const last = ids.length === 0 ? readLast() : ''
  const missing = feed.extra?.missing.length ?? 0

  return (
    <div className={cx('fixed inset-0 flex flex-col bg-black', chromeHidden && 'cursor-hidden')}>
      <div
        className={cx(
          'flex flex-wrap items-center gap-2 border-b border-ink-700 bg-ink-950 px-3 py-2',
          (tv || fullscreen.active) && 'absolute inset-x-0 top-0 z-20 transition-opacity duration-300',
          chromeHidden && 'pointer-events-none opacity-0',
        )}
      >
        {!tv && <Link to="/" className="rounded-md px-2 py-1.5 text-sm text-ink-200 hover:bg-ink-700">‹ 전체 현황</Link>}
        <span className="text-sm font-semibold text-white">멀티뷰</span>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {missing > 0 && <span className="text-xs text-amber-300">볼 수 없는 게임 {missing}개 제외</span>}
          <LiveNote live={feed.live || ids.length === 0} error={feed.error} />
          <Select value={String(cols)} onChange={(e) => update({ cols: Number(e.target.value) })} aria-label="열 수" className="h-8! w-32!">
            <option value="0">자동 배치</option>
            {[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n}열</option>)}
          </Select>
          <Button size="sm" onClick={() => setPicking(true)}>게임 고르기</Button>
          <AlertSoundButton className="rounded-lg border border-ink-600 bg-ink-800 px-3 py-1.5 text-sm font-medium whitespace-nowrap text-ink-100 hover:bg-ink-700" />
          {fullscreen.supported && <Button size="sm" onClick={fullscreen.toggle}>{fullscreen.active ? '전체 화면 끝내기' : '전체 화면'}</Button>}
        </div>
      </div>

      <div className="min-h-0 flex-1">
        {ids.length === 0 ? (
          <div className="mx-auto max-w-xl px-4 py-16">
            <EmptyState
              title="한 화면에 볼 게임을 골라 주세요"
              description="여러 매장의 게임을 최대 12개까지 함께 볼 수 있습니다. 고른 구성은 주소에 담기므로 그대로 즐겨찾기하거나 TV 에 띄울 수 있습니다."
              action={
                <div className="flex flex-wrap justify-center gap-2">
                  <Button variant="primary" onClick={() => setPicking(true)}>게임 고르기</Button>
                  {last && <Button onClick={() => setParams(new URLSearchParams(last), { replace: true })}>지난번 구성 불러오기</Button>}
                </div>
              }
            />
          </div>
        ) : feed.status === 'loading' ? (
          <Loading label="클락을 불러오는 중" />
        ) : feed.clocks.length === 0 ? (
          <div className="mx-auto max-w-xl px-4 py-16">
            <EmptyState
              title={feed.status === 'error' ? '불러오지 못했습니다' : '볼 수 있는 게임이 없습니다'}
              description={feed.status === 'error' ? feed.error : '고른 게임이 삭제되었거나 비공개로 바뀌었습니다.'}
              action={<Button variant="primary" onClick={() => (feed.status === 'error' ? void feed.refresh() : setPicking(true))}>{feed.status === 'error' ? '다시 시도' : '게임 고르기'}</Button>}
            />
          </div>
        ) : (
          <MultiGrid
            clocks={feed.clocks}
            columns={cols}
            big={big}
            showOverlay={!chromeHidden}
            overlay={(clock, index) => (
              <>
                <TileButton label="앞으로 옮기기" onClick={() => move(ids.indexOf(clock.id), -1)}>‹</TileButton>
                <TileButton label="뒤로 옮기기" onClick={() => move(ids.indexOf(clock.id), 1)}>›</TileButton>
                <TileButton
                  label={big.includes(clock.id) ? '보통 크기로' : '크게 보기'}
                  onClick={() => update({ big: big.includes(clock.id) ? big.filter((x) => x !== clock.id) : [...big, clock.id] })}
                >
                  {big.includes(clock.id) ? '▫' : '▣'}
                </TileButton>
                <Link
                  to={`/c/${clock.id}${keys[clock.id] ? `?k=${keys[clock.id]}` : ''}`}
                  aria-label={`${clockTitle(clock)} 한 개만 크게 보기`}
                  title="한 개만 크게 보기"
                  className="flex size-8 items-center justify-center rounded-md bg-black/70 text-sm text-white hover:bg-black"
                >
                  ⤢
                </Link>
                <TileButton label={`${index + 1}번째 게임 빼기`} onClick={() => update({ ids: ids.filter((x) => x !== clock.id) })}>✕</TileButton>
              </>
            )}
          />
        )}
      </div>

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
