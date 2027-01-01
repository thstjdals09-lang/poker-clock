// 매장에 붙여 두는 QR 포스터 (A4 세로). 손님이 휴대폰으로 찍으면 그 매장의 게임·일정·이벤트 화면이 열린다.
import qrcode from 'qrcode-generator'
import { NUM, SANS, checker, fitText } from './sheet'

export const POSTER_W = 1240
export const POSTER_H = 1754   // A4, 150dpi

const CREAM = '#f6efdf'
const INK = '#091114'
const ORANGE = '#e5831b'
const BLUE = '#6faac8'

export interface PosterInput {
  storeName: string
  url: string
  /** QR 아래 한 줄 */
  caption: string
  emblem: HTMLImageElement | null
}

/** QR 의 칸(true = 검은 칸). 오류 복원 수준 M: 조금 가려지거나 구겨져도 읽힌다 */
export function qrMatrix(text: string): boolean[][] {
  const qr = qrcode(0, 'M')
  qr.addData(text, 'Byte')
  qr.make()
  const n = qr.getModuleCount()
  return Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => qr.isDark(r, c)))
}

/** QR 이 그려지는 자리 (시험에서 이 자리만 읽어 본다) */
export const QR_BOX = { x: 300, y: 770, size: 640 }

export function drawQrPoster(canvas: HTMLCanvasElement, input: PosterInput) {
  canvas.width = POSTER_W
  canvas.height = POSTER_H
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = CREAM
  ctx.fillRect(0, 0, POSTER_W, POSTER_H)
  checker(ctx, 0, POSTER_W, 31, 2, INK, CREAM)
  checker(ctx, POSTER_H - 62, POSTER_W, 31, 2, INK, CREAM)

  // 로고
  if (input.emblem) {
    const w = 500
    const h = Math.round(w * input.emblem.naturalHeight / input.emblem.naturalWidth)
    ctx.drawImage(input.emblem, (POSTER_W - w) / 2, 110, w, h)
  }

  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  // 매장 이름
  ctx.fillStyle = INK
  fitText(ctx, input.storeName, POSTER_W / 2, 560, POSTER_W - 200, 92, (px) => `900 ${px}px ${SANS}`, 40)
  // 형광펜 줄 + 한 줄 설명
  const line = '오늘의 게임 · 일정 · 이벤트'
  ctx.font = `800 46px ${SANS}`
  const lw = ctx.measureText(line).width
  ctx.fillStyle = ORANGE
  ctx.globalAlpha = 0.75
  ctx.fillRect(POSTER_W / 2 - lw / 2 - 12, 622, lw + 24, 30)
  ctx.globalAlpha = 1
  ctx.fillStyle = INK
  ctx.fillText(line, POSTER_W / 2, 646)

  // QR: 흰 칸 + 윤곽선 + 오른쪽 아래 그림자
  const { x, y, size } = QR_BOX
  const pad = 44
  ctx.fillStyle = BLUE
  roundRect(ctx, x - pad + 14, y - pad + 14, size + pad * 2, size + pad * 2, 36)
  ctx.fill()
  ctx.fillStyle = '#ffffff'
  roundRect(ctx, x - pad, y - pad, size + pad * 2, size + pad * 2, 36)
  ctx.fill()
  ctx.lineWidth = 6
  ctx.strokeStyle = INK
  ctx.stroke()
  const matrix = qrMatrix(input.url)
  const n = matrix.length
  // 칸 크기를 정수로 맞춰 가장자리가 흐려지지 않게 한다
  const cell = Math.floor(size / n)
  const offset = Math.floor((size - cell * n) / 2)
  ctx.fillStyle = INK
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (matrix[r][c]) ctx.fillRect(x + offset + c * cell, y + offset + r * cell, cell, cell)
    }
  }

  // 안내
  ctx.fillStyle = INK
  fitText(ctx, input.caption, POSTER_W / 2, 1545, POSTER_W - 200, 50, (px) => `800 ${px}px ${SANS}`, 28)
  ctx.fillStyle = '#5a6360'
  fitText(ctx, input.url.replace(/^https?:\/\//, ''), POSTER_W / 2, 1600, POSTER_W - 240, 26, (px) => `500 ${px}px ${SANS}`, 16)
  ctx.fillStyle = ORANGE
  ctx.font = `700 24px ${NUM}`
  ctx.fillText('*  O V E R L A Y  *  H U N T E R  *', POSTER_W / 2, 1655)
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}
