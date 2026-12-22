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
})
