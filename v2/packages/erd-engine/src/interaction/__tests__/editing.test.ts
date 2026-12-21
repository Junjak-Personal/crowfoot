import { LAYOUT_METRICS } from '@crowfoot-v2/schema'
import { describe, expect, it, vi } from 'vitest'
import type { ErdDocument } from '../../types.ts'
import {
  addRelationInDoc,
  applyMemoResize,
  applySchemaEditsToDoc,
  attachCrowfootConsoleHelpers,
  CommandHistory,
  computeSchemaEditsDiff,
  type CrowfootConsoleTarget,
  deleteColumnInDoc,
  deleteRelationInDoc,
  getMemoHandleRects,
  hasSchemaEdits,
  hitTestMemoHandle,
  updateTableCommentInDoc,
  upsertColumnInDoc,
} from '../index.ts'

const makeSampleDoc = (): ErdDocument => ({
  tables: [
    {
      id: 'users',
      name: 'users',
      x: 0,
      y: 0,
      comment: 'User accounts',
      columns: [
        {
          name: 'id',
          type: 'uuid',
          notNull: true,
          isPrimaryKey: true,
          isForeignKey: false,
          defaultValue: null,
          comment: null,
        },
        {
          name: 'email',
          type: 'varchar(255)',
          notNull: true,
          isPrimaryKey: false,
          isForeignKey: false,
          defaultValue: null,
          comment: null,
        },
      ],
    },
    {
      id: 'orders',
      name: 'orders',
      x: 420,
      y: 0,
      comment: null,
      columns: [
        {
          name: 'id',
          type: 'uuid',
          notNull: true,
          isPrimaryKey: true,
          isForeignKey: false,
          defaultValue: null,
          comment: null,
        },
        {
          name: 'user_id',
          type: 'uuid',
          notNull: true,
          isPrimaryKey: false,
          isForeignKey: true,
          defaultValue: null,
          comment: null,
        },
      ],
    },
  ],
  relations: [
    {
      id: 'users.id->orders.user_id',
      sourceTable: 'users',
      sourceColumn: 'id',
      targetTable: 'orders',
      targetColumn: 'user_id',
      cardinality: 'ONE_TO_MANY',
    },
  ],
  groups: [],
  memos: [],
  diff: {
    mode: 'off',
    hasDiff: false,
    summary: {
      tablesAdded: 0,
      tablesRemoved: 0,
      tablesModified: 0,
      columnsChanged: 0,
      relationsAdded: 0,
      relationsRemoved: 0,
    },
  },
})

describe('CommandHistory (in-memory Undo/Redo)', () => {
  it('supports undo, redo, redo clearing on new commit, and max depth capping', () => {
    const history = new CommandHistory<number>(3)
    expect(history.canUndo()).toBe(false)
    expect(history.canRedo()).toBe(false)

    let state = 0
    for (const next of [1, 2, 3, 4]) {
      history.push(state)
      state = next
    }

    // Capped at 3 steps: states [1, 2, 3] remain in undo stack
    expect(history.getUndoCount()).toBe(3)
    const u1 = history.undo(state)
    expect(u1).toBe(3)
    state = u1 ?? state
    const u2 = history.undo(state)
    expect(u2).toBe(2)
    state = u2 ?? state

    expect(history.canRedo()).toBe(true)
    const r1 = history.redo(state)
    expect(r1).toBe(3)
    state = r1 ?? state

    // New mutation clears redo stack
    history.push(state)
    state = 99
    expect(history.canRedo()).toBe(false)
  })
})

describe('Memo 8-direction resize handles & clamping', () => {
  it('hits all 8 handles accurately and clamps to MIN_MEMO_WIDTH / MIN_MEMO_HEIGHT', () => {
    const memo = { x: 100, y: 200, width: 260, height: 140 }
    const rects = getMemoHandleRects(memo, 1)
    expect(rects).toHaveLength(8)

    for (const rect of rects) {
      expect(hitTestMemoHandle(rect.center, memo, 1)).toBe(rect.handle)
    }

    // Resize southeast larger
    const grown = applyMemoResize(memo, 'se', 80, 50)
    expect(grown).toEqual({ x: 100, y: 200, width: 340, height: 190 })

    // Resize northwest smaller past minimum clamps cleanly without flipping
    const clamped = applyMemoResize(memo, 'nw', 500, 500)
    expect(clamped.width).toBe(LAYOUT_METRICS.MIN_MEMO_WIDTH)
    expect(clamped.height).toBe(LAYOUT_METRICS.MIN_MEMO_HEIGHT)
    expect(clamped.x + clamped.width).toBe(memo.x + memo.width)
    expect(clamped.y + clamped.height).toBe(memo.y + memo.height)
  })
})

