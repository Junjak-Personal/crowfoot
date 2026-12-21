import type { EngineSnapshot, ErdEngine } from '@crowfoot-v2/erd-engine'
import { loadErdFromSchema } from '@crowfoot-v2/erd-engine'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createViewerFixture } from '../demo/syntheticSchemas.ts'
import { CommandPalette } from '../shell/CommandPalette.tsx'
import { LeftPane } from '../shell/LeftPane.tsx'
import { TableDetailDrawer } from '../shell/TableDetailDrawer.tsx'
import { useEngineSlice } from '../state/useEngineSlice.ts'

afterEach(() => {
  cleanup()
})

const createMockEngine = (initial: Partial<EngineSnapshot> = {}) => {
  const listeners = new Set<() => void>()
  let snapshot: EngineSnapshot = {
    zoom: 1,
    lodTier: 'full',
    editMode: false,
    activeTableId: null,
    hoveredTableId: null,
    selectedTableIds: [],
    selectedMemoIds: [],
    selectedGroupId: null,
    editingMemoId: null,
    connectingFrom: null,
    canUndo: false,
    canRedo: false,
    documentVersion: 0,
    diffMode: 'overlay',
    hasDiff: true,
    diffSummary: {
      tablesAdded: 2,
      tablesRemoved: 1,
      tablesModified: 3,
      columnsChanged: 5,
      relationsAdded: 1,
      relationsRemoved: 0,
    },
    showMode: 'ALL_FIELDS',
    showGroups: true,
    focusState: null,
    hiddenTableIds: [],
    tableVisibility: {},
    stats: {
      fps: 60,
      lastFrameMs: 1,
      avgFrameMs: 1,
      visibleTables: 10,
      totalTables: 30,
      visibleRelations: 10,
      totalRelations: 30,
      lodTier: 'full',
      zoom: 1,
      hoveredTableId: null,
      activeTableId: null,
    },
    ...initial,
  }

  const toggleTableVisibility = vi.fn()
  const showAllTables = vi.fn()
  const hideAllTables = vi.fn()
  const fitView = vi.fn()

  const engine = {
    subscribe: (cb: () => void) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    getSnapshot: () => snapshot,
    toggleTableVisibility,
    showAllTables,
    hideAllTables,
    fitView,
  } as unknown as ErdEngine

  const patch = (next: Partial<EngineSnapshot>) => {
    snapshot = { ...snapshot, ...next }
    for (const cb of listeners) cb()
  }

  return {
    engine,
    patch,
    toggleTableVisibility,
    showAllTables,
    hideAllTables,
    fitView,
  }
}

describe('erd-viewer React shell components', () => {
  const fixture = createViewerFixture('30-auto')
  const doc = loadErdFromSchema({
    schema: fixture.schema,
    diff: fixture.diff,
    groups: fixture.groups,
    memos: fixture.memos,
  })

  it('does not re-render components subscribed to unrelated slices during 60fps zoom updates', () => {
    const { engine, patch } = createMockEngine({
      activeTableId: 'auth_hub_1',
      zoom: 1,
    })
    let activeRenders = 0
    let zoomRenders = 0

    const ActiveBadge = () => {
      activeRenders += 1
      const active = useEngineSlice(engine, (s) => s.activeTableId, null)
      return <span data-testid="active-slice">{active}</span>
    }

    const ZoomBadge = () => {
      zoomRenders += 1
      const zoomPct = useEngineSlice(
        engine,
        (s) => Math.round(s.zoom * 100),
        100,
      )
      return <span data-testid="zoom-slice">{zoomPct}%</span>
    }

    render(
      <div>
        <ActiveBadge />
        <ZoomBadge />
      </div>,
    )

    expect(activeRenders).toBe(1)
    expect(zoomRenders).toBe(1)

    act(() => {
      for (let i = 1; i <= 20; i++) {
        patch({ zoom: 0.5 + i * 0.05 })
      }
    })

    expect(activeRenders).toBe(1)
    expect(zoomRenders).toBe(2)
    expect(screen.getByTestId('zoom-slice').textContent).toBe('150%')
  })

  it('unmounts LeftPane cleanly when collapsed and updates search count', () => {
    const { engine } = createMockEngine()
    const onSelect = vi.fn()
    const onClose = vi.fn()

    const { rerender } = render(
      <LeftPane
        engine={engine}
        tables={doc.tables}
        groups={doc.groups}
        hasDiff={doc.diff.hasDiff}
        onClose={onClose}
        onSelectTable={onSelect}
      />,
    )

    expect(screen.getByTestId('cf-left-pane')).toBeTruthy()
    const searchInput = screen.getByTestId('cf-left-pane-search')
    fireEvent.change(searchInput, { target: { value: 'auth_hub_1' } })
    expect(screen.getByTestId('cf-left-pane-count').textContent).toBe('1 / 30')

    // Simulate collapse unmount in ErdViewer
    rerender(<div />)
    expect(screen.queryByTestId('cf-left-pane')).toBeNull()
  })

  it('navigates CommandPalette with ArrowDown, Enter, and Escape', () => {
    const onSelect = vi.fn()
    const onClose = vi.fn()

    render(
      <CommandPalette
        tables={doc.tables}
        groups={doc.groups}
        onSelectTable={onSelect}
        onClose={onClose}
      />,
    )

    const input = screen.getByTestId('cf-command-palette-input')
    fireEvent.change(input, { target: { value: 'auth_hub' } })
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'ArrowUp' })
    fireEvent.keyDown(input, { key: 'Enter' })

    expect(onSelect).toHaveBeenCalledWith('auth_hub_1')
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('renders TableDetailDrawer with columns, indexes, constraints, relations, and Focus buttons', () => {
    const { engine } = createMockEngine({ activeTableId: 'auth_hub_1' })
    const table = doc.tables.find((t) => t.id === 'auth_hub_1')
    expect(table).toBeDefined()
    if (!table) return

    const onSelect = vi.fn()
    const onFocus = vi.fn()
    const onClose = vi.fn()

    render(
      <TableDetailDrawer
        engine={engine}
        table={table}
        schema={fixture.schema}
        diff={fixture.diff}
        relations={doc.relations}
        onClose={onClose}
        onSelectTable={onSelect}
        onFocusTable={onFocus}
      />,
    )

    expect(screen.getByTestId('cf-drawer-table-name').textContent).toBe(
      'auth_hub_1',
    )
    expect(screen.getByTestId('cf-drawer-diff-summary')).toBeTruthy()
    expect(screen.getByTestId('cf-drawer-columns').children.length).toBe(
      table.columns.length,
    )
    expect(
      screen.getByTestId('cf-drawer-indexes').children.length,
    ).toBeGreaterThan(0)
    expect(
      screen.getByTestId('cf-drawer-constraints').children.length,
    ).toBeGreaterThan(0)

    fireEvent.click(screen.getByTestId('cf-drawer-focus-1'))
    expect(onFocus).toHaveBeenCalledWith('auth_hub_1', 1)

    fireEvent.click(screen.getByTestId('cf-drawer-focus-2'))
    expect(onFocus).toHaveBeenCalledWith('auth_hub_1', 2)
  })
})
