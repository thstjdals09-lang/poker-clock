import { describe, expect, it } from 'vitest'
import { autoColumns, insideArea, packRect, sanitizeRect, tileRects, windowName, type Rect } from '../../src/lib/window-layout.ts'

const FHD: Rect = { x: 0, y: 0, w: 1920, h: 1040 }

/** 두 칸이 겹치는 넓이 */
const overlap = (a: Rect, b: Rect) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))

describe('tileRects: 창을 화면에 바둑판으로 나눠 놓는다', () => {
  it('개수에 맞춰 열 수를 정한다', () => {
    expect([1, 2, 3, 4, 5, 9, 10, 12].map(autoColumns)).toEqual([1, 2, 2, 2, 3, 3, 4, 4])
  })

  it('창 하나는 화면 전체를 쓴다', () => {
    expect(tileRects(1, 0, FHD)).toEqual([FHD])
  })

  it('창 4개는 2 × 2 로 나뉜다', () => {
    expect(tileRects(4, 0, FHD)).toEqual([
      { x: 0, y: 0, w: 960, h: 520 }, { x: 960, y: 0, w: 960, h: 520 },
      { x: 0, y: 520, w: 960, h: 520 }, { x: 960, y: 520, w: 960, h: 520 },
    ])
  })

  it('열 수를 정하면 그대로 따르고, 창보다 열이 많으면 창 수만큼만 나눈다', () => {
    expect(tileRects(3, 3, FHD).map((r) => [r.x, r.y, r.w, r.h])).toEqual([[0, 0, 640, 1040], [640, 0, 640, 1040], [1280, 0, 640, 1040]])
    expect(tileRects(2, 6, FHD).map((r) => r.w)).toEqual([960, 960])
    expect(tileRects(3, 1, FHD).map((r) => r.y)).toEqual([0, 346, 692])
  })

  it('몇 개든 서로 겹치지 않고 화면 밖으로 나가지 않는다 (왼쪽·위가 0 이 아닌 보조 모니터 포함)', () => {
    const second: Rect = { x: -1920, y: 40, w: 1920, h: 1040 }
    for (const area of [FHD, second, { x: 0, y: 0, w: 1366, h: 728 }]) {
      for (let count = 1; count <= 12; count++) {
        for (const cols of [0, 1, 2, 3, 4, 5, 6]) {
          const tiles = tileRects(count, cols, area)
          expect(tiles.length).toBe(count)
          for (const t of tiles) expect(insideArea(t, area, 0), `${count}개 ${cols}열 ${JSON.stringify(t)}`).toBe(true)
          for (let i = 0; i < count; i++) for (let j = i + 1; j < count; j++) expect(overlap(tiles[i], tiles[j]), `${count}개 ${cols}열 ${i}·${j}`).toBe(0)
        }
      }
    }
  })

  it('창이 없으면 자리도 없다', () => {
    expect(tileRects(0, 0, FHD)).toEqual([])
  })
})

describe('sanitizeRect: 저장해 둔 창 자리', () => {
  it('[x, y, 너비, 높이] 를 읽고 다시 같은 모양으로 쓴다', () => {
    const rect = sanitizeRect([1920, 0, 1920.4, 1080])
    expect(rect).toEqual({ x: 1920, y: 0, w: 1920, h: 1080 })
    expect(packRect(rect!)).toEqual([1920, 0, 1920, 1080])
    expect(sanitizeRect([-1920, -200, 800, 600])).toEqual({ x: -1920, y: -200, w: 800, h: 600 })   // 왼쪽·위에 붙인 모니터
  })

  it('모양이 틀리거나 터무니없는 값은 버린다', () => {
    for (const bad of [null, 'x', {}, [1, 2, 3], [1, 2, 3, 4, 5], [0, 0, '800', 600], [0, 0, NaN, 600], [0, 0, 50, 600], [0, 0, 800, 20], [0, 0, 99999, 600], [900000, 0, 800, 600]]) {
      expect(sanitizeRect(bad), JSON.stringify(bad)).toBeNull()
    }
  })
})

describe('창 이름', () => {
  it('같은 클락은 늘 같은 이름이라 다시 열어도 창이 하나 더 생기지 않는다', () => {
    const id = '0b9f3c1e-1111-4222-8333-444455556666'
    expect(windowName('view', id)).toBe(`pc-view-${id}`)
    expect(windowName('ctl', id)).toBe(`pc-ctl-${id}`)
    expect(windowName('view', id)).not.toBe(windowName('ctl', id))
  })
})