describe('In-place schema editing & delta round-trip', () => {
  it('edits comments, adds/renames/deletes columns, adds/deletes FKs, and round-trips schemaEdits', () => {
    const base = makeSampleDoc()

    let current = updateTableCommentInDoc(base, 'orders', 'Customer orders')
    current = upsertColumnInDoc(current, 'orders', {
      name: 'total_cents',
      type: 'bigint',
      notNull: true,
      isPrimaryKey: false,
      defaultValue: 0,
      comment: 'Order total',
    })
    // Rename FK column and verify relation updates
    current = upsertColumnInDoc(
      current,
      'orders',
      {
        name: 'buyer_id',
        type: 'uuid',
        notNull: true,
        isPrimaryKey: false,
        defaultValue: null,
        comment: null,
      },
      'user_id',
    )
    expect(current.relations[0]?.targetColumn).toBe('buyer_id')

    // Delete column removes dangling relation
    const deleted = deleteColumnInDoc(current, 'orders', 'buyer_id')
    expect(deleted.relations).toHaveLength(0)

    // Add & delete relation updates isForeignKey flag
    const addedRes = addRelationInDoc(deleted, {
      sourceTable: 'users',
      sourceColumn: 'id',
      targetTable: 'orders',
      targetColumn: 'total_cents',
      cardinality: 'ONE_TO_ONE',
    })
    expect(addedRes.relation).not.toBeNull()
    expect(
      addedRes.doc.tables
        .find((t) => t.id === 'orders')
        ?.columns.find((c) => c.name === 'total_cents')?.isForeignKey,
    ).toBe(true)

    const removedRelDoc = deleteRelationInDoc(
      addedRes.doc,
      addedRes.relation?.id ?? '',
    )
    expect(removedRelDoc.relations).toHaveLength(0)

    // Round-trip diff extraction and replay onto base document
    const diff = computeSchemaEditsDiff(base, addedRes.doc)
    expect(hasSchemaEdits(diff)).toBe(true)
    const replayed = applySchemaEditsToDoc(base, diff)
    expect(replayed.tables.find((t) => t.id === 'orders')?.comment).toBe(
      'Customer orders',
    )
    expect(
      replayed.tables
        .find((t) => t.id === 'orders')
        ?.columns.some((c) => c.name === 'total_cents'),
    ).toBe(true)
    expect(replayed.relations).toHaveLength(1)
  })
})

describe('window.crowfoot* console helpers', () => {
  it('attaches get/export/set helpers and cleans up on detach', () => {
    const target: CrowfootConsoleTarget = {}
    const applyLayoutDocument = vi.fn()
    const applyGroupsDocument = vi.fn()
    const applyMemosDocument = vi.fn()

    const detach = attachCrowfootConsoleHelpers(
      {
        exportLayoutDocument: () => ({ users: { x: 10, y: 20 } }),
        exportGroupsDocument: () => [
          { id: 'g1', name: 'Core', tableNames: ['users'] },
        ],
        exportMemosDocument: () => [
          {
            id: 'm1',
            text: 'Note',
            x: 0,
            y: 0,
            width: 200,
            height: 100,
            fontSize: 14,
          },
        ],
        applyLayoutDocument,
        applyGroupsDocument,
        applyMemosDocument,
      },
      target,
    )

    expect(target.crowfootLayout?.get()).toEqual({ users: { x: 10, y: 20 } })
    expect(JSON.parse(target.crowfootGroups?.export() ?? '[]')).toHaveLength(1)
    expect(target.crowfootMemos?.get()).toHaveLength(1)

    target.crowfootLayout?.set({ users: { x: 50, y: 60 } })
    expect(applyLayoutDocument).toHaveBeenCalledWith({
      users: { x: 50, y: 60 },
    })

    detach()
    expect(target.crowfootLayout).toBeUndefined()
    expect(target.crowfootGroups).toBeUndefined()
    expect(target.crowfootMemos).toBeUndefined()
  })
})
