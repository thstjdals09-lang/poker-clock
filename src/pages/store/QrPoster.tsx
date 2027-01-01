// 손님용 QR 포스터: 매장에 붙여 두면 손님이 휴대폰으로 찍어 우리 매장의 게임·일정·이벤트를 본다.
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import emblemLightUrl from '../../assets/brand/emblem-light.webp'
import { useMyStore } from '../../auth/AuthProvider'
import { Button, Card, Field, Input, PageHeader, useAction } from '../../components/ui'
import { POSTER_H, POSTER_W, drawQrPoster } from '../../lib/poster'
import { fontsReady, printCanvas, savePng } from '../../lib/sheet'

const DEFAULT_CAPTION = '휴대폰 카메라로 찍어 보세요'

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => resolve(null)
    img.src = src
  })
}

export default function QrPoster() {
  const store = useMyStore()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [caption, setCaption] = useState(DEFAULT_CAPTION)
  const [ready, setReady] = useState(false)
  const url = `${window.location.origin}${window.location.pathname}#/s/${store.slug}`

  useEffect(() => {
    let alive = true
    void Promise.all([loadImage(emblemLightUrl), fontsReady()]).then(([emblem]) => {
      if (!alive || !canvasRef.current) return
      drawQrPoster(canvasRef.current, { storeName: store.name, url, caption: caption.trim() || DEFAULT_CAPTION, emblem })
      setReady(true)
    })
    return () => {
      alive = false
    }
  }, [store.name, url, caption])

  const [run, busy] = useAction()
  const save = () => run(() => savePng(canvasRef.current!, `${store.name} QR 포스터`))
  const print = () => run(() => printCanvas(canvasRef.current!))

  return (
    <div>
      <PageHeader
        title="QR 포스터"
        description="매장에 붙여 두면 손님이 휴대폰으로 찍어 우리 매장의 게임·일정·이벤트를 봅니다."
        actions={
          <>
            <Button onClick={() => void save()} disabled={!ready || busy} data-testid="poster-save">그림으로 저장</Button>
            <Button variant="primary" onClick={() => void print()} disabled={!ready || busy} data-testid="poster-print">인쇄</Button>
          </>
        }
      />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <Card className="h-fit p-4">
          <Field label="QR 아래에 적을 글">
            <Input value={caption} maxLength={30} onChange={(e) => setCaption(e.target.value)} name="poster_caption" />
          </Field>
          <dl className="mt-4 space-y-2 text-sm">
            <div>
              <dt className="text-xs font-semibold text-ink-300">QR 이 여는 주소</dt>
              <dd className="font-medium break-all text-ink-100" data-testid="poster-url">{url}</dd>
            </div>
          </dl>
          <p className="mt-4 text-xs leading-relaxed text-ink-300">
            매장 이름과 주소는 <Link to="/store/settings" className="font-semibold text-gold-300 underline underline-offset-2">매장·계정 설정</Link>에서 바꿉니다.
            A4 용지에 맞춘 크기이며, 인쇄 창에서 "PDF로 저장"을 고르면 파일로도 남길 수 있습니다.
          </p>
        </Card>
        <div className="min-w-0">
          <canvas
            ref={canvasRef}
            width={POSTER_W}
            height={POSTER_H}
            className="mx-auto block h-auto w-full max-w-md border-2 border-[color:var(--line)] shadow-[5px_5px_0_0_var(--drop)]"
            role="img"
            aria-label={`${store.name} QR 포스터 미리보기`}
            data-testid="poster-canvas"
            data-ready={ready ? '1' : '0'}
          />
        </div>
      </div>
    </div>
  )
}
