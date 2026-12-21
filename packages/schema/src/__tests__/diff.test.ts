import { describe, expect, it } from 'vitest'
import { diffSchemas } from '../diff/diffSchemas.ts'
import { parseDiffDocument } from '../diff/types.ts'
import type { Column, Schema, Table } from '../ir/types.ts'

const col = (
  name: string,
  type = 'uuid',
  overrides: Partial<Column> = {},
): Column => ({
  name,
  type,
  default: null,
  check: null,
  notNull: true,
  comment: null,
  ...overrides,
})

const tbl = (
  name: string,
  columns: Column[],
  overrides: Partial<Table> = {},
): Table => ({
  name,
  comment: null,
  columns: Object.fromEntries(columns.map((c) => [c.name, c])),
  indexes: {},
  constraints: {
    [`${name}_pkey`]: {
      type: 'PRIMARY KEY',
      name: `${name}_pkey`,
      columnNames: ['id'],
    },
  },
  ...overrides,
})

describe('diffSchemas', () => {
  it('returns empty diff for identical schemas', () => {
    const schema: Schema = {
      tables: { users: tbl('users', [col('id'), col('email', 'text')]) },
      enums: {},
      extensions: {},
    }
    const diff = diffSchemas(schema, schema)
    expect(diff.version).toBe(2)
    expect(Object.keys(diff.tables)).toHaveLength(0)
    expect(Object.keys(diff.relations)).toHaveLength(0)
    expect(diff.summary).toEqual({
      tablesAdded: 0,
      tablesRemoved: 0,
      tablesModified: 0,
      columnsAdded: 0,
      columnsRemoved: 0,
      columnsModified: 0,
      relationsAdded: 0,
      relationsRemoved: 0,
    })
  })

  it('detects added/removed/modified tables, column field changes, constraints, indexes, and relations', () => {
    const baseline: Schema = {
      tables: {
        users: tbl(
          'users',
          [
            col('id'),
            col('age', 'integer', { notNull: false }),
            col('legacy_code', 'text'),
          ],
          {
            indexes: {
              users_legacy_idx: {
                name: 'users_legacy_idx',
                unique: false,
                columns: ['legacy_code'],
                type: 'btree',
              },
            },
          },
        ),
        deprecated_logs: tbl('deprecated_logs', [col('id'), col('user_id')], {
          constraints: {
            deprecated_logs_pkey: {
              type: 'PRIMARY KEY',
              name: 'deprecated_logs_pkey',
              columnNames: ['id'],
            },
            deprecated_logs_user_fk: {
              type: 'FOREIGN KEY',
              name: 'deprecated_logs_user_fk',
              columnNames: ['user_id'],
              targetTableName: 'users',
              targetColumnNames: ['id'],
              updateConstraint: 'NO_ACTION',
              deleteConstraint: 'CASCADE',
            },
          },
        }),
      },
      enums: {},
      extensions: {},
    }

    const current: Schema = {
      tables: {
        users: tbl(
          'users',
          [
            col('id'),
            col('age', 'bigint', { notNull: true }),
            col('nickname', 'varchar(80)', { notNull: false }),
          ],
          {
            comment: 'User directory',
            indexes: {
              users_nickname_idx: {
                name: 'users_nickname_idx',
                unique: true,
                columns: ['nickname'],
                type: 'btree',
              },
            },
          },
        ),
        orders: tbl('orders', [col('id'), col('user_id')], {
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
              updateConstraint: 'NO_ACTION',
              deleteConstraint: 'RESTRICT',
            },
          },
        }),
      },
      enums: {},
      extensions: {},
    }

    const diff = diffSchemas(baseline, current)
    const validated = parseDiffDocument(diff)
    expect(validated.ok).toBe(true)

    expect(diff.summary).toEqual({
      tablesAdded: 1,
      tablesRemoved: 1,
      tablesModified: 1,
      columnsAdded: 3, // orders.id, orders.user_id, users.nickname
      columnsRemoved: 3, // deprecated_logs.id, deprecated_logs.user_id, users.legacy_code
      columnsModified: 1, // users.age
      relationsAdded: 1,
      relationsRemoved: 1,
    })

    // Removed table keeps full snapshot for ghost card rendering
    const removedTable = diff.tables['deprecated_logs']
    expect(removedTable?.kind).toBe('removed')
    expect(removedTable?.removedTableSnapshot?.name).toBe('deprecated_logs')

    // Modified table tracks exact column field changes, comment, and indexes
    const modifiedUsers = diff.tables['users']
    expect(modifiedUsers?.kind).toBe('modified')
    expect(modifiedUsers?.commentChange).toEqual({
      before: null,
      after: 'User directory',
    })
    expect(modifiedUsers?.columns['nickname']?.kind).toBe('added')
    expect(modifiedUsers?.columns['legacy_code']?.kind).toBe('removed')
    const ageDiff = modifiedUsers?.columns['age']
    expect(ageDiff?.kind).toBe('modified')
    if (ageDiff?.kind === 'modified') {
      expect(ageDiff.changes).toEqual([
        { field: 'type', before: 'integer', after: 'bigint' },
        { field: 'notNull', before: false, after: true },
      ])
    }
    expect(modifiedUsers?.indexes.map((i) => `${i.kind}:${i.name}`)).toEqual([
      'removed:users_legacy_idx',
      'added:users_nickname_idx',
    ])

    // Relations added & removed
    expect(diff.relations['users.id->orders.user_id']?.kind).toBe('added')
    expect(diff.relations['users.id->deprecated_logs.user_id']?.kind).toBe(
      'removed',
    )
  })
})
