// 디자인 편집기의 "정보 배치" 도구.
// 클락에 보여 줄 정보를 고르고 왼쪽 칸·오른쪽 칸의 원하는 자리에 놓는다.
// 마우스로는 끌어다 놓고, 터치·키보드로는 항목의 버튼으로 옮긴다 (두 방법의 결과는 같다).
import { useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { Button, Card, cx } from '../../components/ui'
import {
  DEFAULT_INFO_LEFT, DEFAULT_INFO_RIGHT, INFO_ITEMS, LAYOUT_NAMES, infoHidden, infoSlot, isSideLayout, moveInfo,
  type InfoId, type InfoPlacement, type InfoSlot, type LayoutId,
} from '../../design/config'

const SLOT_TITLE: Record<InfoSlot, string> = { left: '왼쪽 칸', right: '오른쪽 칸', off: '숨김' }
const SLOT_EMPTY: Record<InfoSlot, string> = {
  left: '비어 있습니다. 여기에 놓은 정보가 화면 왼쪽 칸에 나옵니다.',
  right: '비어 있습니다. 여기에 놓은 정보가 화면 오른쪽 칸에 나옵니다.',
  off: '숨긴 정보가 없습니다.',
}

const sameList = (a: readonly InfoId[], b: readonly InfoId[]) => a.length === b.length && a.every((id, i) => id === b[i])

function MiniButton({ label, onClick, disabled, children, testId }: { label: string; onClick(): void; disabled?: boolean; children: ReactNode; testId: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      data-testid={testId}
      className="inline-flex h-7 min-w-7 items-center justify-center rounded-lg border-2 border-ink-600 px-1.5 text-xs font-semibold whitespace-nowrap text-ink-100 hover:bg-ink-800 disabled:cursor-not-allowed disabled:opacity-35"
    >
      {children}
    </button>
  )
}

export function InfoPlacer({ value, layout, onChange }: { value: InfoPlacement; layout: LayoutId; onChange(next: InfoPlacement): void }) {
  /** 끌고 있는 정보와, 놓으면 들어갈 자리 */
  // 끌기 시작하는 순간에 화면을 다시 그리면 브라우저가 끌기를 바로 취소할 수 있어, 표시용 상태(drag)는 한 박자 늦게 넣고 계산에는 ref 를 쓴다
  const dragging = useRef<InfoId | null>(null)
  const overRef = useRef<{ slot: InfoSlot; index: number } | null>(null)
  const [drag, setDrag] = useState<InfoId | null>(null)
  const [over, setOverState] = useState<{ slot: InfoSlot; index: number } | null>(null)
  const setOver = (next: { slot: InfoSlot; index: number } | null) => {
    const now = overRef.current
    if (now === next || (now && next && now.slot === next.slot && now.index === next.index)) return
    overRef.current = next
    setOverState(next)
  }
  const lists: Record<InfoSlot, InfoId[]> = { left: value.left, right: value.right, off: infoHidden(value) }
  const root = useRef<HTMLDivElement>(null)
  /** 버튼으로 옮긴 직후: 옮긴 항목으로 초점을 되돌리고(항목이 새로 그려지거나 누른 버튼이 꺼질 수 있다), 결과를 화면 낭독기에 알린다 */
  const moved = useRef<{ id: InfoId; button: string } | null>(null)
  const [said, setSaid] = useState('')
  const move = (id: InfoId, slot: InfoSlot, index?: number, button?: string) => {
    const next = moveInfo(value, id, slot, index)
    if (button) moved.current = { id, button }
    const at = infoSlot(next, id)
    setSaid(at === 'off' ? `${INFO_ITEMS[id].name}: 숨김` : `${INFO_ITEMS[id].name}: ${SLOT_TITLE[at]} ${next[at].indexOf(id) + 1}번째`)
    onChange(next)
  }
  useEffect(() => {
    const last = moved.current
    if (!last) return
    moved.current = null
    const item = root.current?.querySelector<HTMLElement>(`[data-info="${last.id}"]`)
    if (!item) return
    // 같은 버튼이 아직 눌릴 수 있으면 그 버튼으로, 아니면(맨 위·맨 아래에 닿았거나 다른 목록으로 갔으면) 항목 자체로
    const same = item.querySelector<HTMLButtonElement>(`[data-testid="info-${last.button}-${last.id}"]:not(:disabled)`)
    ;(same ?? item).focus()
  }, [value])
  const endDrag = () => {
    dragging.current = null
    setDrag(null)
    setOver(null)
  }

  const onDragOver = (slot: InfoSlot) => (e: DragEvent<HTMLElement>) => {
    if (!dragging.current) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    // 마우스가 어느 항목의 위쪽 절반에 있으면 그 항목 앞, 아니면 맨 끝
    const rows = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-info]')]
    let index = rows.length
    for (let i = 0; i < rows.length; i++) {
      const box = rows[i].getBoundingClientRect()
      if (e.clientY < box.top + box.height / 2) {
        index = i
        break
      }
    }
    setOver({ slot, index })
  }
  const onDrop = (slot: InfoSlot) => (e: DragEvent<HTMLElement>) => {
    e.preventDefault()
    const id = dragging.current
    const at = overRef.current
    if (id) move(id, slot, slot !== 'off' && at?.slot === slot ? at.index : undefined)
    endDrag()
  }

  const row = (id: InfoId, slot: InfoSlot, index: number) => {
    const item = INFO_ITEMS[id]
    const last = index === lists[slot].length - 1
    return (
      <li
        key={id}
        data-info={id}
        data-testid={`info-item-${id}`}
        tabIndex={-1}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData('text/plain', id)
          e.dataTransfer.effectAllowed = 'move'
          dragging.current = id
          setTimeout(() => setDrag(dragging.current), 0)
        }}
        onDragEnd={endDrag}
        className={cx(
          'relative min-w-0 cursor-grab rounded-xl border-2 border-ink-600 bg-ink-850 px-2.5 py-1.5 outline-none focus-visible:ring-2 focus-visible:ring-gold-400 active:cursor-grabbing',
          drag === id && 'opacity-40',
          // 놓일 자리 표시: 이 항목 앞
          over?.slot === slot && over.index === index && drag !== id && 'before:absolute before:inset-x-1 before:-top-[6px] before:h-1 before:rounded-full before:bg-gold-400',
        )}
      >
        <div className="flex items-start gap-2">
          <span aria-hidden="true" className="flex-none text-ink-400 select-none">⠿</span>
          {/* 이름 옆에 설명이 들어갈 자리가 없으면 설명은 아랫줄로 내려간다 */}
          <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
            <b className="text-sm font-semibold text-white">{item.name}</b>
            <span className="text-xs text-ink-400">{item.hint}</span>
          </span>
          {slot !== 'off' && (
            <span className="flex flex-none gap-1">
              <MiniButton label={`${item.name}: 위로`} disabled={index === 0} onClick={() => move(id, slot, index - 1, 'up')} testId={`info-up-${id}`}>↑</MiniButton>
              <MiniButton label={`${item.name}: 아래로`} disabled={last} onClick={() => move(id, slot, index + 2, 'down')} testId={`info-down-${id}`}>↓</MiniButton>
            </span>
          )}
        </div>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {slot !== 'right' && <MiniButton label={`${item.name}: 오른쪽 칸${slot === 'off' ? '에 놓기' : '으로'}`} onClick={() => move(id, 'right', undefined, 'right')} testId={`info-right-${id}`}>{slot === 'off' ? '오른쪽 칸에 →' : '오른쪽 칸으로 →'}</MiniButton>}
          {slot !== 'left' && <MiniButton label={`${item.name}: 왼쪽 칸${slot === 'off' ? '에 놓기' : '으로'}`} onClick={() => move(id, 'left', undefined, 'left')} testId={`info-left-${id}`}>{slot === 'off' ? '← 왼쪽 칸에' : '← 왼쪽 칸으로'}</MiniButton>}
          {slot !== 'off' && <MiniButton label={`${item.name}: 숨기기`} onClick={() => move(id, 'off', undefined, 'hide')} testId={`info-hide-${id}`}>숨기기</MiniButton>}
        </div>
      </li>
    )
  }

  const list = (slot: InfoSlot) => {
    const ids = lists[slot]
    const target = drag !== null && over?.slot === slot
    return (
      <div
        onDragOver={onDragOver(slot)}
        onDrop={onDrop(slot)}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null) && overRef.current?.slot === slot) setOver(null)
        }}
        className={cx('min-w-0 rounded-2xl border-2 p-2.5 transition-colors', target ? 'border-gold-400 bg-gold-400/10' : slot === 'off' ? 'border-dashed border-ink-600' : 'border-ink-700 bg-ink-900')}
        data-testid={`info-list-${slot}`}
      >
        <h3 className="mb-2 flex items-baseline gap-2 px-0.5 text-sm font-bold text-white">
          {SLOT_TITLE[slot]}
          <span className="text-xs font-normal text-ink-400">{slot === 'off' ? '화면에 나오지 않습니다' : '위에서부터 차례대로'}</span>
        </h3>
        <ul className={cx('grid grid-cols-1 gap-2', slot === 'off' && 'sm:grid-cols-2')} aria-label={SLOT_TITLE[slot]}>
          {ids.map((id, index) => row(id, slot, index))}
        </ul>
        {/* 놓일 자리 표시: 맨 끝 */}
        {target && slot !== 'off' && over.index >= ids.length && ids.length > 0 && <div className="mx-1 mt-1.5 h-1 rounded-full bg-gold-400" />}
        {ids.length === 0 && <p className="px-1 py-3 text-xs text-ink-400">{SLOT_EMPTY[slot]}</p>}
      </div>
    )
  }

  const isDefault = sameList(value.left, DEFAULT_INFO_LEFT) && sameList(value.right, DEFAULT_INFO_RIGHT)

  return (
    <Card className="p-4" data-testid="info-placer">
      <div ref={root}>
      {/* 옮긴 결과를 화면 낭독기에만 알린다 (화면에 보이는 알림 띠는 쓰지 않는다) */}
      <p className="sr-only" aria-live="polite" data-testid="info-said">{said}</p>
      <div className="mb-1 flex flex-wrap items-center gap-2">
        <h2 className="min-w-0 flex-1 text-sm font-bold text-white">정보 배치</h2>
        <Button size="sm" disabled={isDefault} onClick={() => onChange({ left: [...DEFAULT_INFO_LEFT], right: [...DEFAULT_INFO_RIGHT] })} data-testid="info-reset">기본 배치로</Button>
      </div>
      <p className="mb-3 text-xs text-ink-300">
        화면에 보여 줄 정보를 골라 왼쪽 칸이나 오른쪽 칸의 원하는 자리에 놓으세요. 끌어다 놓거나 버튼으로 옮기면 미리보기에 바로 보입니다.
        가운데의 시간·블라인드·다음 레벨은 자리가 정해져 있습니다.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        {list('left')}
        {list('right')}
        <div className="sm:col-span-2">{list('off')}</div>
      </div>
      <ul className="mt-3 list-disc space-y-1 pl-4 text-xs text-ink-400">
        <li>게임에 해당하는 값이 없으면 그 정보는 저절로 빠집니다 (예: 레지 마감 레벨을 정하지 않은 게임의 레지 마감).</li>
        {!isSideLayout(layout) && (
          <li data-testid="info-flat-note">
            지금 고른 배치 「{LAYOUT_NAMES[layout]}」에는 옆 칸이 없어 정보가 한 줄로 놓입니다. 왼쪽·오른쪽 칸으로 나누려면 모양 탭에서 가운데 배치·시간 집중·블라인드 집중을 고르세요.
          </li>
        )}
        <li>휴대폰처럼 세로로 긴 화면과 옆 칸이 없는 배치에서는 한 줄로 이어 놓이고, 상금 목록을 둔 칸의 정보가 뒤로 갑니다 (상금 목록은 맨 아래).</li>
      </ul>
      </div>
    </Card>
  )
}
