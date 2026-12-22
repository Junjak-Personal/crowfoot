import { describe, expect, it, vi } from 'vitest'
import { boxesIntersect } from '../../geometry.ts'
import type { ErdRelation, ErdTable } from '../../types.ts'
import { computeAutoLayoutWorker } from '../autoLayout.ts'
import {
  areAllTablesPinned,
  estimateTableSizeMap,
  partitionConnectedAndOrphans,
} from '../elkGraph.ts'
import { layoutOrphanTablesFlat, settleOverlaps } from '../settleOverlaps.ts'

const makeTable = (id: string, x = 0, y = 0, colCount = 5): ErdTable => ({
  id,
  name: id,
  x,
  y,
  comment: null,
  columns: Array.from({ length: colCount }, (_, idx) => ({
    name: idx === 0 ? 'id' : `col_${idx}`,
    type: idx === 0 ? 'uuid' : 'text',
    notNull: idx === 0,
    isPrimaryKey: idx === 0,
    isForeignKey: false,
    defaultValue: null,
    comment: null,
  })),
})

const makeRelation = (
  sourceTable: string,
  targetTable: string,
): ErdRelation => ({
  id: `${sourceTable}->${targetTable}`,
  sourceTable,
  sourceColumn: 'id',
  targetTable,
  targetColumn: 'col_1',
  cardinality: 'ONE_TO_MANY',
})

