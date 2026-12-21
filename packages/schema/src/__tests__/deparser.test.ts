import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parse as parseYaml } from 'yaml'
import { deparseSchema } from '../deparser/index.ts'
import { diffSchemas } from '../diff/diffSchemas.ts'
import { parsePostgresSchema } from '../parser/index.ts'

describe('Clean-room deparsers, round-trip & End-to-End SQL Diff', () => {
  it('round-trips PostgreSQL DDL with zero diffSchemas changes', async () => {
    const sourceSql = `
      CREATE EXTENSION IF NOT EXISTS "pgcrypto";
      CREATE TYPE "user_role" AS ENUM ('admin', 'editor', 'viewer');

      CREATE TABLE "orgs" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "name" varchar(120) NOT NULL,
        CONSTRAINT "orgs_pkey" PRIMARY KEY ("id"),
        CONSTRAINT "orgs_name_key" UNIQUE ("name")
      );

      CREATE TABLE "users" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "org_id" uuid NOT NULL,
        "email" varchar(255) NOT NULL,
        "role" user_role NOT NULL DEFAULT 'viewer',
        "tags" text[] NOT NULL DEFAULT '{}'::text[],
        "score" numeric(10, 2) NOT NULL DEFAULT 0,
        "bio" text,
        CONSTRAINT "users_pkey" PRIMARY KEY ("id"),
        CONSTRAINT "users_score_chk" CHECK (score >= 0)
      );

      ALTER TABLE "users"
        ADD CONSTRAINT "users_org_fkey"
        FOREIGN KEY ("org_id") REFERENCES "orgs" ("id")
        ON UPDATE RESTRICT ON DELETE CASCADE;

      CREATE UNIQUE INDEX "idx_users_email" ON "users" USING btree ("email");
      COMMENT ON TABLE "users" IS 'Registered users';
      COMMENT ON COLUMN "users"."email" IS 'Primary email address';
    `

    const first = await parsePostgresSchema(sourceSql)
    expect(first.errors).toEqual([])

    const deparsed = deparseSchema(first.schema, 'postgresql')
    expect(deparsed.ok).toBe(true)
    if (!deparsed.ok) return

    const second = await parsePostgresSchema(deparsed.output)
    expect(second.errors).toEqual([])

    const diff = diffSchemas(first.schema, second.schema)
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
    expect(second.schema.enums).toEqual(first.schema.enums)
    expect(second.schema.extensions).toEqual(first.schema.extensions)
  })

  it('round-trips real demo/schema.sql through postgresql deparser with zero schema diff', async () => {
    const demoSqlPath = resolve(
      import.meta.dirname,
      '../../../../demo/schema.sql',
    )
    const rawSql = readFileSync(demoSqlPath, 'utf8')

    const parsedA = await parsePostgresSchema(rawSql)
    expect(parsedA.errors).toEqual([])

    const emitted = deparseSchema(parsedA.schema, 'postgresql')
    expect(emitted.ok).toBe(true)
    if (!emitted.ok) return

    const parsedB = await parsePostgresSchema(emitted.output)
    expect(parsedB.errors).toEqual([])

    const diff = diffSchemas(parsedA.schema, parsedB.schema)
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

  it('deparses IR into MySQL 8 DDL and human-readable YAML', async () => {
    const sql = `
      CREATE TYPE status_kind AS ENUM ('open', 'closed');
      CREATE TABLE accounts (
        id serial PRIMARY KEY,
        ext_id uuid NOT NULL,
        active boolean NOT NULL DEFAULT true,
        payload jsonb,
        status status_kind NOT NULL DEFAULT 'open',
        created_at timestamptz NOT NULL DEFAULT now()
      );
      COMMENT ON TABLE accounts IS 'Customer accounts';
      COMMENT ON COLUMN accounts.ext_id IS 'External UUID';
    `
    const parsed = await parsePostgresSchema(sql)
    expect(parsed.errors).toEqual([])

    const mysql = deparseSchema(parsed.schema, 'mysql')
    expect(mysql.ok).toBe(true)
    if (mysql.ok) {
      expect(mysql.output).toContain('CREATE TABLE `accounts`')
      expect(mysql.output).toContain('`id` INT NOT NULL AUTO_INCREMENT')
      expect(mysql.output).toContain('`ext_id` CHAR(36) NOT NULL')
      expect(mysql.output).toContain('`active` TINYINT(1) NOT NULL DEFAULT 1')
      expect(mysql.output).toContain('`payload` JSON')
      expect(mysql.output).toContain(
        "`status` ENUM('open', 'closed') NOT NULL DEFAULT 'open'",
      )
      expect(mysql.output).toContain('`created_at` DATETIME(6) NOT NULL')
      expect(mysql.output).toContain("COMMENT='Customer accounts'")
    }

    const yaml = deparseSchema(parsed.schema, 'yaml')
    expect(yaml.ok).toBe(true)
    if (yaml.ok) {
      const roundTripped = parseYaml(yaml.output) as {
        tables?: Record<string, unknown>
      }
      expect(Object.keys(roundTripped.tables ?? {})).toEqual(['accounts'])
    }
  })

  it('computes End-to-End SQL Diff between two schema versions', async () => {
    const v1Sql = `
      CREATE TABLE users (
        id uuid PRIMARY KEY,
        age integer,
        legacy_flag boolean NOT NULL DEFAULT false
      );
      CREATE TABLE audit_v1 (
        id uuid PRIMARY KEY,
        user_id uuid NOT NULL REFERENCES users(id)
      );
    `
    const v2Sql = `
      CREATE TABLE users (
        id uuid PRIMARY KEY,
        age bigint NOT NULL,
        email varchar(255) NOT NULL
      );
      CREATE TABLE invoices (
        id uuid PRIMARY KEY,
        user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT
      );
    `

    const [p1, p2] = await Promise.all([
      parsePostgresSchema(v1Sql),
      parsePostgresSchema(v2Sql),
    ])
    expect(p1.errors).toEqual([])
    expect(p2.errors).toEqual([])

    const diff = diffSchemas(p1.schema, p2.schema)
    expect(diff.summary).toEqual({
      tablesAdded: 1,
      tablesRemoved: 1,
      tablesModified: 1,
      columnsAdded: 3,
      columnsRemoved: 3,
      columnsModified: 1,
      relationsAdded: 1,
      relationsRemoved: 1,
    })
    expect(diff.tables['audit_v1']?.removedTableSnapshot?.name).toBe('audit_v1')
    expect(diff.tables['users']?.columns['age']).toMatchObject({
      kind: 'modified',
      changes: [
        { field: 'type', before: 'integer', after: 'bigint' },
        { field: 'notNull', before: false, after: true },
      ],
    })
    expect(diff.relations['users.id->invoices.user_id']?.kind).toBe('added')
    expect(diff.relations['users.id->audit_v1.user_id']?.kind).toBe('removed')
  })
})
