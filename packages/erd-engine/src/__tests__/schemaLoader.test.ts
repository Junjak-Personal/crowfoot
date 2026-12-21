import {
  type Column,
  diffSchemas,
  type Schema,
  type Table,
} from '@crowfoot/schema'
import { describe, expect, it } from 'vitest'
import {
  computeFocusTableIds,
  loadErdFromSchema,
} from '../adapters/schemaLoader.ts'

const col = (name: string, type = 'uuid'): Column => ({
  name,
  type,
  default: null,
  check: null,
  notNull: true,
  comment: null,
})

const makeTable = (
  name: string,
  columns: Column[],
  fkTarget?: string,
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
    ...(fkTarget
      ? {
          [`${name}_${fkTarget}_fk`]: {
            type: 'FOREIGN KEY',
            name: `${name}_${fkTarget}_fk`,
            columnNames: [`${fkTarget}_id`],
            targetTableName: fkTarget,
            targetColumnNames: ['id'],
            updateConstraint: 'NO_ACTION',
            deleteConstraint: 'CASCADE',
          },
        }
      : {}),
  },
})

describe('loadErdFromSchema & computeFocusTableIds', () => {
  it('merges diffSchemas output into ErdDocument including ghost removed tables and inline removed columns', () => {
    const baseline: Schema = {
      tables: {
        users: makeTable('users', [col('id'), col('old_col', 'text')]),
        legacy: makeTable('legacy', [col('id'), col('users_id')], 'users'),
      },
      enums: {},
      extensions: {},
    }
    const current: Schema = {
      tables: {
        users: makeTable('users', [col('id'), col('email', 'text')]),
        orders: makeTable('orders', [col('id'), col('users_id')], 'users'),
      },
      enums: {},
      extensions: {},
    }

    const diff = diffSchemas(baseline, current)
    const doc = loadErdFromSchema({
      schema: current,
      diff,
      layout: { users: { x: 0, y: 0, color: 'sky' } },
    })

    expect(doc.diff.hasDiff).toBe(true)
    expect(doc.diff.mode).toBe('overlay')
    // current (users, orders) + ghost removed (legacy)
    expect(doc.tables.map((t) => t.id).sort()).toEqual([
      'legacy',
      'orders',
      'users',
    ])

    const users = doc.tables.find((t) => t.id === 'users')
    expect(users?.diff?.kind).toBe('modified')
    expect(users?.columns.find((c) => c.name === 'email')?.diff?.kind).toBe(
      'added',
    )
    expect(users?.columns.find((c) => c.name === 'old_col')?.diff?.kind).toBe(
      'removed',
    )

    const legacy = doc.tables.find((t) => t.id === 'legacy')
    expect(legacy?.diff?.kind).toBe('removed')

    expect(
      doc.relations.find((r) => r.targetTable === 'orders')?.diff?.kind,
    ).toBe('added')
    expect(
      doc.relations.find((r) => r.targetTable === 'legacy')?.diff?.kind,
    ).toBe('removed')
  })

  it('computes undirected N-hop focus neighborhoods via BFS', () => {
    const relations = [
      {
        id: 'r1',
        sourceTable: 'a',
        sourceColumn: 'id',
        targetTable: 'b',
        targetColumn: 'a_id',
        cardinality: 'ONE_TO_MANY' as const,
      },
      {
        id: 'r2',
        sourceTable: 'b',
        sourceColumn: 'id',
        targetTable: 'c',
        targetColumn: 'b_id',
        cardinality: 'ONE_TO_MANY' as const,
      },
      {
        id: 'r3',
        sourceTable: 'c',
        sourceColumn: 'id',
        targetTable: 'd',
        targetColumn: 'c_id',
        cardinality: 'ONE_TO_MANY' as const,
      },
    ]

    expect(computeFocusTableIds(relations, 'a', 1)).toEqual(new Set(['a', 'b']))
    expect(computeFocusTableIds(relations, 'a', 2)).toEqual(
      new Set(['a', 'b', 'c']),
    )
    expect(computeFocusTableIds(relations, 'a', 3)).toEqual(
      new Set(['a', 'b', 'c', 'd']),
    )
  })
})
