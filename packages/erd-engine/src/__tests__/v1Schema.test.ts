import { describe, expect, it } from 'vitest'
import { loadFromV1Sidecars, type V1SchemaJson } from '../adapters/v1Schema.ts'

describe('loadFromV1Sidecars', () => {
  it('loads v1 schema.json, layout.json, groups.json, memos.json and v2 diff.json', () => {
    const schema: V1SchemaJson = {
      tables: {
        users: {
          name: 'users',
          comment: 'Accounts',
          columns: {
            id: {
              name: 'id',
              type: 'uuid',
              default: null,
              check: null,
              notNull: true,
              comment: null,
            },
            email: {
              name: 'email',
              type: 'text',
              default: null,
              check: null,
              notNull: true,
              comment: null,
            },
          },
          constraints: {
            users_pkey: {
              type: 'PRIMARY KEY',
              name: 'users_pkey',
              columnNames: ['id'],
            },
          },
        },
        orders: {
          name: 'orders',
          comment: null,
          columns: {
            id: {
              name: 'id',
              type: 'uuid',
              default: null,
              check: null,
              notNull: true,
              comment: null,
            },
            user_id: {
              name: 'user_id',
              type: 'uuid',
              default: null,
              check: null,
              notNull: true,
              comment: null,
            },
          },
          constraints: {
            orders_pkey: {
              type: 'PRIMARY KEY',
              name: 'orders_pkey',
              columnNames: ['id'],
            },
            orders_user_fk: {
              type: 'FOREIGN KEY',
              name: 'orders_user_fk',
              columnNames: ['user_id'],
              targetTableName: 'users',
              targetColumnNames: ['id'],
            },
          },
        },
      },
    }

    const doc = loadFromV1Sidecars({
      schema,
      layout: {
        users: { x: 120, y: 80, color: 'sky' },
        orders: { x: 520, y: 120 },
      },
      groups: [
        {
          id: 'g1',
          name: 'Commerce',
          tableNames: ['users', 'orders'],
          color: 'teal',
        },
      ],
      memos: [
        { id: 'm1', text: 'Core flow', x: 0, y: -120, width: 240, height: 90 },
      ],
      diff: {
        tables: {
          orders: {
            kind: 'modified',
            columns: { user_id: { kind: 'added' } },
          },
        },
      },
    })

    expect(doc.tables).toHaveLength(2)
    const users = doc.tables.find((t) => t.id === 'users')
    const orders = doc.tables.find((t) => t.id === 'orders')
    expect(users?.x).toBe(120)
    expect(users?.color).toBe('sky')
    expect(users?.columns.find((c) => c.name === 'id')?.isPrimaryKey).toBe(true)

    expect(orders?.diff?.kind).toBe('modified')
    expect(
      orders?.columns.find((c) => c.name === 'user_id')?.isForeignKey,
    ).toBe(true)
    expect(orders?.columns.find((c) => c.name === 'user_id')?.diff?.kind).toBe(
      'added',
    )

    expect(doc.relations).toHaveLength(1)
    expect(doc.relations[0]?.sourceTable).toBe('users')
    expect(doc.relations[0]?.targetTable).toBe('orders')
    expect(doc.relations[0]?.cardinality).toBe('ONE_TO_MANY')

    expect(doc.groups).toHaveLength(1)
    expect(doc.memos).toHaveLength(1)
    expect(doc.diff.hasDiff).toBe(true)
    expect(doc.diff.summary.tablesModified).toBe(1)
    expect(doc.diff.summary.columnsChanged).toBe(1)
  })
})
