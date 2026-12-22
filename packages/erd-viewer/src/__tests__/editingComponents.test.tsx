import { ErdEngine, loadErdFromSchema } from '@crowfoot/erd-engine'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createViewerFixture } from '../demo/syntheticSchemas.ts'
import { MemoEditorOverlay } from '../overlays/MemoEditorOverlay.tsx'
import { ContextMenu } from '../shell/ContextMenu.tsx'
import { SelectionHud } from '../shell/SelectionHud.tsx'
import { TableEditor } from '../shell/TableEditor.tsx'

const installCanvasStub = () => {
  const noop = () => {}
  const fakeCtx = {
    save: noop,
    restore: noop,
    setTransform: noop,
    translate: noop,
    scale: noop,
    clearRect: noop,
    fillRect: noop,
    strokeRect: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    quadraticCurveTo: noop,
    bezierCurveTo: noop,
    arc: noop,
    rect: noop,
    clip: noop,
    fill: noop,
    stroke: noop,
    setLineDash: noop,
    fillText: noop,
    drawImage: noop,
    measureText: (text: string) => ({ width: text.length * 7 }),
    font: '',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    globalAlpha: 1,
    textAlign: 'left',
    textBaseline: 'alphabetic',
  }

  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () => fakeCtx as unknown as CanvasRenderingContext2D,
  )
}

