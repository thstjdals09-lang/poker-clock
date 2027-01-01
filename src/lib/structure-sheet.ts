// 스트럭쳐 표를 그림 한 장으로 그린다 (그림 저장·인쇄용). 레벨이 많으면 두 줄로 나눈다.
import type { Segment } from '../engine/clock'
import { formatChips, formatClock } from '../engine/clock'
import { NUM, SANS, checker, fitText } from './sheet'

const CREAM = '#f6efdf'
const INK = '#091114'
const ORANGE = '#e5831b'
const SOFT = '#d9cfb8'
const BLUE_BG = '#dcebf3'

export interface StructureSheetInput {
  title: string
  storeName: string
  /** 제목 아래 줄: 시작 칩·바이인 등 */
  facts: string[]
  timeline: Segment[]
}

const duration = (sec: number) => (sec % 60 === 0 ? `${sec / 60}분` : formatClock(sec * 1000))

export function drawStructureSheet(canvas: HTMLCanvasElement, input: StructureSheetInput) {
  const W = 1240
  const rows = input.timeline.length
  const columns = rows > 24 ? 2 : 1
  const perColumn = Math.ceil(rows / columns)
  const rowH = 46
  const top = 330
  const H = Math.max(1754, top + 56 + perColumn * rowH + 150)
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = CREAM
  ctx.fillRect(0, 0, W, H)
  checker(ctx, 0, W, 31, 1, INK, CREAM)
  checker(ctx, H - 31, W, 31, 1, INK, CREAM)

  ctx.textBaseline = 'alphabetic'
  ctx.textAlign = 'left'
  ctx.fillStyle = '#5a6360'
  fitText(ctx, input.storeName, 80, 120, W - 160, 30, (px) => `700 ${px}px ${SANS}`)
  ctx.fillStyle = INK
  fitText(ctx, input.title, 80, 196, W - 160, 64, (px) => `900 ${px}px ${SANS}`, 30)
  if (input.facts.length > 0) {
    ctx.fillStyle = '#2c3836'
    fitText(ctx, input.facts.join('   ·   '), 80, 252, W - 160, 28, (px) => `600 ${px}px ${SANS}`)
  }

  const gap = 40
  const colW = (W - 160 - gap * (columns - 1)) / columns
  for (let col = 0; col < columns; col++) {
    const x = 80 + col * (colW + gap)
    // 머리줄
    ctx.fillStyle = INK
    ctx.fillRect(x, top, colW, 50)
    ctx.fillStyle = CREAM
    ctx.font = `800 22px ${SANS}`
    ctx.textAlign = 'left'
    ctx.fillText('레벨', x + 18, top + 33)
    ctx.fillText('블라인드', x + colW * 0.24, top + 33)
    ctx.fillText('앤티', x + colW * 0.62, top + 33)
    ctx.textAlign = 'right'
    ctx.fillText('시간', x + colW - 18, top + 33)

    const part = input.timeline.slice(col * perColumn, (col + 1) * perColumn)
    part.forEach((seg, i) => {
      const y = top + 50 + i * rowH
      if (seg.k === 'B') {
        ctx.fillStyle = BLUE_BG
        ctx.fillRect(x, y, colW, rowH)
      }
      ctx.strokeStyle = SOFT
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.moveTo(x, y + rowH)
      ctx.lineTo(x + colW, y + rowH)
      ctx.stroke()
      const base = y + 32
      ctx.textAlign = 'left'
      if (seg.k === 'L') {
        ctx.fillStyle = ORANGE
        ctx.font = `700 24px ${NUM}`
        ctx.fillText(`LV ${seg.n}`, x + 18, base)
        ctx.fillStyle = INK
        ctx.font = `700 26px ${NUM}`
        ctx.fillText(`${formatChips(seg.sb)} / ${formatChips(seg.bb)}`, x + colW * 0.24, base, colW * 0.36)
        ctx.font = `500 24px ${NUM}`
        ctx.fillText(seg.ante > 0 ? formatChips(seg.ante) : '-', x + colW * 0.62, base, colW * 0.2)
      } else {
        ctx.fillStyle = '#2b5f7d'
        ctx.font = `700 24px ${NUM}`
        ctx.fillText('BREAK', x + 18, base)
        ctx.fillStyle = INK
        ctx.font = `600 22px ${SANS}`
        ctx.fillText(seg.note || '휴식', x + colW * 0.24, base, colW * 0.56)
      }
      ctx.textAlign = 'right'
      ctx.fillStyle = '#2c3836'
      ctx.font = `500 22px ${SANS}`
      ctx.fillText(duration(seg.d), x + colW - 18, base)
    })
    ctx.strokeStyle = INK
    ctx.lineWidth = 3
    ctx.strokeRect(x, top, colW, 50 + part.length * rowH)
  }

  ctx.textAlign = 'center'
  ctx.fillStyle = ORANGE
  ctx.font = `700 22px ${NUM}`
  ctx.fillText('*  O V E R L A Y  *  H U N T E R  *', W / 2, H - 70)
}
