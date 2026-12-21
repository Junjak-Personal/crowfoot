import { describe, expect, it } from 'vitest'
import {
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