const createRealEngine = () => {
  installCanvasStub()
  const host = document.createElement('div')
  vi.spyOn(host, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: 1200,
    bottom: 800,
    width: 1200,
    height: 800,
    toJSON: () => ({}),
  })
  document.body.append(host)

  const engine = new ErdEngine(host, { attachConsoleHelpers: false })
  const fixture = createViewerFixture('30-auto')
  const doc = loadErdFromSchema({
    schema: fixture.schema,
    diff: fixture.diff,
    groups: fixture.groups,
    memos: fixture.memos,
  })
  engine.setDocument(doc)
  engine.setCamera({ x: 0, y: 0, zoom: 1 })
  return { engine, host }
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('M3-A Editing Core (ErdEngine + SelectionHud + ContextMenu + MemoEditorOverlay + TableEditor)', () => {
  it('supports multi-drag, group header drag, and Undo/Redo without polluting window.history', () => {
    const { engine } = createRealEngine()
    const historyLenBefore = window.history.length
    engine.setEditMode(true)

    const t1 = engine.getDocument().tables[0]
    const t2 = engine.getDocument().tables[1]
    expect(t1 && t2).toBeTruthy()
    if (!t1 || !t2) return

    const origX1 = t1.x
    const origX2 = t2.x

    // Multi-select t1 & t2 and simulate pointer drag on t1
    engine.setSelection({ kind: 'nodes', ids: new Set([t1.id, t2.id]) })
    const canvas = engine['sceneCanvas'] as HTMLCanvasElement
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 1200,
      bottom: 800,
      width: 1200,
      height: 800,
      toJSON: () => ({}),
    })

    fireEvent.pointerDown(canvas, {
      clientX: t1.x + 20,
      clientY: t1.y + 15,
      button: 0,
      pointerId: 1,
    })
    fireEvent.pointerMove(canvas, {
      clientX: t1.x + 120,
      clientY: t1.y + 65,
      pointerId: 1,
    })
    fireEvent.pointerUp(canvas, {
      clientX: t1.x + 120,
      clientY: t1.y + 65,
      pointerId: 1,
    })

    expect(engine.getDocument().tables.find((t) => t.id === t1.id)?.x).toBe(
      origX1 + 100,
    )
    expect(engine.getDocument().tables.find((t) => t.id === t2.id)?.x).toBe(
      origX2 + 100,
    )
    expect(engine.canUndo()).toBe(true)

    // Undo restores both tables in a single step
    expect(engine.undo()).toBe(true)
    expect(engine.getDocument().tables.find((t) => t.id === t1.id)?.x).toBe(
      origX1,
    )
    expect(engine.getDocument().tables.find((t) => t.id === t2.id)?.x).toBe(
      origX2,
    )
    expect(engine.canRedo()).toBe(true)

    // Redo re-applies both positions
    expect(engine.redo()).toBe(true)
    expect(engine.getDocument().tables.find((t) => t.id === t1.id)?.x).toBe(
      origX1 + 100,
    )
    expect(window.history.length).toBe(historyLenBefore)

    // Group header drag moves all member tables together
    const group = engine.createGroup('Sprint Group', [t1.id, t2.id], 'teal')
    expect(group).not.toBeNull()
    if (!group) return
    const headerPt = engine.getGroupHeaderScreenPoint(group.id)
    expect(headerPt).not.toBeNull()
    if (!headerPt) return

    const beforeGroupDragX =
      engine.getDocument().tables.find((t) => t.id === t1.id)?.x ?? 0
    fireEvent.pointerDown(canvas, {
      clientX: headerPt.x,
      clientY: headerPt.y,
      button: 0,
      pointerId: 2,
    })
    fireEvent.pointerMove(canvas, {
      clientX: headerPt.x + 60,
      clientY: headerPt.y + 40,
      pointerId: 2,
    })
    fireEvent.pointerUp(canvas, {
      clientX: headerPt.x + 60,
      clientY: headerPt.y + 40,
      pointerId: 2,
    })

    expect(engine.getDocument().tables.find((t) => t.id === t1.id)?.x).toBe(
      beforeGroupDragX + 60,
    )
    engine.destroy()
  })

  it('mounts MemoEditorOverlay for 1 active memo, protects IME composition, and commits to Undo stack', () => {
    const { engine } = createRealEngine()
    engine.setEditMode(true)

    render(<MemoEditorOverlay engine={engine} />)
    expect(screen.queryByTestId('cf-memo-editor-overlay')).toBeNull()

    const memo = engine.addMemo({ x: 40, y: 40, text: 'Initial' })
    act(() => {
      engine.setEditingMemo(memo.id)
    })

    const textarea = screen.getByTestId(
      'cf-memo-editor-textarea',
    ) as HTMLTextAreaElement
    expect(textarea.value).toBe('Initial')

    // Simulate Korean IME composition: Escape during composition must NOT close overlay
    fireEvent.compositionStart(textarea)
    fireEvent.change(textarea, { target: { value: '한글 메모' } })
    fireEvent.keyDown(textarea, { key: 'Escape' })
    expect(screen.getByTestId('cf-memo-editor-overlay')).toBeTruthy()

    fireEvent.compositionEnd(textarea, { target: { value: '한글 메모' } })
    fireEvent.keyDown(textarea, { key: 'Escape' })

    expect(screen.queryByTestId('cf-memo-editor-overlay')).toBeNull()
    expect(engine.getDocument().memos.find((m) => m.id === memo.id)?.text).toBe(
      '한글 메모',
    )

    // Undo reverts text back to 'Initial'
    expect(engine.undo()).toBe(true)
    expect(engine.getDocument().memos.find((m) => m.id === memo.id)?.text).toBe(
      'Initial',
    )
    engine.destroy()
  })

  it('renders SelectionHud group creation, preview hover, color batch apply, and ContextMenu actions', () => {
    const { engine } = createRealEngine()
    engine.setEditMode(true)
    const previewSpy = vi.spyOn(engine, 'setGroupPreview')

    const tables = engine.getDocument().tables
    const t0 = tables[0]
    const t1 = tables[1]
    if (!t0 || !t1) return

    render(<SelectionHud engine={engine} />)
    expect(screen.queryByTestId('cf-selection-hud')).toBeNull()

    act(() => {
      engine.setSelection({ kind: 'nodes', ids: new Set([t0.id, t1.id]) })
    })
    expect(screen.getByTestId('cf-hud-summary').textContent).toContain(
      '2 tables selected',
    )

    // Batch color apply
    fireEvent.click(screen.getByTestId('cf-hud-color-rose'))
    expect(engine.getDocument().tables.find((t) => t.id === t0.id)?.color).toBe(
      'rose',
    )

    // Hover existing group item in Add-to-Group triggers setGroupPreview
    const firstGroup = engine.getDocument().groups[0]
    if (firstGroup) {
      fireEvent.click(screen.getByTestId('cf-hud-add-to-group-btn'))
      fireEvent.mouseEnter(
        screen.getByTestId(`cf-hud-group-opt-${firstGroup.id}`),
      )
      expect(previewSpy).toHaveBeenCalledWith(
        expect.objectContaining({ label: firstGroup.name }),
      )
    }

    // Create a brand new group via SelectionHud
    fireEvent.click(screen.getByTestId('cf-hud-new-group'))
    fireEvent.change(screen.getByTestId('cf-hud-new-group-input'), {
      target: { value: 'Payments' },
    })
    fireEvent.click(screen.getByTestId('cf-hud-new-group-confirm'))
    expect(engine.getDocument().groups.some((g) => g.name === 'Payments')).toBe(
      true,
    )

    // ContextMenu on empty canvas adds a memo
    const onClose = vi.fn()
    render(
      <ContextMenu
        engine={engine}
        event={{
          screen: { x: 100, y: 100 },
          world: { x: 200, y: 200 },
          target: { kind: 'none' },
        }}
        onClose={onClose}
        onTidyUp={vi.fn()}
        onSelectTable={vi.fn()}
      />,
    )
    const beforeMemos = engine.getDocument().memos.length
    fireEvent.click(screen.getByTestId('cf-ctx-add-memo'))
    expect(engine.getDocument().memos.length).toBe(beforeMemos + 1)
    expect(onClose).toHaveBeenCalledTimes(1)

    engine.destroy()
  })

  it('edits table comment, adds/deletes column, and supports Undo via TableEditor', () => {
    const { engine } = createRealEngine()
    engine.setEditMode(true)
    const doc = engine.getDocument()
    const table = doc.tables[0]
    if (!table) return

    render(
      <TableEditor
        engine={engine}
        table={table}
        allTables={doc.tables}
        relations={doc.relations}
      />,
    )

    // Edit comment
    const commentBox = screen.getByTestId('cf-edit-table-comment')
    fireEvent.change(commentBox, { target: { value: 'Updated auth hub' } })
    fireEvent.blur(commentBox)
    expect(
      engine.getDocument().tables.find((t) => t.id === table.id)?.comment,
    ).toBe('Updated auth hub')

    // Add new column
    fireEvent.change(screen.getByTestId('cf-add-col-name'), {
      target: { value: 'tenant_slug' },
    })
    fireEvent.change(screen.getByTestId('cf-add-col-type'), {
      target: { value: 'varchar(64)' },
    })
    fireEvent.click(screen.getByTestId('cf-add-col-submit'))

    expect(
      engine
        .getDocument()
        .tables.find((t) => t.id === table.id)
        ?.columns.some((c) => c.name === 'tenant_slug'),
    ).toBe(true)

    // Undo removes the added column cleanly
    expect(engine.undo()).toBe(true)
    expect(
      engine
        .getDocument()
        .tables.find((t) => t.id === table.id)
        ?.columns.some((c) => c.name === 'tenant_slug'),
    ).toBe(false)

    engine.destroy()
  })

  it('aligns hitTestWorld with drawn collapsed boxes at table-name and group-only zoom (#13)', () => {
    const { engine } = createRealEngine()
    const doc = engine.getDocument()
    const groupedId = doc.groups[0]?.tableNames[0]
    const groupedTable = doc.tables.find((t) => t.id === groupedId)
    expect(groupedTable).toBeDefined()
    if (!groupedTable) return

    // At table-name zoom (0.30), clicking inside the collapsed chip hits the table (columnName=null),
    // while clicking below the collapsed chip (still inside full table height) misses.
    engine.setCamera({ x: 0, y: 0, zoom: 0.3 })
    expect(engine.getSnapshot().lodTier).toBe('table-name')

    const insideChip = engine.hitTestWorld({
      x: groupedTable.x + 20,
      y: groupedTable.y + 20,
    })
    expect(insideChip).toEqual({
      kind: 'table',
      tableId: groupedTable.id,
      columnName: null,
    })

    // A table with >= 6 columns is >= 206px tall; collapsed chip at zoom 0.30 is 100px tall
    if (groupedTable.columns.length >= 6) {
      const belowChip = engine.hitTestWorld({
        x: groupedTable.x + 20,
        y: groupedTable.y + 160,
      })
      expect(belowChip.kind).toBe('none')
    }

    // At group-only zoom (0.15), grouped tables are hidden so hitTestWorld does not hit them
    engine.setCamera({ x: 0, y: 0, zoom: 0.15 })
    expect(engine.getSnapshot().lodTier).toBe('group-only')
    const hiddenHit = engine.hitTestWorld({
      x: groupedTable.x + 20,
      y: groupedTable.y + 20,
    })
    expect(hiddenHit.kind).not.toBe('table')

    engine.destroy()
  })
})
