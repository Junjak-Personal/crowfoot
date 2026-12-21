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
})
