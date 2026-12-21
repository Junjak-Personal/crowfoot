import {
  areAllTablesPinned,
  computeFocusTableIds,
  type ErdRelation,
  loadErdFromSchema,
} from '@crowfoot-v2/erd-engine'
import { describe, expect, it } from 'vitest'
import { createViewerFixture } from '../demo/syntheticSchemas.ts'
import { extractRelatedTables } from '../shell/TableDetailDrawer.tsx'

describe('Focus Mode, related tables, and real diffSchemas fixtures', () => {
  const sampleRelations: readonly ErdRelation[] = [
    {
      id: 'r1',
      sourceTable: 'orgs',
      sourceColumn: 'id',
      targetTable: 'users',
      targetColumn: 'org_id',
      cardinality: 'ONE_TO_MANY',
    },
    {
      id: 'r2',
      sourceTable: 'users',
      sourceColumn: 'id',
      targetTable: 'orders',
      targetColumn: 'user_id',
      cardinality: 'ONE_TO_MANY',
    },
    {
      id: 'r3',
      sourceTable: 'orders',
      sourceColumn: 'id',
      targetTable: 'order_items',
      targetColumn: 'order_id',
      cardinality: 'ONE_TO_MANY',
    },
    {
      id: 'r4',
      sourceTable: 'products',
      sourceColumn: 'id',
      targetTable: 'order_items',
      targetColumn: 'product_id',
      cardinality: 'ONE_TO_MANY',
    },
  ]

  it('computes 1-hop and 2-hop undirected neighborhoods accurately', () => {
    const hop1 = computeFocusTableIds(sampleRelations, 'users', 1)
    expect(Array.from(hop1).sort()).toEqual(['orders', 'orgs', 'users'])

    const hop2 = computeFocusTableIds(sampleRelations, 'users', 2)
    expect(Array.from(hop2).sort()).toEqual([
      'order_items',
      'orders',
      'orgs',
      'users',
    ])

    const hop3 = computeFocusTableIds(sampleRelations, 'users', 3)
    expect(Array.from(hop3).sort()).toEqual([
      'order_items',
      'orders',
      'orgs',
      'products',
      'users',
    ])
  })

  it('extracts sorted inbound and outbound related tables for TableDetailDrawer', () => {
    const related = extractRelatedTables('users', sampleRelations)
    expect(related).toHaveLength(2)
    expect(related[0]).toMatchObject({
      direction: 'outbound',
      otherTableId: 'orders',
      sourceColumn: 'id',
      targetColumn: 'user_id',
    })
    expect(related[1]).toMatchObject({
      direction: 'inbound',
      otherTableId: 'orgs',
      sourceColumn: 'id',
      targetColumn: 'org_id',
    })
  })

  it('generates 300-table fixture with real diffSchemas output and full pinned layout coverage', () => {
    const fixture = createViewerFixture('300')
    const doc = loadErdFromSchema({
      schema: fixture.schema,
      diff: fixture.diff,
      layout: fixture.layout,
      groups: fixture.groups,
      memos: fixture.memos,
    })

    expect(doc.tables.length).toBe(300)
    expect(doc.diff.hasDiff).toBe(true)
    expect(doc.diff.summary.tablesAdded).toBeGreaterThan(0)
    expect(doc.diff.summary.tablesRemoved).toBeGreaterThan(0)
    expect(doc.diff.summary.tablesModified).toBeGreaterThan(0)
    expect(areAllTablesPinned(doc.tables, fixture.layout)).toBe(true)
  })
})
