import { loadErdFromSchema } from '@crowfoot-v2/erd-engine'
import { describe, expect, it } from 'vitest'
import { createViewerFixture } from '../demo/syntheticSchemas.ts'
import { searchPaletteItems } from '../shell/commandPaletteSearch.ts'
import { buildLeftPaneRows } from '../shell/leftPaneModel.ts'

describe('LeftPane filtering/grouping & CommandPalette search', () => {
  const fixture = createViewerFixture('300')
  const doc = loadErdFromSchema({
    schema: fixture.schema,
    diff: fixture.diff,
    layout: fixture.layout,
    groups: fixture.groups,
    memos: fixture.memos,
  })

  it('builds grouped rows + ungrouped section and collapses groups when requested', () => {
    const expanded = buildLeftPaneRows({
      tables: doc.tables,
      groups: doc.groups,
      query: '',
      changedOnly: false,
      collapsedGroupIds: new Set(),
    })

    expect(expanded.matchedTableCount).toBe(300)
    const firstGroup = doc.groups[0]
    expect(firstGroup).toBeDefined()

    const collapsed = buildLeftPaneRows({
      tables: doc.tables,
      groups: doc.groups,
      query: '',
      changedOnly: false,
      collapsedGroupIds: new Set(firstGroup ? [firstGroup.id] : []),
    })

    expect(collapsed.rows.length).toBe(
      expanded.rows.length - (firstGroup?.tableNames.length ?? 0),
    )

    // Searching auto-expands collapsed groups so matches stay visible
    const searched = buildLeftPaneRows({
      tables: doc.tables,
      groups: doc.groups,
      query: 'auth_hub_1',
      changedOnly: false,
      collapsedGroupIds: new Set(firstGroup ? [firstGroup.id] : []),
    })
    expect(
      searched.rows.some(
        (r) => r.kind === 'table' && r.table.id === 'auth_hub_1',
      ),
    ).toBe(true)
  })

  it('filters to changed tables only when changedOnly is enabled', () => {
    const changed = buildLeftPaneRows({
      tables: doc.tables,
      groups: doc.groups,
      query: '',
      changedOnly: true,
      collapsedGroupIds: new Set(),
    })

    expect(changed.matchedTableCount).toBeGreaterThan(0)
    expect(changed.matchedTableCount).toBeLessThan(300)
    for (const row of changed.rows) {
      if (row.kind === 'table') {
        expect(row.table.diff).toBeDefined()
      }
    }
  })

  it('searches 300+ tables and 3,600+ columns quickly and ranks exact table matches first', () => {
    const t0 = performance.now()
    const tableHits = searchPaletteItems(doc.tables, doc.groups, 'auth_hub_1')
    const elapsedMs = performance.now() - t0

    expect(elapsedMs).toBeLessThan(25)
    expect(tableHits[0]).toMatchObject({
      kind: 'table',
      tableId: 'auth_hub_1',
    })

    const colHits = searchPaletteItems(doc.tables, doc.groups, 'audit_trace_id')
    expect(colHits.length).toBeGreaterThan(0)
    expect(colHits[0]).toMatchObject({
      kind: 'column',
      columnName: 'audit_trace_id',
    })
  })
})
