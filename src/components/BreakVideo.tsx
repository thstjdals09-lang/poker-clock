// 브레이크 영상 한 편을 재생한다 (유튜브 또는 올린 파일).
// 클락과는 완전히 따로 돈다: 영상이 멈추거나 실패해도 클락의 시간 계산에는 영향이 없다.
// 자동 재생은 브라우저가 소리 없이만 허용하는 경우가 많다. 그래서 소리 없이 시작하고 "소리 켜기" 버튼을 둔다.
import { PlayIcon, SoundIcon, SoundOffIcon } from './icons'
import { useCallback, useEffect, useRef, useState } from 'react'
import { youtubeThumb } from '../data/break-video'
import type { VideoInfo } from '../data/types'
import { assetUrl } from '../lib/supabase'
import { cx } from './ui'

export interface BreakVideoProps {
  video: VideoInfo
  /** 끝나면 처음부터 다시 */
  loop: boolean
  /** 소리를 켠 채로 시작해 본다 (브라우저가 막으면 소리 없이 시작) */
  sound: boolean
  /** 조작 버튼을 보일 때 (마우스를 움직였거나 화면을 눌렀을 때) */
  controls: boolean
  /** 영상이 끝났다 (반복이 꺼져 있을 때만) */
  onEnded(): void
  /** 재생하지 못했다 */
  onFailed(): void
  /** 사용자가 영상을 닫았다 */
  onClose(): void
}

/** 이 시간 안에 영상이 준비되지 않으면 실패로 보고 클락 화면으로 돌아간다 */
const LOAD_TIMEOUT_MS = 15000
const YOUTUBE_ORIGINS = ['https://www.youtube-nocookie.com', 'https://www.youtube.com']

const button = 'rounded-lg bg-black/70 px-3 py-2 text-sm font-semibold text-white backdrop-blur hover:bg-black/90'

interface Player {
  setMuted(muted: boolean): void
  play(): void
}

