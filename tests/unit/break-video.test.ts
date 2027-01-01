import { describe, expect, it } from 'vitest'
import { pickBreakVideo, sanitizeBreakVideo, youtubeIdOf } from '../../src/data/break-video.ts'
import type { VideoInfo } from '../../src/data/types.ts'
import type { Segment } from '../../src/engine/clock.ts'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const video = (n: number): VideoInfo => ({ id: id(n), title: `V${n}`, source: 'youtube', youtube_id: 'dQw4w9WgXcQ', path: null, thumb: null })
const B = (n: number, vid: string | null = null): Segment => ({ k: 'B', n, d: 600, note: '', vid })
const L: Segment = { k: 'L', n: 1, sb: 100, bb: 200, ante: 0, d: 1200, note: '' }

const onBreak = (segment: Segment, index = 2) => ({ isBreak: true, adhocBreak: false, status: 'running' as const, segment, index })
const adhoc = (index: number) => ({ isBreak: true, adhocBreak: true, status: 'running' as const, segment: L, index })

describe('youtubeIdOf', () => {
  it.each([
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s&list=PL123', 'dQw4w9WgXcQ'],
    ['https://youtu.be/dQw4w9WgXcQ?si=abc', 'dQw4w9WgXcQ'],
    ['youtu.be/dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://m.youtube.com/watch?v=dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://www.youtube.com/shorts/dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://www.youtube.com/embed/dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://www.youtube.com/live/dQw4w9WgXcQ?feature=share', 'dQw4w9WgXcQ'],
    ['  dQw4w9WgXcQ  ', 'dQw4w9WgXcQ'],
  ])('%s', (input, expected) => {
    expect(youtubeIdOf(input)).toBe(expected)
  })

  it.each([
    '', 'hello', 'https://example.com/watch?v=dQw4w9WgXcQ', 'https://www.youtube.com/watch?v=short', 'https://www.youtube.com/channel/UC123',
    'https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ', 'javascript:alert(1)',
  ])('알아볼 수 없는 주소: %s', (input) => {
    expect(youtubeIdOf(input)).toBeNull()
  })
})

describe('sanitizeBreakVideo', () => {
  it('값이 없거나 이상하면 영상 없음', () => {
    expect(sanitizeBreakVideo(null)).toEqual({ mode: 'none', ids: [], loop: true, autoplay: true, sound: false })
    expect(sanitizeBreakVideo('x').mode).toBe('none')
    expect(sanitizeBreakVideo({ mode: 'weird', ids: 'no' })).toMatchObject({ mode: 'none', ids: [] })
  })

  it('영상 id 는 형식이 맞는 것만, 겹치지 않게 남긴다', () => {
    const s = sanitizeBreakVideo({ mode: 'sequence', ids: [id(1), 'nope', id(1), 7, id(2)], loop: false, autoplay: false, sound: true })
    expect(s).toEqual({ mode: 'sequence', ids: [id(1), id(2)], loop: false, autoplay: false, sound: true })
  })
})

describe('pickBreakVideo', () => {
  const videos = [video(1), video(2), video(3)]
  const clock = (break_video: unknown, list = videos) => ({ id: id(99), videos: list, break_video })

  it('브레이크가 아니면 없다', () => {
    const c = clock({ mode: 'single', ids: [id(1)] })
    expect(pickBreakVideo(c, { isBreak: false, adhocBreak: false, status: 'running', segment: L, index: 0 })).toBeNull()
    expect(pickBreakVideo(c, { ...onBreak(B(1)), status: 'finished' })).toBeNull()
  })

  it('영상 없음 설정이면 없다', () => {
    expect(pickBreakVideo(clock({ mode: 'none', ids: [id(1)] }), onBreak(B(1)))).toBeNull()
  })

  it('한 영상만: 고른 첫 영상', () => {
    expect(pickBreakVideo(clock({ mode: 'single', ids: [id(2), id(1)] }), onBreak(B(3)))?.id).toBe(id(2))
  })

  it('차례로: 브레이크 번호대로 돌아가며', () => {
    const c = clock({ mode: 'sequence', ids: [id(3), id(1)] })
    expect([1, 2, 3, 4].map((n) => pickBreakVideo(c, onBreak(B(n)))?.id)).toEqual([id(3), id(1), id(3), id(1)])
  })

  it('무작위: 같은 브레이크는 언제나 같은 영상, 고른 영상 안에서만', () => {
    const c = clock({ mode: 'random', ids: [id(1), id(2), id(3)] })
    const picks = Array.from({ length: 40 }, (_, n) => pickBreakVideo(c, onBreak(B(n + 1)))!.id)
    expect(picks).toEqual(Array.from({ length: 40 }, (_, n) => pickBreakVideo(c, onBreak(B(n + 1)))!.id))
    expect(new Set(picks).size).toBeGreaterThan(1)
    for (const p of picks) expect([id(1), id(2), id(3)]).toContain(p)
  })

  it('스트럭쳐에서 브레이크에 지정한 영상이 먼저다 (설정이 영상 없음이어도)', () => {
    expect(pickBreakVideo(clock({ mode: 'single', ids: [id(1)] }), onBreak(B(1, id(3))))?.id).toBe(id(3))
    expect(pickBreakVideo(clock({ mode: 'none' }), onBreak(B(1, id(2))))?.id).toBe(id(2))
  })

  it('꺼 두었거나 지운 영상(서버가 목록에서 뺀 것)은 건너뛴다', () => {
    const only2 = [video(2)]
    expect(pickBreakVideo(clock({ mode: 'single', ids: [id(1), id(2)] }, only2), onBreak(B(1)))?.id).toBe(id(2))
    expect(pickBreakVideo(clock({ mode: 'single', ids: [id(1)] }, only2), onBreak(B(1)))).toBeNull()
    // 브레이크에 지정한 영상이 없어졌으면 토너먼트 설정으로
    expect(pickBreakVideo(clock({ mode: 'single', ids: [id(2)] }, only2), onBreak(B(1, id(3))))?.id).toBe(id(2))
  })

  it('즉석 브레이크에도 토너먼트 설정의 영상이 나온다', () => {
    const c = clock({ mode: 'sequence', ids: [id(1), id(2)] })
    expect(pickBreakVideo(c, adhoc(0))?.id).toBe(id(1))
    expect(pickBreakVideo(c, adhoc(1))?.id).toBe(id(2))
  })
})
