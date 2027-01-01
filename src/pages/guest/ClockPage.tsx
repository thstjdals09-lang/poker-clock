// 클락 한 개를 화면 가득. 손님 상세 화면이자 TV·방송용 화면이다.
//   /c/{클락 id}            손님용: 위에 돌아가기 버튼이 잠깐 보인다
//   /c/{클락 id}?tv=1       TV·방송용: 클락만 보인다 (마우스를 움직일 때만 전체 화면 버튼)
//   ?k={열쇠}               비공개 게임을 매장 TV 에 띄울 때 쓰는 링크
import { Link, useParams, useSearchParams } from 'react-router'
import { ClockFace } from '../../components/ClockFace'
import { LiveNote } from '../../components/status'
import { Loading, cx } from '../../components/ui'
import { useClockFeed } from '../../data/hooks'
import { clocksSource } from '../../data/sources'
import { isUuid } from '../../lib/ids'
import { useFullscreen, useIdle, useWakeLock } from '../../lib/tv'

const overlayButton = 'rounded-lg bg-black/65 px-3 py-2 text-sm font-medium text-white backdrop-blur hover:bg-black/85'

export default function ClockPage() {
  const { clockId = '' } = useParams()
  const [params] = useSearchParams()
  const key = params.get('k') ?? ''
  const tv = params.get('tv') === '1'
  const valid = isUuid(clockId)
  const feed = useClockFeed(`clock:${clockId}:${key}`, () => (valid ? clocksSource([clockId], key ? { [clockId]: key } : {}) : null))
  const fullscreen = useFullscreen()
  const idle = useIdle(tv ? 2500 : 4000)
  useWakeLock(true)

  const clock = feed.clocks[0]
  const gone = !valid || (feed.status === 'ready' && !clock)

  // TV·전체 화면에서는 클락만 보인다. 그 밖에는 돌아가기 줄을 클락 위에 따로 둔다 (클락을 가리지 않게).
  const bare = tv || fullscreen.active
  const barButton = 'rounded-md px-2.5 py-1.5 text-sm font-medium text-ink-100 hover:bg-ink-700'

  return (
    <div className={cx('fixed inset-0 flex flex-col bg-black', idle && clock && 'cursor-hidden')}>
      {!bare && (
        <header className="flex flex-none items-center gap-1 border-b border-ink-700 bg-ink-950 px-2 py-1.5">
          <Link to="/" className={barButton}>‹ 전체 현황</Link>
          {clock && <Link to={`/s/${clock.store.slug}`} className={cx(barButton, 'min-w-0 truncate')}>{clock.store.name}</Link>}
          <span className="flex-1" />
          {fullscreen.supported && clock && <button type="button" className={barButton} onClick={fullscreen.toggle}>전체 화면</button>}
        </header>
      )}
      <div className="relative min-h-0 flex-1">
        {clock ? (
          <ClockFace clock={clock} />
        ) : gone ? (
          <div className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center">
            <p className="text-lg font-semibold text-white">볼 수 없는 클락입니다</p>
            <p className="text-sm text-ink-300">삭제되었거나 공개되지 않은 게임입니다. 주소를 다시 확인해 주세요.</p>
            <Link to="/" className={overlayButton}>전체 현황으로</Link>
          </div>
        ) : feed.status === 'error' ? (
          <div className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center">
            <p className="text-sm text-red-200">{feed.error}</p>
            <button type="button" className={overlayButton} onClick={() => void feed.refresh()}>다시 시도</button>
          </div>
        ) : (
          <div className="flex h-full items-center justify-center"><Loading label="클락을 불러오는 중" /></div>
        )}

        {/* 마우스를 움직일 때만 잠깐 보이는 전체 화면 버튼 */}
        {bare && fullscreen.supported && (
          <div className={cx('absolute top-0 right-0 p-3 transition-opacity duration-300', idle ? 'pointer-events-none opacity-0' : 'opacity-100')}>
            <button type="button" className={overlayButton} onClick={fullscreen.toggle}>
              {fullscreen.active ? '전체 화면 끝내기' : '전체 화면'}
            </button>
          </div>
        )}
        {clock && <LiveNote live={feed.live} error={feed.error} className="absolute bottom-3 left-3 bg-black/70" />}
      </div>
    </div>
  )
}
