import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { formatPlanReportHuman, runPlanCommand } from '../commands/plan.ts'

const tempDirs: string[] = []

const makeTempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'cf-v2-plan-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('crowfoot erd plan', () => {
  it('reports added, removed, orphan, unplaced, and stale sidecar entries and cleans with --update', async () => {
    const work = makeTempDir()
    const sqlPath = join(work, 'schema.sql')
    const layoutDir = join(work, 'layout')
    const prevSchemaPath = join(layoutDir, 'schema.json')

    writeFileSync(
      sqlPath,
      `
CREATE TABLE users (id bigint PRIMARY KEY);
CREATE TABLE orders (id bigint PRIMARY KEY, user_id bigint NOT NULL REFERENCES users(id));
CREATE TABLE audit_logs (id bigint PRIMARY KEY, body text);
`,
      'utf8',
    )

    const { mkdirSync } = await import('node:fs')
    mkdirSync(layoutDir)

    writeFileSync(
      prevSchemaPath,
      JSON.stringify({
        tables: {
          users: {
            name: 'users',
            comment: null,
            columns: {},
            indexes: {},
            constraints: {},
          },
          legacy_sessions: {
            name: 'legacy_sessions',
            comment: null,
            columns: {},
            indexes: {},
            constraints: {},
          },
        },
        enums: {},
        extensions: {},
      }),
    )

    writeFileSync(
      join(layoutDir, 'layout.json'),
      JSON.stringify({
        users: { x: 100, y: 100, color: 'sky' },
        legacy_sessions: { x: 400, y: 100 },
      }),
    )

    writeFileSync(
      join(layoutDir, 'groups.json'),
      JSON.stringify([
        { id: 'g1', name: 'Mixed', tableNames: ['users', 'legacy_sessions'] },
        { id: 'g2', name: 'DeadOnly', tableNames: ['legacy_sessions'] },
      ]),
    )

    writeFileSync(
      join(layoutDir, 'memos.json'),
      JSON.stringify([
        { id: 'm1', x: 10, y: 10, width: 200, height: 100, text: 'hello' },
      ]),
    )

    // Dry plan first
    const dry = await runPlanCommand({ input: sqlPath, layoutDir })
    expect(dry.totalTables).toBe(3)
    expect(dry.addedTables).toEqual(['audit_logs', 'orders'])
    expect(dry.removedTables).toEqual(['legacy_sessions'])
    expect(dry.orphanTables).toEqual(['audit_logs'])
    expect(dry.unplacedInLayout).toEqual(['audit_logs', 'orders'])
    expect(dry.staleLayoutKeys).toEqual(['legacy_sessions'])
    expect(dry.staleGroupTables).toEqual([
      { groupId: 'g1', tableName: 'legacy_sessions' },
      { groupId: 'g2', tableName: 'legacy_sessions' },
    ])
    expect(dry.memoCount).toBe(1)
    expect(dry.updatedFiles).toEqual([])
    expect(formatPlanReportHuman(dry)).toContain('Stale keys in layout.json: 1')

    // Apply --update
    const applied = await runPlanCommand({
      input: sqlPath,
      layoutDir,
      update: true,
    })
    expect(applied.updatedFiles).toEqual([
      'schema.json',
      'layout.json',
      'groups.json',
    ])

    const nextLayout = JSON.parse(
      readFileSync(join(layoutDir, 'layout.json'), 'utf8'),
    ) as Record<string, unknown>
    expect(Object.keys(nextLayout)).toEqual(['users'])

    const nextGroups = JSON.parse(
      readFileSync(join(layoutDir, 'groups.json'), 'utf8'),
    ) as {
      id: string
      tableNames: string[]
    }[]
    expect(nextGroups).toEqual([
      { id: 'g1', name: 'Mixed', tableNames: ['users'] },
    ])

    const nextSchema = JSON.parse(
      readFileSync(join(layoutDir, 'schema.json'), 'utf8'),
    ) as {
      tables: Record<string, unknown>
    }
    expect(Object.keys(nextSchema.tables).sort()).toEqual([
      'audit_logs',
      'orders',
      'users',
    ])
  })
})
