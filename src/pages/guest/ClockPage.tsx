// 클락 한 개를 화면 가득. 손님 상세 화면이자 TV·방송용 화면이다.
//   /c/{클락 id}            손님용: 위에 돌아가기 버튼이 잠깐 보인다
//   /c/{클락 id}?tv=1       TV·방송용: 클락만 보인다 (마우스를 움직일 때만 전체 화면 버튼)
//   ?k={열쇠}               비공개 게임을 매장 TV 에 띄울 때 쓰는 링크
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, useParams, useSearchParams } from 'react-router'
import { AlertSoundButton } from '../../components/AlertSoundButton'
import { BreakVideo } from '../../components/BreakVideo'
import { ClockFace } from '../../components/ClockFace'
import { GameInfo } from '../../components/GameInfo'
import { PlayIcon } from '../../components/icons'
import { LiveNote } from '../../components/status'
import { Loading, cx } from '../../components/ui'
import { pickBreakVideo, sanitizeBreakVideo } from '../../data/break-video'
import { useClockFeed, useClockView } from '../../data/hooks'
import { clocksSource } from '../../data/sources'
import { clockTitle, type ClockData } from '../../data/types'
import { isUuid } from '../../lib/ids'
import { trackView } from '../../lib/track'
import { useFullscreen, useIdle, useWakeLock } from '../../lib/tv'

const overlayButton = 'rounded-lg bg-black/65 px-3 py-2 text-sm font-medium text-white backdrop-blur hover:bg-black/85'
const barButton = 'rounded-md px-2.5 py-1.5 text-sm font-medium text-ink-100 hover:bg-ink-700'

/**
 * 이번 브레이크의 영상. 브레이크가 시작되면 (자동 재생이 켜져 있을 때) 저절로 나오고, 브레이크가 끝나면 저절로 사라진다.
 * 영상이 끝났거나 실패했거나 닫았으면 클락만 보이고, "브레이크 영상" 버튼으로 다시 틀 수 있다.
 */
function useBreakMedia(clock: ClockData, controls: boolean) {
  const view = useClockView(clock)
  const video = pickBreakVideo(clock, view)
  const setting = useMemo(() => sanitizeBreakVideo(clock.break_video), [clock.break_video])
  // 브레이크(와 영상)가 바뀌면 상태도 처음으로 돌아간다
  const key = video ? `${clock.id}:${view.index}:${view.adhocBreak ? 'a' : 'b'}:${video.id}` : ''
  const [saved, setSaved] = useState({ key: '', on: false, note: '', starts: 0 })
  // 브레이크가 끝나면(key 가 비면) 기억한 상태를 버린다. 같은 레벨에서 브레이크를 한 번 더 해도 처음부터 다시 시작하도록.
  const state = saved.key === key ? saved : { key, on: setting.autoplay, note: '', starts: 0 }
  if (saved.key !== key) setSaved(state)
  const set = (on: boolean, note = '') => setSaved({ key, on, note, starts: state.starts + (on ? 1 : 0) })

  // 실패 안내는 잠깐만 보인다
  const note = state.note
  useEffect(() => {
    if (!note) return
    const timer = setTimeout(() => setSaved((s) => (s.key === key ? { ...s, note: '' } : s)), 8000)
    return () => clearTimeout(timer)
  }, [note, key])

  const playing = video !== null && state.on
  const media = playing ? (
    <BreakVideo
      key={`${key}:${state.starts}`}
      video={video}
      loop={setting.loop}
      // 직접 눌러 튼 영상은 소리를 켠 채 시작한다 (누른 뒤라 브라우저가 허용한다)
      sound={setting.sound || state.starts > 0}
      controls={controls}
      onEnded={() => set(false)}
      onFailed={() => set(false, '영상을 재생하지 못해 클락 화면으로 돌아왔습니다.')}
      onClose={() => set(false)}
    />
  ) : undefined
  return { media, video, playing, note, play: () => set(true) }
}

function Frame({ bar, idle, children }: { bar: ReactNode; idle: boolean; children: ReactNode }) {
  return (
    <div data-theme="dark" className={cx('fixed inset-0 flex flex-col bg-black', idle && 'cursor-hidden')}>
      {bar}
      <div className="relative min-h-0 flex-1">{children}</div>
    </div>
  )
}

