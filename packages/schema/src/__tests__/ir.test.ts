import { describe, expect, it } from 'vitest'
import { extractRelationships, type Schema } from '../ir/types.ts'
import { serializeSchema, validateSchema } from '../ir/validation.ts'
import { parseSchema } from '../parser/index.ts'

const sampleV1SchemaJson = {
  tables: {
    users: {
      name: 'users',
      comment: 'System accounts',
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
          type: 'varchar(255)',
          default: null,
          check: null,
          notNull: true,
          comment: 'Login email',
        },
      },
      indexes: {
        users_email_idx: {
          name: 'users_email_idx',
          unique: true,
          columns: ['email'],
          type: 'btree',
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
    posts: {
      name: 'posts',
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
        author_id: {
          name: 'author_id',
          type: 'uuid',
          default: null,
          check: null,
          notNull: true,
          comment: null,
        },
      },
      indexes: {},
      constraints: {
        posts_pkey: {
          type: 'PRIMARY KEY',
          name: 'posts_pkey',
          columnNames: ['id'],
        },
        posts_author_fk: {
          type: 'FOREIGN KEY',
          name: 'posts_author_fk',
          columnNames: ['author_id'],
          targetTableName: 'users',
          targetColumnNames: ['id'],
          updateConstraint: 'NO_ACTION',
          deleteConstraint: 'CASCADE',
        },
      },
    },
  },
  enums: {
    role_type: {
      name: 'role_type',
      values: ['admin', 'member'],
      comment: null,
    },
  },
  extensions: {
    pgcrypto: { name: 'pgcrypto' },
  },
  meta: {
    sources: [{ path: 'schema.sql', sha256: 'abc123' }],
    crowfootVersion: '2.0.0',
    builtAt: '2026-12-21T00:00:00Z',
  },
}

describe('IR validation & JSON parser', () => {
  it('validates v1-compatible schema.json and round-trips serialization', () => {
    const validated = validateSchema(sampleV1SchemaJson)
    expect(validated.ok).toBe(true)
    if (!validated.ok) return

    const rels = extractRelationships(validated.value)
    expect(rels).toHaveLength(1)
    expect(rels[0]).toMatchObject({
      sourceTable: 'users',
      sourceColumn: 'id',
      targetTable: 'posts',
      targetColumn: 'author_id',
      cardinality: 'ONE_TO_MANY',
    })

    const roundTrip = validateSchema(
      JSON.parse(serializeSchema(validated.value)),
    )
    expect(roundTrip.ok).toBe(true)
  })

  it('parses json format cleanly and reports errors on invalid input', async () => {
    const okResult = await parseSchema(
      JSON.stringify(sampleV1SchemaJson),
      'json',
    )
    expect(okResult.errors).toEqual([])
    expect(Object.keys(okResult.schema.tables)).toEqual(['users', 'posts'])

    const badJson = await parseSchema('{ broken', 'json', {
      sourcePath: 'bad.json',
    })
    expect(badJson.errors[0]?.code).toBe('INVALID_JSON')

    const badShape = await parseSchema(
      JSON.stringify({ tables: 'not-a-record' }),
      'json',
    )
    expect(badShape.errors[0]?.code).toBe('VALIDATION_ERROR')
  })

  it('defaults missing enums/extensions gracefully for lightweight schema inputs', () => {
    const minimal: Pick<Schema, 'tables'> = { tables: {} }
    const validated = validateSchema(minimal)
    expect(validated.ok).toBe(true)
    if (validated.ok) {
      expect(validated.value.enums).toEqual({})
      expect(validated.value.extensions).toEqual({})
    }
  })

  it('sanitizes absolute or parent-escaping source paths when parsing schema.json', async () => {
    const withAbsPaths = {
      ...sampleV1SchemaJson,
      meta: {
        sources: [
          { path: '/home/someone/project/schema.sql', sha256: 'abc123' },
          { path: 'C:\\Users\\someone\\db\\001_init.sql', sha256: 'def456' },
          { path: '../../outside/002_next.sql', sha256: 'ghi789' },
          { path: 'demo/schema.sql', sha256: 'jkl012' },
        ],
        crowfootVersion: '2.2.0',
        builtAt: '2026-12-21T00:00:00Z',
      },
    }

    const res = await parseSchema(JSON.stringify(withAbsPaths), 'json')
    expect(res.errors).toEqual([])
    expect(res.schema.meta?.sources).toEqual([
      { path: 'schema.sql', sha256: 'abc123' },
      { path: '001_init.sql', sha256: 'def456' },
      { path: '002_next.sql', sha256: 'ghi789' },
      { path: 'demo/schema.sql', sha256: 'jkl012' },
    ])
  })
})
