import { describe, expect, it } from 'vitest'
import { extractRelationships } from '../ir/types.ts'
import { parseSchema } from '../parser/index.ts'

describe('Clean-room tbls JSON parser', () => {
  it('parses PostgreSQL tbls JSON including public schema normalization, constraints, indexes, and enums', async () => {
    const tblsPg = {
      name: 'app_db',
      driver: { name: 'postgres', database_version: '16.2' },
      enums: [{ name: 'public.order_state', values: ['draft', 'paid'] }],
      tables: [
        {
          name: 'public.users',
          type: 'BASE TABLE',
          comment: 'Accounts',
          columns: [
            {
              name: 'id',
              type: 'uuid',
              nullable: false,
              default: null,
              comment: 'PK',
            },
            {
              name: 'email',
              type: 'text',
              nullable: false,
              default: null,
              comment: '',
            },
          ],
          indexes: [
            {
              name: 'users_email_idx',
              def: 'CREATE UNIQUE INDEX users_email_idx ON public.users USING btree (email)',
              columns: ['email'],
            },
          ],
          constraints: [
            {
              name: 'users_pkey',
              type: 'PRIMARY KEY',
              def: 'PRIMARY KEY (id)',
              columns: ['id'],
            },
          ],
        },
        {
          name: 'public.orders',
          type: 'BASE TABLE',
          columns: [
            { name: 'id', type: 'uuid', nullable: false },
            { name: 'user_id', type: 'uuid', nullable: false },
            { name: 'total', type: 'integer', nullable: false, default: 0 },
          ],
          constraints: [
            {
              name: 'orders_pkey',
              type: 'PRIMARY KEY',
              def: 'PRIMARY KEY (id)',
              columns: ['id'],
            },
            {
              name: 'orders_user_fkey',
              type: 'FOREIGN KEY',
              def: 'FOREIGN KEY (user_id) REFERENCES users(id) ON UPDATE RESTRICT ON DELETE CASCADE',
              columns: ['user_id'],
              referenced_table: 'public.users',
              referenced_columns: ['id'],
            },
            {
              name: 'orders_total_chk',
              type: 'CHECK',
              def: 'CHECK (total >= 0)',
            },
          ],
        },
      ],
      relations: [
        // Duplicate of constraint above — should not produce duplicate FK
        {
          table: 'public.orders',
          columns: ['user_id'],
          parent_table: 'public.users',
          parent_columns: ['id'],
          def: 'FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE',
        },
      ],
    }

    const res = await parseSchema(JSON.stringify(tblsPg), 'tbls')
    expect(res.errors).toEqual([])
    expect(Object.keys(res.schema.tables).sort()).toEqual(['orders', 'users'])
    expect(res.schema.enums['order_state']?.values).toEqual(['draft', 'paid'])

    const orders = res.schema.tables['orders']
    expect(orders?.constraints['orders_user_fkey']).toMatchObject({
      type: 'FOREIGN KEY',
      targetTableName: 'users',
      updateConstraint: 'RESTRICT',
      deleteConstraint: 'CASCADE',
    })
    expect(orders?.constraints['orders_total_chk']).toMatchObject({
      type: 'CHECK',
      detail: 'total >= 0',
    })
    expect(extractRelationships(res.schema)).toHaveLength(1)
  })

  it('parses MySQL and SQLite tbls JSON where relations are declared at top level', async () => {
    const tblsSqlite = {
      name: 'local.sqlite3',
      driver: { name: 'sqlite' },
      tables: [
        {
          name: 'projects',
          type: 'table',
          columns: [
            { name: 'id', type: 'INTEGER', nullable: false },
            { name: 'name', type: 'TEXT', nullable: false },
          ],
          indexes: null,
          constraints: [
            {
              name: 'pk_projects',
              type: 'PRIMARY KEY',
              def: 'PRIMARY KEY (id)',
              columns: ['id'],
            },
          ],
        },
        {
          name: 'tasks',
          type: 'table',
          columns: [
            { name: 'id', type: 'INTEGER', nullable: false },
            { name: 'project_id', type: 'INTEGER', nullable: true },
          ],
          constraints: [
            {
              name: 'pk_tasks',
              type: 'PRIMARY KEY',
              def: 'PRIMARY KEY (id)',
              columns: ['id'],
            },
          ],
        },
      ],
      relations: [
        {
          table: 'tasks',
          columns: ['project_id'],
          parent_table: 'projects',
          parent_columns: ['id'],
          def: 'FOREIGN KEY (project_id) REFERENCES projects (id) ON DELETE SET NULL',
        },
      ],
    }

    const res = await parseSchema(JSON.stringify(tblsSqlite), 'tbls')
    expect(res.errors).toEqual([])
    const rels = extractRelationships(res.schema)
    expect(rels).toHaveLength(1)
    expect(rels[0]).toMatchObject({
      sourceTable: 'projects',
      sourceColumn: 'id',
      targetTable: 'tasks',
      targetColumn: 'project_id',
    })

    const tasksFk = Object.values(
      res.schema.tables['tasks']?.constraints ?? {},
    ).find((c) => c.type === 'FOREIGN KEY')
    expect(
      tasksFk && tasksFk.type === 'FOREIGN KEY'
        ? tasksFk.deleteConstraint
        : null,
    ).toBe('SET_NULL')
  })

  it('returns clear errors on malformed JSON', async () => {
    const res = await parseSchema('{ not-json', 'tbls')
    expect(res.errors[0]?.code).toBe('INVALID_JSON')
  })
})
