// 클락을 창으로 여는 화면(손님 멀티뷰 · 운영자 멀티 클락)이 함께 쓰는 부분.
import { useState, useSyncExternalStore } from 'react'
import {
  allowOtherScreens, closeWindows, insideArea, moveWindow, openWindows, openWindowsSnapshot, screenArea, subscribeWindows, tileRects, windowName,
  type Rect, type WindowRequest,
} from '../lib/windows'
import { Button, cx } from './ui'

export interface WindowItem {
  id: string
  /** 창에 띄울 주소 */
  url: string
}

/** 열려 있는 창의 이름 → 자리 */
export const useOpenWindows = (): ReadonlyMap<string, Rect | null> => useSyncExternalStore(subscribeWindows, openWindowsSnapshot)

/**
 * 고른 클락들을 창으로 열고 닫는다.
 *  · 자리는 저장해 둔 것(saved)이 있으면 그 자리, 없으면 지금 모니터를 바둑판으로 나눈 칸
 *  · 이미 열려 있는 창은 자리를 건드리지 않고 앞으로만 가져온다 (TV 로 옮겨 둔 창이 돌아오지 않게)
 */
export function useClockWindows(items: WindowItem[], cols: number, saved: Record<string, Rect> = {}, initialBlocked: string[] = []) {
  const open = useOpenWindows()
  const [blockedIds, setBlockedIds] = useState<string[]>(initialBlocked)
  const name = (id: string) => windowName('view', id)
  const isOpen = (id: string) => open.has(name(id))

  const launch = async (list: WindowItem[], columns: number, positions: Record<string, Rect>, only?: string[]) => {
    const area = screenArea()
    const tiles = tileRects(list.length, columns, area)
    const requests: WindowRequest[] = list
      .map((item, index) => ({ id: item.id, name: name(item.id), url: item.url, rect: isOpen(item.id) ? null : positions[item.id] ?? tiles[index] }))
      .filter((r) => !only || only.includes(r.id))
    if (requests.some((r) => r.rect && !insideArea(r.rect, area))) await allowOtherScreens()
    const failed = openWindows(requests)
    setBlockedIds((prev) => [...prev.filter((id) => !requests.some((r) => r.id === id)), ...failed])
    return failed
  }

  const blocked = blockedIds.filter((id) => !isOpen(id) && items.some((item) => item.id === id))
  return {
    isOpen,
    /** 열려 있는 창의 자리 (레이아웃 저장용) */
    rectOf: (id: string): Rect | null => open.get(name(id)) ?? null,
    openCount: items.filter((item) => isOpen(item.id)).length,
    /** 브라우저가 막아서 열지 못한 클락 */
    blocked,
    openAll: () => launch(items, cols, saved),
    openOne: (id: string) => launch(items, cols, saved, [id]),
    /** 목록·열 수·자리를 직접 주고 연다 (레이아웃을 불러오자마자 열 때) */
    launch,
    closeOne: (id: string) => closeWindows([name(id)]),
    closeAll: () => closeWindows(items.map((item) => name(item.id))),
    /** 열려 있는 창을 지금 모니터에 바둑판으로 다시 놓는다 */
    arrange: () => {
      const tiles = tileRects(items.length, cols, screenArea())
      items.forEach((item, index) => {
        if (isOpen(item.id)) moveWindow(name(item.id), tiles[index])
      })
    },
  }
}

/** 줄마다 보여 주는 창 상태 */
export function WindowState({ open }: { open: boolean }) {
  return (
    <span className={cx('flex flex-none items-center gap-1.5 text-xs whitespace-nowrap', open ? 'text-emerald-300' : 'text-ink-400')} data-testid="window-state" data-open={open ? '1' : '0'}>
      <span aria-hidden="true" className={cx('size-2 rounded-full', open ? 'bg-emerald-400' : 'bg-ink-500')} />
      {open ? '창 열림' : '창 닫힘'}
    </span>
  )
}

/** 브라우저가 창을 막았을 때의 안내 */
export function BlockedNote({ count, onRetry }: { count: number; onRetry(): void }) {
  if (count === 0) return null
  return (
    <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-amber-400/40 bg-amber-400/10 px-4 py-3 text-sm text-amber-100" role="alert" data-testid="windows-blocked">
      <p className="min-w-0 flex-1 basis-64">
        브라우저가 창 {count}개를 막았습니다. 주소창 오른쪽의 팝업 차단 표시를 눌러 <b>이 사이트의 팝업을 항상 허용</b>으로 바꾼 뒤 다시 열어 주세요.
        허용하지 않아도 아래 목록에서 <b>창 열기</b>를 하나씩 누르면 열립니다.
      </p>
      <Button size="sm" variant="primary" onClick={onRetry}>막힌 창 다시 열기</Button>
    </div>
  )
}

export const WINDOW_HINT = '창을 TV·모니터로 끌어다 놓고, 창 안에서 마우스를 움직이면 나오는 “전체 화면”을 누르세요. 휴대폰·태블릿에서는 창 대신 새 탭으로 열립니다.'
