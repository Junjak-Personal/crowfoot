import { describe, expect, it, vi } from 'vitest'
import {
  createDebouncedUrlWriter,
  parseViewerUrlState,
  serializeViewerUrlState,
  type ViewerUrlState,
} from '../url-sync/urlSync.ts'

describe('urlSync', () => {
  it('parses all supported query parameters including v1 keys and v2 diff/focus', () => {
    const parsed = parseViewerUrlState(
      '?active=orders&show=key&hidden=audit_log,temp_jobs,audit_log&showgroups=off&diff=changed&focus=orders:2',
    )

    expect(parsed).toEqual({
      active: 'orders',
      show: 'KEY_ONLY',
      hidden: ['audit_log', 'temp_jobs'],
      showGroups: false,
      diff: 'only',
      focus: { tableId: 'orders', depth: 2 },
    })
  })

  it('supports legacy diff=only and default focus depth 1', () => {
    const parsed = parseViewerUrlState(
      '?show=table&showgroups=on&diff=only&focus=users',
    )

    expect(parsed).toEqual({
      show: 'TABLE_NAME',
      showGroups: true,
      diff: 'only',
      focus: { tableId: 'users', depth: 1 },
    })
  })

  it('serializes state cleanly while preserving unrelated query parameters', () => {
    const state: ViewerUrlState = {
      active: 'auth_hub_1',
      show: 'TABLE_NAME',
      hidden: ['z_table', 'a_table'],
      showGroups: false,
      diff: 'only',
      focus: { tableId: 'auth_hub_1', depth: 1 },
    }

    const serialized = serializeViewerUrlState(state, {
      existingSearch: '?preset=300&active=old_value',
      hasDiff: true,
    })

    const params = new URLSearchParams(serialized)
    expect(params.get('preset')).toBe('300')
    expect(params.get('active')).toBe('auth_hub_1')
    expect(params.get('show')).toBe('table')
    expect(params.get('hidden')).toBe('a_table,z_table')
    expect(params.get('showgroups')).toBe('off')
    expect(params.get('diff')).toBe('changed')
    expect(params.get('focus')).toBe('auth_hub_1:1')
  })

  it('omits default values from serialized URL', () => {
    const state: ViewerUrlState = {
      active: null,
      show: 'ALL_FIELDS',
      hidden: [],
      showGroups: true,
      diff: 'overlay',
      focus: null,
    }

    expect(serializeViewerUrlState(state, { hasDiff: true })).toBe('')
  })

  it('debounces rapid writes and commits only the latest state', () => {
    vi.useFakeTimers()
    const written: string[] = []
    let currentSearch = '?preset=300'

    const writer = createDebouncedUrlWriter({
      delayMs: 150,
      getLocation: () => ({
        pathname: '/viewer',
        search: currentSearch,
        hash: '',
      }),
      write: (url) => {
        written.push(url)
        const qIdx = url.indexOf('?')
        currentSearch = qIdx === -1 ? '' : url.slice(qIdx)
      },
    })

    writer.schedule(
      {
        active: 't1',
        show: 'ALL_FIELDS',
        hidden: [],
        showGroups: true,
        diff: 'overlay',
        focus: null,
      },
      true,
    )
    writer.schedule(
      {
        active: 't2',
        show: 'KEY_ONLY',
        hidden: [],
        showGroups: true,
        diff: 'only',
        focus: { tableId: 't2', depth: 2 },
      },
      true,
    )

    expect(written).toHaveLength(0)
    vi.advanceTimersByTime(160)
    expect(written).toHaveLength(1)
    expect(written[0]).toContain('preset=300')
    expect(written[0]).toContain('active=t2')
    expect(written[0]).toContain('show=key')
    expect(written[0]).toContain('diff=changed')
    expect(written[0]).toContain('focus=t2%3A2')

    vi.useRealTimers()
  })

  it('round-trips M3 edit state (?edit=1, ?positions, ?colors, ?groups, ?memos, ?schemaedits)', () => {
    const editState: ViewerUrlState = {
      active: 'orders',
      show: 'ALL_FIELDS',
      hidden: [],
      showGroups: true,
      diff: 'overlay',
      focus: null,
      edit: true,
      positions: { users: { x: 120, y: 340 }, orders: { x: 640, y: 120 } },
      colors: { users: 'teal', orders: 'violet' },
      groups: [
        {
          id: 'g1',
          name: 'Core 한글',
          tableNames: ['users', 'orders'],
          color: 'sky',
        },
      ],
      memos: [
        {
          id: 'm1',
          text: '메모 테스트\nLine 2',
          x: 50,
          y: 60,
          width: 240,
          height: 140,
          fontSize: 14,
          color: 'gold',
        },
      ],
      schemaEdits: {
        tables: {
          orders: {
            comment: 'Edited order table',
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
            ],
          },
        },
        addedRelations: [],
        removedRelationIds: ['old.id->orders.old_id'],
      },
    }

    const encoded = serializeViewerUrlState(editState, {
      existingSearch: '?preset=300',
      hasDiff: true,
    })

    expect(encoded).toContain('edit=1')
    expect(encoded).toContain('positions=')
    expect(encoded).toContain('colors=')
    expect(encoded).toContain('groups=')
    expect(encoded).toContain('memos=')
    expect(encoded).toContain('schemaedits=')

    const decoded = parseViewerUrlState(encoded)
    expect(decoded.edit).toBe(true)
    expect(decoded.positions).toEqual(editState.positions)
    expect(decoded.colors).toEqual(editState.colors)
    expect(decoded.groups).toEqual(editState.groups)
    expect(decoded.memos).toEqual(editState.memos)
    expect(decoded.schemaEdits).toEqual(editState.schemaEdits)
  })
})
