import { describe, expect, it } from 'vitest'
import {
  computeGroupMetrics,
  computeTableMetrics,
  GEOMETRY_CONSTANTS,
  getColumnPortPosition,
  resolveRelationEndpoints,
} from '../geometry.ts'
import type { ErdGroup, ErdRelation, ErdTable } from '../types.ts'

const mockMeasure = (text: string) => text.length * 7
const fonts = {
  header: '600 13px sans',
  column: '400 12px sans',
  type: '400 11px mono',
}

const makeTable = (
  id: string,
  x: number,
  y: number,
  colNames: string[],
): ErdTable => ({
  id,
  name: id,
  x,
  y,
  comment: null,
  columns: colNames.map((name, idx) => ({
    name,
    type: 'uuid',
    notNull: true,
    isPrimaryKey: idx === 0,
    isForeignKey: idx === 1,
    defaultValue: null,
    comment: null,
  })),
})

describe('geometry', () => {
  it('computes deterministic table height and O(1) column port coordinates', () => {
    const table = makeTable('users', 100, 200, [
      'id',
      'org_id',
      'email',
      'status',
    ])
    const metrics = computeTableMetrics(table, mockMeasure, fonts)

    expect(metrics.box.x).toBe(100)
    expect(metrics.box.y).toBe(200)
    expect(metrics.box.width).toBeGreaterThanOrEqual(
      GEOMETRY_CONSTANTS.MIN_TABLE_WIDTH,
    )
    expect(metrics.box.height).toBe(
      GEOMETRY_CONSTANTS.HEADER_HEIGHT + 4 * GEOMETRY_CONSTANTS.ROW_HEIGHT,
    )

    const rightPort = getColumnPortPosition(metrics, 'email', 'right', false)
    expect(rightPort.x).toBe(
      metrics.box.x + metrics.box.width + GEOMETRY_CONSTANTS.PORT_OFFSET,
    )
    expect(rightPort.y).toBe(
      200 +
        GEOMETRY_CONSTANTS.HEADER_HEIGHT +
        2.5 * GEOMETRY_CONSTANTS.ROW_HEIGHT,
    )

    const collapsedPort = getColumnPortPosition(metrics, 'email', 'left', true)
    expect(collapsedPort.x).toBe(metrics.box.x - GEOMETRY_CONSTANTS.PORT_OFFSET)
    expect(collapsedPort.y).toBe(200 + GEOMETRY_CONSTANTS.HEADER_HEIGHT * 0.5)
  })

  it('connects right-to-left when source is left of target and flips when reversed', () => {
    const left = makeTable('orgs', 0, 0, ['id', 'name'])
    const right = makeTable('users', 500, 50, ['id', 'org_id'])
    const mLeft = computeTableMetrics(left, mockMeasure, fonts)
    const mRight = computeTableMetrics(right, mockMeasure, fonts)

    const rel: ErdRelation = {
      id: 'fk_1',
      sourceTable: 'orgs',
      sourceColumn: 'id',
      targetTable: 'users',
      targetColumn: 'org_id',
      cardinality: 'ONE_TO_MANY',
    }

    const forward = resolveRelationEndpoints(rel, mLeft, mRight, false)
    expect(forward.sourceSide).toBe('right')
    expect(forward.targetSide).toBe('left')
    expect(forward.source.x).toBeLessThan(forward.target.x)

    const reversed = resolveRelationEndpoints(rel, mRight, mLeft, false)
    expect(reversed.sourceSide).toBe('left')
    expect(reversed.targetSide).toBe('right')
    expect(reversed.source.x).toBeGreaterThan(reversed.target.x)
  })

  it('derives group AABB from visible member tables and counts diff changes', () => {
    const a: ErdTable = {
      ...makeTable('a', 100, 100, ['id', 'name']),
      diff: { kind: 'modified' },
    }
    const b = makeTable('b', 450, 260, ['id', 'a_id', 'note'])
    const hidden: ErdTable = {
      ...makeTable('c', 2000, 2000, ['id']),
      hidden: true,
    }

    const tablesById = new Map([a, b, hidden].map((t) => [t.id, t]))
    const metricsById = new Map(
      [a, b, hidden].map((t) => [
        t.id,
        computeTableMetrics(t, mockMeasure, fonts),
      ]),
    )
    const group: ErdGroup = {
      id: 'g1',
      name: 'Core',
      tableNames: ['a', 'b', 'c'],
    }

    const gm = computeGroupMetrics(
      group,
      metricsById,
      tablesById,
      mockMeasure,
      fonts.header,
    )
    expect(gm).not.toBeNull()
    expect(gm?.changedCount).toBe(1)
    expect(gm?.box.x).toBe(100 - GEOMETRY_CONSTANTS.GROUP_PADDING)
    expect(gm?.box.y).toBe(100 - GEOMETRY_CONSTANTS.GROUP_PADDING)
    const mB = metricsById.get('b')
    expect(gm?.box.x! + gm?.box.width!).toBe(
      mB!.box.x + mB!.box.width + GEOMETRY_CONSTANTS.GROUP_PADDING,
    )
  })
})
