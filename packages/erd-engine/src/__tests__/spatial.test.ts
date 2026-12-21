import { describe, expect, it } from 'vitest'
import { SpatialIndex } from '../spatial.ts'
import type { Box2D } from '../types.ts'

describe('SpatialIndex (STR R-tree)', () => {
  it('accurately culls viewport rectangles and matches brute-force intersection', () => {
    const index = new SpatialIndex<string>(8)
    const boxes: { id: string; box: Box2D; payload: string }[] = []

    for (let i = 0; i < 300; i++) {
      const col = i % 20
      const row = Math.floor(i / 20)
      boxes.push({
        id: `t_${i}`,
        box: { x: col * 320, y: row * 280, width: 240, height: 200 },
        payload: `t_${i}`,
      })
    }

    index.bulkLoad(boxes)
    expect(index.size).toBe(300)

    const viewport: Box2D = { x: 600, y: 500, width: 900, height: 700 }
    const actual = new Set(index.queryRect(viewport))
    const expected = new Set(
      boxes
        .filter(
          ({ box }) =>
            box.x + box.width >= viewport.x &&
            box.x <= viewport.x + viewport.width &&
            box.y + box.height >= viewport.y &&
            box.y <= viewport.y + viewport.height,
        )
        .map((b) => b.id),
    )

    expect(actual).toEqual(expected)
    expect(actual.size).toBeGreaterThan(0)
    expect(actual.size).toBeLessThan(300)
  })

  it('returns exact hit-test results for point queries and partial marquee boxes', () => {
    const index = new SpatialIndex<string>()
    index.bulkLoad([
      { id: 't1', box: { x: 0, y: 0, width: 200, height: 150 }, payload: 't1' },
      {
        id: 't2',
        box: { x: 300, y: 0, width: 200, height: 150 },
        payload: 't2',
      },
    ])

    expect(index.queryPoint({ x: 100, y: 75 })).toEqual(['t1'])
    expect(index.queryPoint({ x: 250, y: 75 })).toEqual([])

    // Partial marquee clipping only the right edge of t1 and left edge of t2
    const partial = index.queryRect({ x: 190, y: 20, width: 120, height: 40 })
    expect(new Set(partial)).toEqual(new Set(['t1', 't2']))
  })

  it('supports upsert and remove', () => {
    const index = new SpatialIndex<string>()
    index.upsert('a', { x: 10, y: 10, width: 50, height: 50 }, 'a')
    expect(index.queryPoint({ x: 25, y: 25 })).toEqual(['a'])

    index.upsert('a', { x: 500, y: 500, width: 50, height: 50 }, 'a')
    expect(index.queryPoint({ x: 25, y: 25 })).toEqual([])
    expect(index.queryPoint({ x: 525, y: 525 })).toEqual(['a'])

    expect(index.remove('a')).toBe(true)
    expect(index.size).toBe(0)
  })
})
