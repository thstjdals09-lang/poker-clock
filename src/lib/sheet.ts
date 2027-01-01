// 캔버스로 그린 종이(QR 포스터, 스트럭쳐 표)를 그림으로 저장하거나 인쇄한다.
// 화면의 HTML 을 그대로 인쇄하지 않고 그림 한 장을 인쇄하므로, 어느 브라우저에서나 같은 모양으로 나온다.

/** 캔버스에 쓸 글꼴이 준비될 때까지 기다린다 (준비되지 않으면 기본 글꼴로 그려진다) */
export async function fontsReady(): Promise<void> {
  try {
    await Promise.all([
      document.fonts.load('800 40px "Pretendard Variable"', '가A1'),
      document.fonts.load('500 40px "Pretendard Variable"', '가A1'),
      document.fonts.load('700 40px "Oswald"', 'A1'),
    ])
  } catch {
    // 글꼴을 못 받아도 그린다
  }
}

export const SANS = '"Pretendard Variable", Pretendard, system-ui, "Noto Sans KR", sans-serif'
export const NUM = 'Oswald, "Arial Narrow", system-ui, sans-serif'

/** 폭에 맞을 때까지 글자 크기를 줄여서 쓴다. 쓴 글자 크기를 돌려준다 */
export function fitText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxWidth: number, size: number, font: (px: number) => string, min = 14): number {
  let px = size
  ctx.font = font(px)
  while (px > min && ctx.measureText(text).width > maxWidth) {
    px -= 2
    ctx.font = font(px)
  }
  ctx.fillText(text, x, y, maxWidth)
  return px
}

/** 체크무늬 띠 (로고의 고양이 몸통 무늬) */
export function checker(ctx: CanvasRenderingContext2D, y: number, width: number, cell: number, rows: number, dark: string, light: string) {
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c * cell < width; c++) {
      ctx.fillStyle = (r + c) % 2 === 0 ? dark : light
      ctx.fillRect(c * cell, y + r * cell, cell, cell)
    }
  }
}

const safeName = (name: string) => name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'overlay-hunter'

/** PNG 로 내려받는다 */
export function savePng(canvas: HTMLCanvasElement, name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) return reject(new Error('그림을 만들지 못했습니다.'))
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `${safeName(name)}.png`
      document.body.append(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
      resolve()
    }, 'image/png')
  })
}

/** 이 그림 한 장만 인쇄한다 (화면의 나머지는 인쇄에서 뺀다. index.css 의 .oh-print-sheet) */
export function printCanvas(canvas: HTMLCanvasElement): Promise<void> {
  return new Promise((resolve) => {
    const sheet = document.createElement('div')
    sheet.className = 'oh-print-sheet'
    const img = new Image()
    img.alt = ''
    const done = () => {
      window.removeEventListener('afterprint', done)
      document.body.classList.remove('oh-printing')
      sheet.remove()
      resolve()
    }
    img.onload = () => {
      document.body.classList.add('oh-printing')
      window.addEventListener('afterprint', done)
      window.print()
      // afterprint 를 알리지 않는 브라우저를 위해 (인쇄 창이 닫힌 뒤에 실행된다)
      setTimeout(done, 1000)
    }
    img.onerror = done
    img.src = canvas.toDataURL('image/png')
    sheet.append(img)
    document.body.append(sheet)
  })
}
