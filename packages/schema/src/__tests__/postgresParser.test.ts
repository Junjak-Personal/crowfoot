import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { extractRelationships } from '../ir/types.ts'
import {
  parsePostgresMigrations,
  parsePostgresSchema,
  parseSchema,
} from '../parser/index.ts'

describe('Clean-room PostgreSQL parser', () => {
  it('parses CREATE TABLE, constraints, arrays, precision, enums, extensions, indexes, and comments', async () => {
    const sql = `
      CREATE EXTENSION IF NOT EXISTS "pgcrypto";
      CREATE TYPE public.account_status AS ENUM ('active', 'suspended');
      ALTER TYPE public.account_status ADD VALUE IF NOT EXISTS 'archived';

      CREATE TABLE public.orgs (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        slug varchar(64) NOT NULL UNIQUE
      );

      CREATE TABLE public.members (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        org_id uuid NOT NULL REFERENCES public.orgs(id) ON DELETE CASCADE ON UPDATE RESTRICT,
        tags text[] NOT NULL DEFAULT '{}'::text[],
        balance numeric(12, 2) NOT NULL DEFAULT 0 CHECK (balance >= 0),
        status public.account_status NOT NULL DEFAULT 'active',
        CONSTRAINT members_org_status_uniq UNIQUE (org_id, status)
      );

      CREATE TABLE auth.sessions (
        id uuid PRIMARY KEY,
        member_id uuid NOT NULL REFERENCES public.members(id) ON DELETE CASCADE
      );

      CREATE UNIQUE INDEX idx_members_org_tags ON public.members USING gin (tags);
      COMMENT ON TABLE public.members IS 'Organization members';
      COMMENT ON COLUMN public.members.balance IS 'Account credit balance';
    `

    const res = await parseSchema(sql, 'postgres')
    expect(res.errors).toEqual([])
    expect(res.unparsed).toEqual([])

    expect(Object.keys(res.schema.extensions)).toEqual(['pgcrypto'])
    expect(res.schema.enums['account_status']?.values).toEqual([
      'active',
      'suspended',
      'archived',
    ])

    const members = res.schema.tables['members']
    expect(members).toBeDefined()
    expect(members?.comment).toBe('Organization members')
    expect(members?.columns['tags']?.type).toBe('text[]')
    expect(members?.columns['tags']?.notNull).toBe(true)
    expect(members?.columns['balance']?.type).toBe('numeric(12, 2)')
    expect(members?.columns['balance']?.default).toBe(0)
    expect(members?.columns['balance']?.check).toBe('balance >= 0')
    expect(members?.columns['balance']?.comment).toBe('Account credit balance')
    expect(members?.indexes['idx_members_org_tags']).toMatchObject({
      unique: true,
      columns: ['tags'],
      type: 'gin',
    })

    // Non-public schema prefix preserved
    expect(res.schema.tables['auth.sessions']).toBeDefined()

    const rels = extractRelationships(res.schema)
    expect(rels).toHaveLength(2)
    expect(rels.find((r) => r.targetTable === 'members')).toMatchObject({
      sourceTable: 'orgs',
      sourceColumn: 'id',
      targetColumn: 'org_id',
    })
  })

  it('replays sequential migration files including ALTER, RENAME, DROP, and cascading column cleanup', async () => {
    const res = await parsePostgresMigrations([
      {
        path: '001_init.sql',
        sql: `
          CREATE TABLE users (
            id uuid PRIMARY KEY,
            email text NOT NULL,
            legacy_score integer CHECK (legacy_score >= 0)
          );
          CREATE INDEX idx_users_legacy ON users (legacy_score);
          CREATE TABLE orders (
            id uuid PRIMARY KEY,
            user_id uuid NOT NULL REFERENCES users(id)
          );
        `,
      },
      {
        path: '002_alter.sql',
        sql: `
          ALTER TABLE users ADD COLUMN display_name varchar(80);
          ALTER TABLE users ALTER COLUMN display_name SET NOT NULL;
          ALTER TABLE users ALTER COLUMN display_name SET DEFAULT 'anonymous';
          ALTER TABLE users ALTER COLUMN display_name TYPE varchar(120);
          ALTER TABLE users RENAME COLUMN email TO contact_email;
          ALTER TABLE users ADD CONSTRAINT users_email_uniq UNIQUE (contact_email);
        `,
      },
      {
        path: '003_cleanup.sql',
        sql: `
          ALTER TABLE users DROP COLUMN legacy_score;
          ALTER TABLE users RENAME TO accounts;
          CREATE TABLE temp_notes (id uuid PRIMARY KEY);
          DROP TABLE temp_notes;
        `,
      },
    ])

    expect(res.errors).toEqual([])
    expect(Object.keys(res.schema.tables).sort()).toEqual([
      'accounts',
      'orders',
    ])

    const accounts = res.schema.tables['accounts']
    expect(accounts?.columns['contact_email']).toBeDefined()
    expect(accounts?.columns['email']).toBeUndefined()
    expect(accounts?.columns['legacy_score']).toBeUndefined()
    expect(accounts?.indexes['idx_users_legacy']).toBeUndefined()
    expect(accounts?.columns['display_name']).toMatchObject({
      type: 'varchar(120)',
      notNull: true,
      default: 'anonymous',
    })
    expect(accounts?.constraints['users_email_uniq']).toMatchObject({
      type: 'UNIQUE',
      columnNames: ['contact_email'],
    })

    // Incoming FK on orders updated when users renamed to accounts
    const rels = extractRelationships(res.schema)
    expect(rels[0]).toMatchObject({
      sourceTable: 'accounts',
      targetTable: 'orders',
    })
  })

  it('records unparsed statements and syntax errors without aborting valid DDL', async () => {
    const sql = `
      CREATE TABLE valid_before (id uuid PRIMARY KEY);
      DO $$ BEGIN RAISE NOTICE 'hidden ddl'; END $$;
      CREATE VIEW v_summary AS SELECT id FROM valid_before;
      THIS IS NOT VALID SQL AT ALL;
      CREATE TABLE valid_after (id uuid PRIMARY KEY, ref_id uuid REFERENCES valid_before(id));
    `

    const res = await parsePostgresSchema(sql, { sourcePath: 'mixed.sql' })
    expect(Object.keys(res.schema.tables).sort()).toEqual([
      'valid_after',
      'valid_before',
    ])
    expect(res.errors).toHaveLength(1)
    expect(res.errors[0]?.code).toBe('SYNTAX_ERROR')
    expect(res.errors[0]?.sourcePath).toBe('mixed.sql')

    const kinds = res.unparsed.map((u) => u.kind)
    expect(kinds).toContain('DoStmt')
    expect(kinds).toContain('ViewStmt')
    expect(kinds).toContain('SYNTAX_ERROR')

    const doStmt = res.unparsed.find((u) => u.kind === 'DoStmt')
    const viewStmt = res.unparsed.find((u) => u.kind === 'ViewStmt')
    expect(doStmt?.impact).toBe('may-change-schema')
    expect(doStmt?.reason).toMatch(/tables|columns|foreign keys/i)
    expect(viewStmt?.impact).toBe('not-in-erd')
  })

  it('parses the repository demo/schema.sql fixture with full table, column, FK, index, and enum coverage', async () => {
    const demoSqlPath = resolve(
      import.meta.dirname,
      '../../../../demo/schema.sql',
    )
    const sql = readFileSync(demoSqlPath, 'utf8')
    const res = await parsePostgresSchema(sql, {
      sourcePath: 'demo/schema.sql',
    })

    expect(res.errors).toEqual([])
    const tableNames = Object.keys(res.schema.tables)
    const columnCount = Object.values(res.schema.tables).reduce(
      (acc, t) => acc + Object.keys(t.columns).length,
      0,
    )
    const rels = extractRelationships(res.schema)
    const indexCount = Object.values(res.schema.tables).reduce(
      (acc, t) => acc + Object.keys(t.indexes).length,
      0,
    )

    // demo/schema.sql has 23 tables, 225 columns, 29 foreign keys, 31 indexes, 1 enum, 2 extensions
    expect(tableNames).toHaveLength(23)
    expect(columnCount).toBe(225)
    expect(rels).toHaveLength(29)
    expect(indexCount).toBe(31)
    expect(Object.keys(res.schema.enums)).toHaveLength(1)
    expect(Object.keys(res.schema.extensions)).toHaveLength(2)
  })

  it('replays all 37 real migration files in demo/migrations without syntax errors', async () => {
    const dir = resolve(import.meta.dirname, '../../../../demo/migrations')
    const files = readdirSync(dir)
      .filter((f) => f.endsWith('.sql'))
      .sort()
      .map((name) => ({
        path: `demo/migrations/${name}`,
        sql: readFileSync(resolve(dir, name), 'utf8'),
      }))

    expect(files).toHaveLength(37)
    const res = await parsePostgresMigrations(files)
    expect(res.errors).toEqual([])
    expect(Object.keys(res.schema.tables).length).toBeGreaterThanOrEqual(20)
  })

  it('skips multi-MB DML seed statements before WASM, handles AT_AlterConstraint, and resolves implicit FK target PK columns', async () => {
    const bigRow = `('${'x'.repeat(200)}')`
    const hugeInsert = `INSERT INTO items (item_code) VALUES ${Array.from({ length: 12_000 }, () => bigRow).join(',')};`
    expect(hugeInsert.length).toBeGreaterThan(2_400_000)

    const sql = `
      CREATE TABLE items (
        item_code varchar(64) PRIMARY KEY,
        label text NOT NULL
      );

      CREATE TABLE item_tags (
        tag_id bigint PRIMARY KEY,
        item_code varchar(64) NOT NULL REFERENCES items ON DELETE CASCADE
      );

      CREATE TABLE buckets (
        tenant_key text NOT NULL,
        seq_no integer NOT NULL,
        PRIMARY KEY (tenant_key, seq_no)
      );

      CREATE TABLE bucket_links (
        link_id bigint PRIMARY KEY,
        tenant_key text NOT NULL,
        seq_no integer NOT NULL,
        CONSTRAINT fk_bucket FOREIGN KEY (tenant_key, seq_no) REFERENCES buckets
      );

      ALTER TABLE item_tags ALTER CONSTRAINT item_tags_item_code_fkey DEFERRABLE INITIALLY DEFERRED;

      -- Leading comment before huge seed DML
      ${hugeInsert}
      WITH cte AS (SELECT item_code FROM items) UPDATE items SET label = 'ok' WHERE item_code IN (SELECT item_code FROM cte);
    `

    const res = await parsePostgresSchema(sql, {
      sourcePath: 'seed_and_fk.sql',
    })
    expect(res.errors).toEqual([])
    expect(res.unparsed).toEqual([])

    const itemTagsFk =
      res.schema.tables['item_tags']?.constraints['item_tags_item_code_fkey']
    expect(itemTagsFk).toMatchObject({
      type: 'FOREIGN KEY',
      columnNames: ['item_code'],
      targetTableName: 'items',
      targetColumnNames: ['item_code'],
    })

    const bucketFk = res.schema.tables['bucket_links']?.constraints['fk_bucket']
    expect(bucketFk).toMatchObject({
      type: 'FOREIGN KEY',
      columnNames: ['tenant_key', 'seq_no'],
      targetTableName: 'buckets',
      targetColumnNames: ['tenant_key', 'seq_no'],
    })
  })
})