function Live({ clock, tv, live, error }: { clock: ClockData; tv: boolean; live: boolean; error: string | null }) {
  const fullscreen = useFullscreen()
  const idle = useIdle(tv ? 2500 : 4000)
  const bv = useBreakMedia(clock, !idle)
  // TV·전체 화면에서는 클락만 보인다. 그 밖에는 돌아가기 줄을 클락 위에 따로 둔다 (클락을 가리지 않게).
  const bare = tv || fullscreen.active
  // 손님이 연 게임 화면만 센다 (매장의 TV 화면은 세지 않는다)
  useEffect(() => {
    if (!tv) trackView('clock', clock.store_id)
  }, [tv, clock.store_id])
  const canPlay = bv.video !== null && !bv.playing
  const [info, setInfo] = useState(false)

  // 창으로 여러 개 띄웠을 때 작업 표시줄에서 어느 게임인지 알 수 있게 창 제목을 게임 이름으로 바꾼다
  const title = `${clockTitle(clock)} · ${clock.store.name}`
  useEffect(() => {
    const before = document.title
    document.title = title
    return () => {
      document.title = before
    }
  }, [title])

  return (
    <Frame
      idle={idle}
      bar={!bare && (
        <header className="flex flex-none items-center gap-1 border-b border-ink-700 bg-ink-950 px-2 py-1.5">
          <Link to="/" className={barButton}>‹ 전체 매장</Link>
          <Link to={`/s/${clock.store.slug}`} className={cx(barButton, 'min-w-0 truncate')}>{clock.store.name}</Link>
          <span className="flex-1" />
          <button type="button" className={cx(barButton, 'whitespace-nowrap')} onClick={() => setInfo(true)} data-testid="game-info-open">게임 정보</button>
          {canPlay && <button type="button" className={cx(barButton, 'whitespace-nowrap text-gold-300')} onClick={bv.play} data-testid="break-video-open"><PlayIcon /> 브레이크 영상</button>}
          <AlertSoundButton className={cx(barButton, 'whitespace-nowrap')} />
          {fullscreen.supported && <button type="button" className={cx(barButton, 'whitespace-nowrap')} onClick={fullscreen.toggle}>전체 화면</button>}
        </header>
      )}
    >
      <ClockFace clock={clock} media={bv.media} alerts />

      {/* 마우스를 움직일 때만 잠깐 보이는 버튼. 위쪽은 알림 띠와 영상 버튼이 쓰므로 오른쪽 아래에 둔다 */}
      {bare && (
        <div className={cx('absolute right-0 bottom-0 flex flex-wrap justify-end gap-2 p-3 transition-opacity duration-300', idle ? 'pointer-events-none opacity-0' : 'opacity-100')}>
          <AlertSoundButton className={overlayButton} />
          {canPlay && <button type="button" className={overlayButton} onClick={bv.play} data-testid="break-video-open"><PlayIcon /> 브레이크 영상</button>}
          {fullscreen.supported && (
            <button type="button" className={overlayButton} onClick={fullscreen.toggle}>
              {fullscreen.active ? '전체 화면 끝내기' : '전체 화면'}
            </button>
          )}
        </div>
      )}
      <div className="absolute bottom-3 left-3 flex flex-col items-start gap-2">
        {bv.note && <p className="rounded-lg bg-black/75 px-3 py-2 text-sm text-amber-200" role="status" data-testid="break-video-note">{bv.note}</p>}
        <LiveNote live={live} error={error} className="bg-black/70" />
      </div>
      {info && !bare && <GameInfo clock={clock} onClose={() => setInfo(false)} />}
    </Frame>
  )
}

export default function ClockPage() {
  const { clockId = '' } = useParams()
  const [params] = useSearchParams()
  const key = params.get('k') ?? ''
  const tv = params.get('tv') === '1'
  const valid = isUuid(clockId)
  const feed = useClockFeed(`clock:${clockId}:${key}`, () => (valid ? clocksSource([clockId], key ? { [clockId]: key } : {}) : null))
  useWakeLock(true)

  const clock = feed.clocks[0]
  if (clock) return <Live clock={clock} tv={tv} live={feed.live} error={feed.error} />

  const gone = !valid || feed.status === 'ready'
  return (
    <Frame
      idle={false}
      bar={!tv && (
        <header className="flex flex-none items-center gap-1 border-b border-ink-700 bg-ink-950 px-2 py-1.5">
          <Link to="/" className={barButton}>‹ 전체 매장</Link>
        </header>
      )}
    >
      {gone ? (
        <div className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center">
          <p className="text-lg font-semibold text-white">볼 수 없는 클락입니다</p>
          <p className="text-sm text-ink-300">삭제되었거나 공개되지 않은 게임입니다. 주소를 다시 확인해 주세요.</p>
          <Link to="/" className={overlayButton}>전체 매장으로</Link>
        </div>
      ) : feed.status === 'error' ? (
        <div className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center">
          <p className="text-sm text-red-200">{feed.error}</p>
          <button type="button" className={overlayButton} onClick={() => void feed.refresh()}>다시 시도</button>
        </div>
      ) : (
        <div className="flex h-full items-center justify-center"><Loading label="클락을 불러오는 중" /></div>
      )}
    </Frame>
  )
}
