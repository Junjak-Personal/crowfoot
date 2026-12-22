import { describe, expect, it } from 'vitest'
import {
  boxesIntersect,
  computeGroupMetrics,
  computeTableMetrics,
  GEOMETRY_CONSTANTS,
  pointInBox,
} from '../geometry.ts'
import {
  buildBezierCurve,
  getCollapsedTableBox,
  sampleCubicBezier,
  wrapCollapsedTableName,
} from '../renderer.ts'
import type { ErdGroup, ErdTable } from '../types.ts'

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
  colCount: number,
): ErdTable => ({
  id,
  name: id,
  x,
  y,
  comment: null,
  columns: Array.from({ length: colCount }, (_, i) => ({
    name: i === 0 ? 'id' : `col_${i}`,
    type: 'bigint',
    notNull: true,
    isPrimaryKey: i === 0,
    isForeignKey: false,
    defaultValue: null,
    comment: null,
  })),
})

describe('renderer bezier helpers', () => {
  it('evaluates cubic bezier endpoints cleanly at t=0 and t=1', () => {
    const curve = buildBezierCurve({
      source: { x: 200, y: 100 },
      target: { x: 500, y: 240 },
      sourceSide: 'right',
      targetSide: 'left',
    })

    const start = sampleCubicBezier(curve, 0)
    const mid = sampleCubicBezier(curve, 0.5)
    const end = sampleCubicBezier(curve, 1)

    expect(start.x).toBeCloseTo(curve.p0.x, 5)
    expect(start.y).toBeCloseTo(curve.p0.y, 5)
    expect(end.x).toBeCloseTo(curve.p3.x, 5)
    expect(end.y).toBeCloseTo(curve.p3.y, 5)
    expect(mid.x).toBeCloseTo((curve.p0.x + curve.p3.x) * 0.5, 5)
    expect(mid.y).toBeCloseTo((curve.p0.y + curve.p3.y) * 0.5, 5)
  })
})

describe('collapsed table box geometry and label wrapping (#13)', () => {
  const zooms = [0.08, 0.15, 0.21, 0.24, 0.3, 0.38, 0.41, 0.6, 1]

  it('never exceeds table metrics width or height at any zoom level, even for 0-2 column tables', () => {
    for (const colCount of [0, 1, 2, 5, 12]) {
      const table = makeTable(`tbl_${colCount}`, 100, 200, colCount)
      const metrics = computeTableMetrics(table, mockMeasure, fonts)

      for (const zoom of zooms) {
        const box = getCollapsedTableBox(metrics, zoom)
        expect(box.x).toBeGreaterThanOrEqual(metrics.box.x)
        expect(box.y).toBeGreaterThanOrEqual(metrics.box.y)
        expect(box.x + box.width).toBeLessThanOrEqual(
          metrics.box.x + metrics.box.width,
        )
        expect(box.y + box.height).toBeLessThanOrEqual(
          metrics.box.y + metrics.box.height,
        )
        expect(box.width).toBeGreaterThan(0)
        expect(box.height).toBeGreaterThan(0)
      }
    }
  })

  it('keeps neighbouring collapsed boxes non-overlapping and inside their group box at all zooms', () => {
    const left = makeTable('order_items_history', 0, 0, 1)
    const mLeft = computeTableMetrics(left, mockMeasure, fonts)
    const right = makeTable(
      'order_payment_allocations',
      mLeft.box.width + GEOMETRY_CONSTANTS.COLUMN_GAP,
      0,
      1,
    )
    const mRight = computeTableMetrics(right, mockMeasure, fonts)
    const below = makeTable(
      'order_shipments',
      0,
      mLeft.box.height + GEOMETRY_CONSTANTS.STACK_GAP,
      4,
    )
    const mBelow = computeTableMetrics(below, mockMeasure, fonts)

    const tables = [left, right, below]
    const tablesById = new Map(tables.map((t) => [t.id, t]))
    const metricsById = new Map([
      [left.id, mLeft],
      [right.id, mRight],
      [below.id, mBelow],
    ])
    const group: ErdGroup = {
      id: 'g1',
      name: 'Orders',
      tableNames: [left.id, right.id, below.id],
    }
    const gm = computeGroupMetrics(
      group,
      metricsById,
      tablesById,
      mockMeasure,
      fonts.header,
    )
    expect(gm).not.toBeNull()
    if (!gm) return

    for (const zoom of zooms) {
      const cLeft = getCollapsedTableBox(mLeft, zoom)
      const cRight = getCollapsedTableBox(mRight, zoom)
      const cBelow = getCollapsedTableBox(mBelow, zoom)

      expect(boxesIntersect(cLeft, cRight)).toBe(false)
      expect(boxesIntersect(cLeft, cBelow)).toBe(false)
      expect(boxesIntersect(cRight, cBelow)).toBe(false)

      for (const box of [cLeft, cRight, cBelow]) {
        expect(box.x).toBeGreaterThanOrEqual(gm.box.x)
        expect(box.y).toBeGreaterThanOrEqual(gm.box.y)
        expect(box.x + box.width).toBeLessThanOrEqual(gm.box.x + gm.box.width)
        expect(box.y + box.height).toBeLessThanOrEqual(gm.box.y + gm.box.height)
      }
    }
  })

  it('wraps long snake_case table names onto 2 readable lines and truncates overflow cleanly', () => {
    // 10px per character fake context
    const fakeCtx = {
      measureText: (text: string) => ({ width: text.length * 10 }),
    } as unknown as CanvasRenderingContext2D

    expect(wrapCollapsedTableName(fakeCtx, 'users', 140, 2)).toEqual(['users'])
    expect(
      wrapCollapsedTableName(fakeCtx, 'order_payment_allocations', 150, 2),
    ).toEqual(['order_payment_', 'allocations'])
    expect(
      wrapCollapsedTableName(
        fakeCtx,
        'very_long_table_name_with_many_segments',
        120,
        2,
      ),
    ).toEqual(['very_long_', 'table_name_…'])
    expect(
      wrapCollapsedTableName(fakeCtx, 'db_template_snapshot', 100, 2),
    ).toEqual(['db_', 'template_…'])
    expect(
      wrapCollapsedTableName(fakeCtx, 'order_payment_allocations', 120, 1),
    ).toEqual(['order_payme…'])
  })

  it('aligns collapsed box hit boundary strictly with drawn chip bounds', () => {
    const tall = makeTable('audit_events', 100, 100, 10)
    const metrics = computeTableMetrics(tall, mockMeasure, fonts)
    const chip = getCollapsedTableBox(metrics, 0.3)

    // Inside drawn chip
    expect(
      pointInBox(
        { x: chip.x + chip.width * 0.5, y: chip.y + chip.height * 0.5 },
        chip,
      ),
    ).toBe(true)
    // Below drawn chip (still inside full metrics.box, outside chip)
    expect(
      pointInBox(
        {
          x: chip.x + chip.width * 0.5,
          y: metrics.box.y + metrics.box.height - 10,
        },
        chip,
      ),
    ).toBe(false)
  })
})
