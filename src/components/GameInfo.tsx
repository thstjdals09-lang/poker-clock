// 게임 정보 창: 인원·칩·프라이즈·입상 금액과 스트럭쳐 전체. 손님 게임 화면의 "게임 정보" 버튼으로 연다.
import { Link } from 'react-router'
import { useClockView, usePrize } from '../data/hooks'
import { clockTitle, type ClockData } from '../data/types'
import { formatChips, formatClock } from '../engine/clock'
import { formatPrize, placeLabel } from '../engine/prize'
import { fontsReady, printCanvas, savePng } from '../lib/sheet'
import { drawStructureSheet } from '../lib/structure-sheet'
import { Button, Modal, cx, useAction } from './ui'

const duration = (sec: number) => (sec % 60 === 0 ? `${sec / 60}분` : formatClock(sec * 1000))

export function GameInfo({ clock, onClose }: { clock: ClockData; onClose(): void }) {
  const prize = usePrize(clock)
  const v = useClockView(clock)
  const current = v.status === 'running' || v.status === 'paused' ? v.index : -1

  const stats: { id: string; label: string; value: string; hot?: boolean }[] = []
  if (prize.entries !== null) stats.push({ id: 'entries', label: '엔트리', value: formatChips(prize.entries) })
  if (prize.tracking && prize.left !== null) stats.push({ id: 'left', label: '남은 인원', value: `${formatChips(prize.left)}명` })
  if (clock.starting_chips !== null) stats.push({ id: 'chips', label: '시작 칩', value: formatChips(clock.starting_chips) })
  if (prize.avgStack !== null) stats.push({ id: 'avg', label: '평균 스택', value: formatChips(prize.avgStack) })
  if (prize.totalChips !== null) stats.push({ id: 'total', label: '전체 칩', value: formatChips(prize.totalChips) })
  // 대회사 티켓인데 이름이 오지 않았으면 지금은 그 티켓을 쓸 수 없는 게임이다: 칸을 내지 않는다
  if ((clock.ticket_cost ?? 0) > 0 && !(clock.ticket_org_id && !clock.ticket_org)) stats.push({ id: 'ticket', label: '참가 티켓', value: `${clock.ticket_org ? `${clock.ticket_org} ` : ''}${clock.ticket_cost}장` })
  if (clock.buy_in !== null && clock.buy_in > 0) stats.push({ id: 'buyin', label: '바이인', value: formatPrize(clock.buy_in, prize.unit) })
  if (clock.guarantee !== null && clock.guarantee > 0) stats.push({ id: 'gtd', label: '개런티', value: formatPrize(clock.guarantee, prize.unit) })
  if (prize.pool !== null && prize.collected !== null) stats.push({ id: 'pool', label: '프라이즈 풀', value: formatPrize(prize.pool, prize.unit) })
  if (prize.overlay > 0) stats.push({ id: 'overlay', label: '오버레이', value: `${prize.overlayPercent}%`, hot: true })

  // 스트럭쳐 표를 그림 한 장으로 그려 저장하거나 인쇄한다
  const [run, busy] = useAction()
  const sheet = async () => {
    await fontsReady()
    const canvas = document.createElement('canvas')
    const facts: string[] = []
    if (clock.starting_chips !== null) facts.push(`시작 칩 ${formatChips(clock.starting_chips)}`)
    if (clock.buy_in !== null && clock.buy_in > 0) facts.push(`바이인 ${formatPrize(clock.buy_in, prize.unit)}`)
    if (clock.guarantee !== null && clock.guarantee > 0) facts.push(`개런티 ${formatPrize(clock.guarantee, prize.unit)}`)
    drawStructureSheet(canvas, { title: clock.name, storeName: clock.store.name, facts, timeline: clock.timeline })
    return canvas
  }

  return (
    <Modal title={clockTitle(clock)} onClose={onClose} wide>
      <div data-testid="game-info">
        <p className="text-sm text-ink-300">{clock.store.name}</p>
        {clock.description && <p className="mt-2 text-sm leading-relaxed whitespace-pre-line text-ink-100 [overflow-wrap:anywhere]">{clock.description}</p>}
        {clock.seat_public && (
          <Link to={`/seats/${clock.tournament_id}`} className="mt-3 inline-block" data-testid="info-seats"><Button size="sm" variant="primary">좌석표 보기 · 내 자리 찾기</Button></Link>
        )}

        {stats.length > 0 && (
          <dl className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {stats.map((x) => (
              <div key={x.id} className={cx('rounded-xl border-2 px-3 py-2', x.hot ? 'border-[color:var(--line)] bg-gold-400' : 'border-ink-700')} data-testid={`info-${x.id}`}>
                <dt className={cx('text-[11px] font-semibold', x.hot ? 'text-night' : 'text-ink-300')}>{x.label}</dt>
                <dd className={cx('truncate font-num text-lg font-bold tabular-nums', x.hot ? 'text-night' : 'text-white')}>{x.value}</dd>
              </div>
            ))}
          </dl>
        )}

        {prize.awards.length > 0 && (
          <section className="mt-5">
            <h3 className="mb-2 text-sm font-bold text-white">{prize.written ? '입상 상금' : '입상 금액'}</h3>
            <table className="w-full text-sm" data-testid="info-payouts">
              <tbody className="divide-y divide-ink-700">
                {prize.awards.map((a, i) => (
                  <tr key={a.place}>
                    <th scope="row" className="w-14 py-1.5 text-left font-num font-semibold text-ink-300">{placeLabel(a.place)}</th>
                    <td className="py-1.5 font-num font-semibold tabular-nums text-white [overflow-wrap:anywhere]">{a.text}</td>
                    {!prize.written && <td className="w-16 py-1.5 text-right font-num text-xs text-ink-300">{prize.places[i]?.pct}%</td>}
                  </tr>
                ))}
              </tbody>
            </table>
            {!prize.written && prize.overlay > 0 && <p className="mt-1.5 text-xs text-ink-400">엔트리가 늘어 개런티를 넘으면 금액이 함께 늘어납니다.</p>}
          </section>
        )}

        {clock.timeline.length > 0 && (
          <section className="mt-5">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-white">스트럭쳐{clock.structure_name ? ` · ${clock.structure_name}` : ''}</h3>
              <div className="flex gap-2">
                <Button size="sm" disabled={busy} onClick={() => void run(async () => savePng(await sheet(), `${clock.name} 스트럭쳐`))} data-testid="structure-save">그림으로 저장</Button>
                <Button size="sm" disabled={busy} onClick={() => void run(async () => printCanvas(await sheet()))} data-testid="structure-print">인쇄</Button>
              </div>
            </div>
            <ol className="divide-y divide-ink-700 rounded-xl border-2 border-ink-700" data-testid="info-structure">
              {clock.timeline.map((seg, i) => (
                <li key={i} className={cx('flex items-center gap-3 px-3 py-1.5 text-sm', i === current && 'bg-gold-400/10')} aria-current={i === current ? 'step' : undefined}>
                  <span className={cx('w-14 flex-none font-num font-semibold', seg.k === 'B' ? 'text-sky-300' : i === current ? 'text-gold-300' : 'text-ink-200')}>
                    {seg.k === 'L' ? `LV ${seg.n}` : 'BREAK'}
                  </span>
                  <span className="min-w-0 flex-1 truncate font-num text-ink-100">
                    {seg.k === 'L'
                      ? `${formatChips(seg.sb)} / ${formatChips(seg.bb)}${seg.ante > 0 ? ` (${formatChips(seg.ante)})` : ''}`
                      : seg.note || '휴식'}
                  </span>
                  <span className="flex-none font-num text-xs text-ink-300">{duration(seg.d)}</span>
                </li>
              ))}
            </ol>
          </section>
        )}
      </div>
    </Modal>
  )
}
