import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  estimateTableHeight,
  LAYOUT_METRICS,
  type Table,
} from '@crowfoot/schema'
import { afterEach, describe, expect, it } from 'vitest'
import { computeTableDimensions } from '../arrange/geometry.ts'
import {
  formatArrangeReportHuman,
  runArrangeCommand,
} from '../commands/arrange.ts'

const tempDirs: string[] = []

const makeTempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'cf-v2-arrange-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

const SAMPLE_SQL = `
CREATE TABLE orgs (
  id bigint PRIMARY KEY,
  name text NOT NULL
);

CREATE TABLE users (
  id bigint PRIMARY KEY,
  org_id bigint NOT NULL REFERENCES orgs(id),
  email text NOT NULL
);

CREATE TABLE projects (
  id bigint PRIMARY KEY,
  org_id bigint NOT NULL REFERENCES orgs(id),
  owner_id bigint NOT NULL REFERENCES users(id),
  title text NOT NULL
);

CREATE TABLE feature_flags (
  key text PRIMARY KEY,
  enabled boolean NOT NULL DEFAULT false
);

CREATE TABLE system_settings (
  key text PRIMARY KEY,
  value jsonb
);
`

describe('crowfoot erd arrange', () => {
  it('computes table dimensions strictly from shared LAYOUT_METRICS SSOT', () => {
    const table: Table = {
      name: 'users',
      comment: null,
      columns: {
        id: {
          name: 'id',
          type: 'bigint',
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
        created_at: {
          name: 'created_at',
          type: 'timestamptz',
          default: null,
          check: null,
          notNull: true,
          comment: null,
        },
      },
      indexes: {},
      constraints: {},
    }

    const dims = computeTableDimensions(table)
    expect(dims.width).toBeGreaterThanOrEqual(LAYOUT_METRICS.MIN_TABLE_WIDTH)
    expect(dims.width).toBeLessThanOrEqual(LAYOUT_METRICS.MAX_TABLE_WIDTH)
    expect(dims.height).toBe(estimateTableHeight(3))
  })

  it('detects overlaps and unplaced tables with --check, then fixes them with arrange', async () => {
    const work = makeTempDir()
    const sqlPath = join(work, 'schema.sql')
    const layoutDir = join(work, 'layout')
    mkdirSync(layoutDir)
    writeFileSync(sqlPath, SAMPLE_SQL, 'utf8')

    // Write intentionally overlapping + incomplete layout with tint color
    writeFileSync(
      join(layoutDir, 'layout.json'),
      JSON.stringify({
        orgs: { x: 0, y: 0, color: 'green' },
        users: { x: 20, y: 20 },
      }),
    )

    const badCheck = await runArrangeCommand({
      input: sqlPath,
      layoutDir,
      check: true,
    })
    expect(badCheck.exitCode).toBe(1)
    expect(badCheck.overlaps.length).toBe(1)
    expect(badCheck.unplaced).toEqual([
      'feature_flags',
      'projects',
      'system_settings',
    ])
    expect(formatArrangeReportHuman(badCheck)).toContain('FAIL: layout check')

    // Arrange automatically
    const arranged = await runArrangeCommand({
      input: sqlPath,
      layoutDir,
    })
    expect(arranged.exitCode).toBe(0)
    expect(arranged.overlaps).toHaveLength(0)
    expect(arranged.unplaced).toHaveLength(0)
    expect(arranged.connectedCount).toBe(3)
    expect(arranged.orphanCount).toBe(2)

    // Verify existing tint color was preserved
    const written = JSON.parse(
      readFileSync(join(layoutDir, 'layout.json'), 'utf8'),
    ) as Record<string, { x: number; y: number; color?: string }>
    expect(written.orgs?.color).toBe('green')
    expect(Object.keys(written)).toHaveLength(5)

    // Re-check must pass cleanly with 0 overlaps
    const okCheck = await runArrangeCommand({
      input: sqlPath,
      layoutDir,
      check: true,
    })
    expect(okCheck.exitCode).toBe(0)
    expect(okCheck.overlaps).toHaveLength(0)
    expect(okCheck.unplaced).toHaveLength(0)
    expect(formatArrangeReportHuman(okCheck)).toContain('OK: 5 tables checked')
  })

  it('keeps grouped tables together without group box overlaps and catches overlaps in --check', async () => {
    const work = makeTempDir()
    const sqlPath = join(work, 'schema.sql')
    const layoutDir = join(work, 'erd')
    mkdirSync(layoutDir)

    const issue3Sql = `
CREATE TABLE users  (id uuid PRIMARY KEY, name text NOT NULL);
CREATE TABLE posts  (id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id));
CREATE TABLE orders (id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id));
CREATE TABLE items  (id uuid PRIMARY KEY, order_id uuid NOT NULL REFERENCES orders(id));
`
    writeFileSync(sqlPath, issue3Sql, 'utf8')
    writeFileSync(
      join(layoutDir, 'groups.json'),
      JSON.stringify([
        { id: 'a', name: 'A', tableNames: ['users', 'items'] },
        { id: 'b', name: 'B', tableNames: ['posts', 'orders'] },
      ]),
    )
    // Flat FK-only layout where group A spans over group B
    writeFileSync(
      join(layoutDir, 'layout.json'),
      JSON.stringify({
        users: { x: 12, y: 12 },
        posts: { x: 432, y: 12 },
        orders: { x: 432, y: 146 },
        items: { x: 692, y: 146 },
      }),
    )

    const badCheck = await runArrangeCommand({
      input: sqlPath,
      layoutDir,
      check: true,
    })
    expect(badCheck.exitCode).toBe(1)
    expect(badCheck.overlaps).toHaveLength(0)
    expect(badCheck.groupOverlaps).toHaveLength(1)
    expect(badCheck.groupOverlaps[0]?.a).toBe('a')
    expect(badCheck.groupOverlaps[0]?.b).toBe('b')

    // Arrange must place each group cleanly with 0 table/group overlaps
    const arranged = await runArrangeCommand({
      input: sqlPath,
      layoutDir,
    })
    expect(arranged.exitCode).toBe(0)
    expect(arranged.overlaps).toHaveLength(0)
    expect(arranged.groupOverlaps).toHaveLength(0)
    expect(arranged.ungroupedIntrusions).toHaveLength(0)
    expect(arranged.groupCount).toBe(2)

    const okCheck = await runArrangeCommand({
      input: sqlPath,
      layoutDir,
      check: true,
    })
    expect(okCheck.exitCode).toBe(0)
    expect(okCheck.groupOverlaps).toHaveLength(0)
    expect(okCheck.ungroupedIntrusions).toHaveLength(0)
  })

  it('flags ungrouped tables intruding into group boxes and header collisions in --check', async () => {
    const work = makeTempDir()
    const sqlPath = join(work, 'schema.sql')
    const layoutDir = join(work, 'erd')
    mkdirSync(layoutDir)

    const sql = `
CREATE TABLE users (id uuid PRIMARY KEY, name text NOT NULL);
CREATE TABLE items (id uuid PRIMARY KEY, name text NOT NULL);
CREATE TABLE posts (id uuid PRIMARY KEY, name text NOT NULL);
CREATE TABLE audit_logs (id uuid PRIMARY KEY, body text NOT NULL);
`
    writeFileSync(sqlPath, sql, 'utf8')
    writeFileSync(
      join(layoutDir, 'groups.json'),
      JSON.stringify([
        { id: 'a', name: 'A', tableNames: ['users', 'items'] },
        { id: 'b', name: 'B', tableNames: ['posts'] },
      ]),
    )
    // Group A spans x=0..600, y=0..94; audit_logs sits inside group A's backdrop;
    // Group B's backdrop starts at y=132 (below A's backdrop bottom 122),
    // but B's header pill extends 36px upward to y=96, overlapping A's backdrop!
    writeFileSync(
      join(layoutDir, 'layout.json'),
      JSON.stringify({
        users: { x: 0, y: 0 },
        items: { x: 600, y: 0 },
        audit_logs: { x: 300, y: 0 },
        posts: { x: 0, y: 160 },
      }),
    )

    const badCheck = await runArrangeCommand({
      input: sqlPath,
      layoutDir,
      check: true,
    })
    expect(badCheck.exitCode).toBe(1)
    expect(badCheck.overlaps).toHaveLength(0)
    expect(badCheck.groupOverlaps).toHaveLength(1)
    expect(badCheck.ungroupedIntrusions).toEqual([
      expect.objectContaining({ table: 'audit_logs', group: 'a' }),
    ])

    // Arrange resolves both the header collision and the ungrouped intrusion
    const arranged = await runArrangeCommand({
      input: sqlPath,
      layoutDir,
    })
    expect(arranged.exitCode).toBe(0)
    expect(arranged.overlaps).toHaveLength(0)
    expect(arranged.groupOverlaps).toHaveLength(0)
    expect(arranged.ungroupedIntrusions).toHaveLength(0)

    const okCheck = await runArrangeCommand({
      input: sqlPath,
      layoutDir,
      check: true,
    })
    expect(okCheck.exitCode).toBe(0)
    expect(okCheck.groupOverlaps).toHaveLength(0)
    expect(okCheck.ungroupedIntrusions).toHaveLength(0)
  })

  it('warns when groups.json names tables missing from schema without warning on ungrouped tables (#9)', async () => {
    const work = makeTempDir()
    const sqlPath = join(work, 'shop.sql')
    const layoutDir = join(work, 'erd')
    mkdirSync(layoutDir)

    writeFileSync(
      sqlPath,
      `
CREATE SCHEMA shop;
CREATE TABLE shop.users (id uuid PRIMARY KEY);
CREATE TABLE shop.orders (id uuid PRIMARY KEY, user_id uuid REFERENCES shop.users(id));
CREATE TABLE shop.refunds (id uuid PRIMARY KEY, order_id uuid REFERENCES shop.orders(id));
`,
      'utf8',
    )

    // Unknown names (prefix mismatch): warn with count + example, keep exitCode 0 & layout behavior
    writeFileSync(
      join(layoutDir, 'groups.json'),
      JSON.stringify([
        { id: 'g1', name: 'Sales', tableNames: ['users', 'orders', 'refunds'] },
      ]),
      'utf8',
    )

    const mismatchArrange = await runArrangeCommand({
      input: sqlPath,
      layoutDir,
    })
    expect(mismatchArrange.exitCode).toBe(0)
    expect(mismatchArrange.groupCount).toBe(0)
    expect(mismatchArrange.warnings).toHaveLength(1)
    expect(mismatchArrange.warnings[0]).toContain('3')
    expect(mismatchArrange.warnings[0]).toContain('users')

    const mismatchCheck = await runArrangeCommand({
      input: sqlPath,
      layoutDir,
      check: true,
    })
    expect(mismatchCheck.exitCode).toBe(0)
    expect(mismatchCheck.warnings).toHaveLength(1)

    // Valid group names with an ungrouped table (shop.refunds): NO warning
    writeFileSync(
      join(layoutDir, 'groups.json'),
      JSON.stringify([
        { id: 'g1', name: 'Sales', tableNames: ['shop.users', 'shop.orders'] },
      ]),
      'utf8',
    )

    const ungroupedArrange = await runArrangeCommand({
      input: sqlPath,
      layoutDir,
    })
    expect(ungroupedArrange.exitCode).toBe(0)
    expect(ungroupedArrange.groupCount).toBe(1)
    expect(ungroupedArrange.warnings).toEqual([])
  })

  it('rejects broken layout.json, groups.json, or memos.json without overwriting layout.json', async () => {
    const work = makeTempDir()
    const sqlPath = join(work, 'shop.sql')
    writeFileSync(
      sqlPath,
      `
CREATE SCHEMA shop;
CREATE TABLE shop.users (id uuid PRIMARY KEY);
CREATE TABLE shop.orders (id uuid PRIMARY KEY, user_id uuid REFERENCES shop.users(id));
`,
      'utf8',
    )

    // 1. Broken layout.json (JSON syntax error) must NOT be overwritten
    const badLayoutDir = join(work, 'bad-layout')
    mkdirSync(badLayoutDir)
    const brokenLayout = '{"shop.users":{"x":10,"y":20,}}'
    writeFileSync(join(badLayoutDir, 'layout.json'), brokenLayout, 'utf8')

    await expect(
      runArrangeCommand({ input: sqlPath, layoutDir: badLayoutDir }),
    ).rejects.toThrow(/layout\.json/i)
    await expect(
      runArrangeCommand({
        input: sqlPath,
        layoutDir: badLayoutDir,
        check: true,
      }),
    ).rejects.toThrow(/layout\.json/i)
    expect(readFileSync(join(badLayoutDir, 'layout.json'), 'utf8')).toBe(
      brokenLayout,
    )

    // 2. Broken groups.json (wrong shape) must fail without writing layout.json
    const badGroupsDir = join(work, 'bad-groups')
    mkdirSync(badGroupsDir)
    writeFileSync(
      join(badGroupsDir, 'groups.json'),
      '[{"id":"g","name":"S","tables":["shop.users"]}]',
      'utf8',
    )

    await expect(
      runArrangeCommand({ input: sqlPath, layoutDir: badGroupsDir }),
    ).rejects.toThrow(/groups\.json.*tableNames/i)
    expect(
      (() => {
        try {
          readFileSync(join(badGroupsDir, 'layout.json'), 'utf8')
          return true
        } catch {
          return false
        }
      })(),
    ).toBe(false)

    // 3. Broken memos.json (wrong shape) must fail without writing layout.json
    const badMemosDir = join(work, 'bad-memos')
    mkdirSync(badMemosDir)
    writeFileSync(
      join(badMemosDir, 'memos.json'),
      '[{"id":"m1","text":999}]',
      'utf8',
    )

    await expect(
      runArrangeCommand({ input: sqlPath, layoutDir: badMemosDir }),
    ).rejects.toThrow(/memos\.json/i)
  })
})