describe('ELK layout pin-skip, orphan flat placement, and settleOverlaps', () => {
  it('skips ELK Worker completely when all tables are pinned', async () => {
    const tables = [
      makeTable('users'),
      makeTable('orders'),
      makeTable('audit_logs'),
    ]
    const relations = [makeRelation('users', 'orders')]
    const pinnedPositions = {
      users: { x: 100, y: 200 },
      orders: { x: 520, y: 200 },
      audit_logs: { x: 960, y: 200 },
    }
    const runner = vi.fn()

    expect(areAllTablesPinned(tables, pinnedPositions)).toBe(true)

    const result = await computeAutoLayoutWorker({
      tables,
      relations,
      pinnedPositions,
      force: false,
      elkRunner: runner,
    })

    expect(result.skippedElk).toBe(true)
    expect(result.workerUsed).toBe(false)
    expect(runner).not.toHaveBeenCalled()
    expect(result.positions).toEqual(pinnedPositions)
    expect(result.connectedCount).toBe(2)
    expect(result.orphanCount).toBe(1)
  })

  it('runs ELK when force is true even if all tables are pinned', async () => {
    const tables = [
      makeTable('users'),
      makeTable('orders'),
      makeTable('orphan_a'),
    ]
    const relations = [makeRelation('users', 'orders')]
    const pinnedPositions = {
      users: { x: 0, y: 0 },
      orders: { x: 0, y: 0 },
      orphan_a: { x: 0, y: 0 },
    }

    const result = await computeAutoLayoutWorker({
      tables,
      relations,
      pinnedPositions,
      force: true,
    })

    expect(result.skippedElk).toBe(false)
    expect(result.connectedCount).toBe(2)
    expect(result.orphanCount).toBe(1)

    const sizes = estimateTableSizeMap(tables)
    const boxes = tables.map((t) => {
      const pos = result.positions[t.id]
      const size = sizes.get(t.id)
      expect(pos).toBeDefined()
      expect(size).toBeDefined()
      return {
        id: t.id,
        x: pos?.x ?? 0,
        y: pos?.y ?? 0,
        width: size?.width ?? 220,
        height: size?.height ?? 120,
      }
    })

    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]
        const b = boxes[j]
        if (a && b) {
          expect(boxesIntersect(a, b)).toBe(false)
        }
      }
    }
  })

  it('places orphan tables in flat world coordinates outside connected bounds without parentId', () => {
    const tables = [
      makeTable('users'),
      makeTable('orders'),
      makeTable('orphan_1'),
      makeTable('orphan_2'),
      makeTable('orphan_3'),
    ]
    const relations = [makeRelation('users', 'orders')]
    const { connected, orphans } = partitionConnectedAndOrphans(
      tables,
      relations,
    )

    expect(connected.map((t) => t.id)).toEqual(['users', 'orders'])
    expect(orphans.map((t) => t.id)).toEqual([
      'orphan_1',
      'orphan_2',
      'orphan_3',
    ])

    const sizes = estimateTableSizeMap(tables)
    const anchorBounds = { x: 0, y: 0, width: 700, height: 320 }
    const orphanPos = layoutOrphanTablesFlat(
      orphans.map((o) => o.id),
      sizes,
      anchorBounds,
      40,
    )

    for (const orphan of orphans) {
      const pos = orphanPos[orphan.id]
      expect(pos).toBeDefined()
      expect(pos?.x ?? 0).toBeGreaterThan(anchorBounds.x + anchorBounds.width)
    }
  })

  it('skips ELK when all tables are orphans and lays them out flat', async () => {
    const tables = [
      makeTable('solo_1'),
      makeTable('solo_2'),
      makeTable('solo_3'),
    ]
    const runner = vi.fn()

    const result = await computeAutoLayoutWorker({
      tables,
      relations: [],
      elkRunner: runner,
    })

    expect(result.skippedElk).toBe(true)
    expect(runner).not.toHaveBeenCalled()
    expect(Object.keys(result.positions)).toHaveLength(3)
  })

  it('resolves overlapping boxes deterministically while respecting pinnedIds', () => {
    const settled = settleOverlaps(
      [
        { id: 'a', x: 100, y: 100, width: 240, height: 180 },
        { id: 'b', x: 120, y: 110, width: 240, height: 180 },
        { id: 'c', x: 140, y: 120, width: 240, height: 180 },
      ],
      { gap: 32, pinnedIds: new Set(['a']) },
    )

    expect(settled.overlapsResolved).toBeGreaterThan(0)
    expect(settled.remainingOverlaps).toBe(0)
    expect(settled.positions.a).toEqual({ x: 100, y: 100 })
  })

  it('clusters grouped tables without overlapping group boxes or ungrouped tables', async () => {
    const tables = [
      makeTable('users'),
      makeTable('posts'),
      makeTable('orders'),
      makeTable('items'),
      makeTable('audit_logs'),
    ]
    const relations = [
      makeRelation('posts', 'users'),
      makeRelation('orders', 'users'),
      makeRelation('items', 'orders'),
    ]
    const groups = [
      { id: 'a', name: 'A', tableNames: ['users', 'items'] },
      { id: 'b', name: 'B', tableNames: ['posts', 'orders'] },
    ]

    const result = await computeAutoLayoutWorker({
      tables,
      relations,
      groups,
      force: true,
    })

    const sizes = estimateTableSizeMap(tables)
    const getTableBox = (id: string) => {
      const pos = result.positions[id]
      const size = sizes.get(id)
      expect(pos).toBeDefined()
      expect(size).toBeDefined()
      return {
        x: pos?.x ?? 0,
        y: pos?.y ?? 0,
        width: size?.width ?? 220,
        height: size?.height ?? 120,
      }
    }

    const groupOuterBox = (tableNames: readonly string[]) => {
      const boxes = tableNames.map(getTableBox)
      const minX = Math.min(...boxes.map((b) => b.x))
      const minY = Math.min(...boxes.map((b) => b.y))
      const maxX = Math.max(...boxes.map((b) => b.x + b.width))
      const maxY = Math.max(...boxes.map((b) => b.y + b.height))
      const pad = 28
      const headerTop = 28 + 8
      return {
        x: minX - pad,
        y: minY - pad - headerTop,
        width: maxX - minX + pad * 2,
        height: maxY - minY + pad * 2 + headerTop,
      }
    }

    const boxA = groupOuterBox(['users', 'items'])
    const boxB = groupOuterBox(['posts', 'orders'])
    const auditBox = getTableBox('audit_logs')

    expect(boxesIntersect(boxA, boxB)).toBe(false)
    expect(boxesIntersect(auditBox, boxA)).toBe(false)
    expect(boxesIntersect(auditBox, boxB)).toBe(false)
  })
})