function FilePlayer({ video, loop, sound, onEnded, onFailed, onMuted, onNeedsTap, register }: {
  video: VideoInfo
  loop: boolean
  sound: boolean
  onEnded(): void
  onFailed(): void
  onMuted(muted: boolean): void
  onNeedsTap(needs: boolean): void
  register(player: Player | null): void
}) {
  const ref = useRef<HTMLVideoElement>(null)
  const src = assetUrl('videos', video.path)
  const poster = assetUrl('images', video.thumb) ?? undefined

  useEffect(() => {
    const el = ref.current
    if (!el || !src) {
      onFailed()
      return
    }
    let alive = true
    const start = async () => {
      el.muted = !sound
      onMuted(el.muted)
      try {
        await el.play()
      } catch {
        if (!alive) return
        // 소리 있는 자동 재생을 브라우저가 막았다: 소리 없이 다시
        el.muted = true
        onMuted(true)
        try {
          await el.play()
        } catch {
          if (alive) onNeedsTap(true)
        }
      }
    }
    void start()
    const timer = setTimeout(() => {
      if (alive && el.readyState < 2) onFailed()
    }, LOAD_TIMEOUT_MS)
    register({
      setMuted: (muted) => {
        el.muted = muted
        onMuted(muted)
      },
      play: () => {
        void el.play().then(() => onNeedsTap(false)).catch(() => {})
      },
    })
    return () => {
      alive = false
      clearTimeout(timer)
      register(null)
    }
    // 영상이 바뀔 때만 다시 시작한다 (부모가 key 로 새로 만든다)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src])

  if (!src) return null
  return (
    <video
      ref={ref}
      src={src}
      poster={poster}
      loop={loop}
      playsInline
      preload="auto"
      className="absolute inset-0 size-full bg-black object-contain"
      onEnded={onEnded}
      onError={onFailed}
      onPlaying={() => onNeedsTap(false)}
      data-testid="break-video-file"
    />
  )
}

function YoutubePlayer({ video, loop, sound, onEnded, onFailed, onMuted, register }: {
  video: VideoInfo
  loop: boolean
  sound: boolean
  onEnded(): void
  onFailed(): void
  onMuted(muted: boolean): void
  register(player: Player | null): void
}) {
  const ref = useRef<HTMLIFrameElement>(null)
  const id = video.youtube_id ?? ''
  const params = new URLSearchParams({
    autoplay: '1', mute: sound ? '0' : '1', playsinline: '1', rel: '0', enablejsapi: '1', controls: '1', origin: window.location.origin,
  })
  if (loop) {
    params.set('loop', '1')
    params.set('playlist', id)
  }
  // 주소는 처음 한 번만 정한다 (다시 그려도 영상이 처음부터 다시 시작하지 않게)
  const [src] = useState(() => `https://www.youtube-nocookie.com/embed/${id}?${params.toString()}`)

  useEffect(() => {
    const frame = ref.current
    if (!frame) return
    let heard = false
    let playing = false
    let done = false

    const send = (message: object) => {
      try {
        frame.contentWindow?.postMessage(JSON.stringify({ ...message, id: 1, channel: 'widget' }), 'https://www.youtube-nocookie.com')
      } catch {
        // 아직 열리지 않은 창: 다음 시도에서 보낸다
      }
    }
    const command = (func: string, args: unknown[] = []) => send({ event: 'command', func, args })

    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.contentWindow || !YOUTUBE_ORIGINS.includes(e.origin)) return
      let data: { event?: string; info?: unknown }
      try {
        data = typeof e.data === 'string' ? JSON.parse(e.data) : e.data
      } catch {
        return
      }
      if (!data || typeof data !== 'object') return
      if (!heard) {
        heard = true
        command('addEventListener', ['onStateChange'])
        command('addEventListener', ['onError'])
      }
      if (data.event === 'onError') {
        if (!done) onFailed()
        done = true
        return
      }
      const info = data.info
      const state = data.event === 'onStateChange' && typeof info === 'number'
        ? info
        : info && typeof info === 'object' && typeof (info as { playerState?: unknown }).playerState === 'number'
          ? (info as { playerState: number }).playerState
          : null
      if (info && typeof info === 'object' && typeof (info as { muted?: unknown }).muted === 'boolean') onMuted((info as { muted: boolean }).muted)
      if (state === 1) playing = true
      if (state === 0 && !loop && !done) {
        done = true
        onEnded()
      }
    }
    window.addEventListener('message', onMessage)

    // 유튜브 플레이어에게 "듣고 있다"고 알려야 상태를 보내 준다. 준비될 때까지 되풀이한다.
    const hello = setInterval(() => {
      if (heard) clearInterval(hello)
      else send({ event: 'listening' })
    }, 400)
    // 소리를 켠 자동 재생이 막혔으면 소리 없이 다시 시작한다
    const retryMuted = setTimeout(() => {
      if (!sound || playing || done) return
      command('mute')
      command('playVideo')
      onMuted(true)
    }, 4500)
    // 플레이어가 끝내 응답하지 않으면 (인터넷 끊김·차단) 클락 화면으로 돌아간다
    const giveUp = setTimeout(() => {
      if (!heard && !done) {
        done = true
        onFailed()
      }
    }, LOAD_TIMEOUT_MS)

    onMuted(!sound)
    register({
      setMuted: (muted) => {
        command(muted ? 'mute' : 'unMute')
        if (!muted) command('setVolume', [100])
        onMuted(muted)
      },
      play: () => command('playVideo'),
    })
    return () => {
      window.removeEventListener('message', onMessage)
      clearInterval(hello)
      clearTimeout(retryMuted)
      clearTimeout(giveUp)
      register(null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src])

  return (
    <iframe
      ref={ref}
      src={src}
      title={video.title}
      allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
      allowFullScreen
      referrerPolicy="strict-origin-when-cross-origin"
      className="absolute inset-0 size-full border-0 bg-black"
      style={{ backgroundImage: `url("${youtubeThumb(id)}")`, backgroundSize: 'cover', backgroundPosition: 'center' }}
      data-testid="break-video-youtube"
    />
  )
}

export function BreakVideo({ video, loop, sound, controls, onEnded, onFailed, onClose }: BreakVideoProps) {
  const box = useRef<HTMLDivElement>(null)
  const player = useRef<Player | null>(null)
  const [muted, setMuted] = useState(!sound)
  const [needsTap, setNeedsTap] = useState(false)
  const [full, setFull] = useState(false)
  const register = useCallback((p: Player | null) => {
    player.current = p
  }, [])

  useEffect(() => {
    const onChange = () => setFull(document.fullscreenElement === box.current)
    document.addEventListener('fullscreenchange', onChange)
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [])

  const toggleFull = () => {
    const el = box.current
    if (!el) return
    if (document.fullscreenElement === el) void document.exitFullscreen().catch(() => {})
    else void el.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => {})
  }
  const canFull = typeof document.documentElement.requestFullscreen === 'function'

  return (
    <div ref={box} data-theme="dark" className="absolute inset-0 bg-black" data-testid="break-video" data-muted={muted ? '1' : '0'}>
      {video.source === 'youtube' ? (
        <YoutubePlayer video={video} loop={loop} sound={sound} onEnded={onEnded} onFailed={onFailed} onMuted={setMuted} register={register} />
      ) : (
        <FilePlayer video={video} loop={loop} sound={sound} onEnded={onEnded} onFailed={onFailed} onMuted={setMuted} onNeedsTap={setNeedsTap} register={register} />
      )}

      {/* 자동 재생이 아예 막힌 기기: 눌러서 시작 */}
      {needsTap && (
        <button
          type="button"
          onClick={() => player.current?.play()}
          className="absolute inset-0 flex items-center justify-center bg-black/55 text-white"
          data-testid="break-video-play"
        >
          <span className="rounded-full bg-white/15 px-8 py-4 text-xl font-bold backdrop-blur"><PlayIcon /> 영상 재생</span>
        </button>
      )}

      <div className={cx('absolute top-0 right-0 flex flex-wrap justify-end gap-2 p-3 transition-opacity duration-300', controls || needsTap ? 'opacity-100' : 'pointer-events-none opacity-0')}>
        <button type="button" className={button} onClick={() => player.current?.setMuted(!muted)} data-testid="break-video-sound">
          {muted ? <><SoundOffIcon /> 소리 켜기</> : <><SoundIcon /> 소리 끄기</>}
        </button>
        {canFull && <button type="button" className={button} onClick={toggleFull}>{full ? '영상 작게' : '영상 크게'}</button>}
        <button type="button" className={button} onClick={onClose} data-testid="break-video-close">영상 닫기</button>
      </div>
    </div>
  )
}
