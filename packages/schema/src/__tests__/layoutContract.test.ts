import { describe, expect, it } from 'vitest'
import {
  computeGroupBoxFromMemberRects,
  estimateTableHeight,
  LAYOUT_METRICS,
  parseGroupsDocument,
  parseLayoutDocument,
  parseMemosDocument,
  parsePlanDocument,
} from '../layout-contract/index.ts'

describe('layout-contract', () => {
  it('computes deterministic table height from SSOT metrics', () => {
    expect(estimateTableHeight(10)).toBe(
      LAYOUT_METRICS.HEADER_HEIGHT + 10 * LAYOUT_METRICS.ROW_HEIGHT,
    )
  })

  it('computes group backdrop and outer header bounds from SSOT metrics', () => {
    expect(computeGroupBoxFromMemberRects([])).toBeNull()

    const bounds = computeGroupBoxFromMemberRects([
      { x: 100, y: 200, width: 220, height: 120 },
      { x: 400, y: 260, width: 240, height: 150 },
    ])
    expect(bounds).not.toBeNull()
    const pad = LAYOUT_METRICS.GROUP_PADDING
    const headerTop =
      LAYOUT_METRICS.GROUP_HEADER_HEIGHT + LAYOUT_METRICS.GROUP_HEADER_OFFSET_Y
    expect(bounds?.box).toEqual({
      x: 100 - pad,
      y: 200 - pad,
      width: 640 - 100 + pad * 2,
      height: 410 - 200 + pad * 2,
    })
    expect(bounds?.outerBox).toEqual({
      x: 100 - pad,
      y: 200 - pad - headerTop,
      width: 640 - 100 + pad * 2,
      height: 410 - 200 + pad * 2 + headerTop,
    })
  })

  it('validates v1-compatible layout, groups, memos, and plan sidecars', () => {
    const layout = parseLayoutDocument({
      users: { x: 100, y: 200, color: 'sky' },
      orders: { x: 460, y: 200, color: 'unknown_color' },
    })
    expect(layout.ok).toBe(true)
    if (layout.ok) {
      expect(layout.value['users']?.color).toBe('sky')
      expect(layout.value['orders']?.color).toBeUndefined()
    }

    const groups = parseGroupsDocument([
      {
        id: 'core',
        name: 'Core',
        tableNames: ['users', 'orders'],
        color: 'teal',
      },
    ])
    expect(groups.ok).toBe(true)

    const memos = parseMemosDocument([
      { id: 'm1', text: 'Overview', x: 0, y: -200, width: 300, height: 120 },
    ])
    expect(memos.ok).toBe(true)
    if (memos.ok) {
      expect(memos.value[0]?.fontSize).toBe(
        LAYOUT_METRICS.DEFAULT_MEMO_FONT_SIZE,
      )
    }

    const plan = parsePlanDocument({
      groups: [{ name: 'Core', tables: ['users', 'orders'], color: 'gold' }],
    })
    expect(plan.ok).toBe(true)
  })

  it('maps all 12 v1 sidecar colours (including red, yellow, blue, mint, sand) to valid v2 keys', () => {
    const v1Colors = [
      ['green', 'green'],
      ['mint', 'green'],
      ['teal', 'teal'],
      ['sky', 'sky'],
      ['blue', 'indigo'],
      ['steel', 'steel'],
      ['sand', 'gold'],
      ['yellow', 'gold'],
      ['gold', 'gold'],
      ['orange', 'orange'],
      ['vermilion', 'vermilion'],
      ['red', 'rose'],
    ] as const

    const rawLayout = Object.fromEntries(
      v1Colors.map(([v1Color], idx) => [
        `t_${idx}`,
        { x: idx * 100, y: 0, color: v1Color },
      ]),
    )
    const rawGroups = v1Colors.map(([v1Color], idx) => ({
      id: `g_${idx}`,
      name: `Group ${idx}`,
      tableNames: [`t_${idx}`],
      color: v1Color,
    }))
    const rawMemos = v1Colors.map(([v1Color], idx) => ({
      id: `m_${idx}`,
      text: `Memo ${idx}`,
      x: 0,
      y: idx * 100,
      width: 200,
      height: 100,
      color: v1Color,
    }))

    const layout = parseLayoutDocument(rawLayout)
    const groups = parseGroupsDocument(rawGroups)
    const memos = parseMemosDocument(rawMemos)

    expect(layout.ok).toBe(true)
    expect(groups.ok).toBe(true)
    expect(memos.ok).toBe(true)

    if (layout.ok && groups.ok && memos.ok) {
      for (let i = 0; i < v1Colors.length; i++) {
        const expected = v1Colors[i]?.[1]
        expect(layout.value[`t_${i}`]?.color).toBe(expected)
        expect(groups.value[i]?.color).toBe(expected)
        expect(memos.value[i]?.color).toBe(expected)
      }
    }
  })
})
