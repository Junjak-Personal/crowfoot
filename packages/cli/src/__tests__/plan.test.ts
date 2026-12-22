import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { formatPlanReportHuman, runPlanCommand } from '../commands/plan.ts'

const SHOP_SQL = `
CREATE SCHEMA shop;
CREATE TABLE shop.users (id uuid PRIMARY KEY);
CREATE TABLE shop.orders (id uuid PRIMARY KEY, user_id uuid REFERENCES shop.users(id));
CREATE TABLE shop.refunds (id uuid PRIMARY KEY, order_id uuid REFERENCES shop.orders(id));
`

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

  it('reports ungrouped tables and fails --check without writing files (#9)', async () => {
    const work = makeTempDir()
    const sqlPath = join(work, 'shop.sql')
    const layoutDir = join(work, 'erd')
    mkdirSync(layoutDir)
    writeFileSync(sqlPath, SHOP_SQL, 'utf8')

    const groupsRaw = JSON.stringify([
      { id: 'g1', name: 'Sales', tableNames: ['shop.users', 'shop.orders'] },
    ])
    writeFileSync(join(layoutDir, 'groups.json'), groupsRaw, 'utf8')

    const dry = await runPlanCommand({ input: sqlPath, layoutDir })
    expect(dry.exitCode).toBe(0)
    expect(dry.ungroupedTables).toEqual(['shop.refunds'])
    expect(dry.duplicateGroupTables).toEqual([])
    expect(dry.staleGroupTables).toEqual([])
    expect(formatPlanReportHuman(dry)).toContain('Ungrouped tables: 1')
    expect(formatPlanReportHuman(dry)).toContain('shop.refunds')

    const check = await runPlanCommand({
      input: sqlPath,
      layoutDir,
      check: true,
    })
    expect(check.exitCode).toBe(1)
    expect(check.updatedFiles).toEqual([])
    expect(existsSync(join(layoutDir, 'schema.json'))).toBe(false)
    expect(readFileSync(join(layoutDir, 'groups.json'), 'utf8')).toBe(groupsRaw)
  })

  it('reports duplicate group memberships and fails --check without writing files (#9)', async () => {
    const work = makeTempDir()
    const sqlPath = join(work, 'shop.sql')
    const layoutDir = join(work, 'erd')
    mkdirSync(layoutDir)
    writeFileSync(sqlPath, SHOP_SQL, 'utf8')

    const groupsRaw = JSON.stringify([
      { id: 'g1', name: 'Sales', tableNames: ['shop.users', 'shop.orders'] },
      {
        id: 'g2',
        name: 'Billing',
        tableNames: ['shop.orders', 'shop.refunds'],
      },
    ])
    writeFileSync(join(layoutDir, 'groups.json'), groupsRaw, 'utf8')

    const dry = await runPlanCommand({ input: sqlPath, layoutDir })
    expect(dry.exitCode).toBe(0)
    expect(dry.ungroupedTables).toEqual([])
    expect(dry.staleGroupTables).toEqual([])
    expect(dry.duplicateGroupTables).toEqual([
      { tableName: 'shop.orders', groupIds: ['g1', 'g2'] },
    ])
    expect(formatPlanReportHuman(dry)).toContain('Duplicate group tables: 1')

    const check = await runPlanCommand({
      input: sqlPath,
      layoutDir,
      check: true,
    })
    expect(check.exitCode).toBe(1)
    expect(check.updatedFiles).toEqual([])
    expect(readFileSync(join(layoutDir, 'groups.json'), 'utf8')).toBe(groupsRaw)
  })

  it('passes --check when groups.json is absent, empty, or matches every table cleanly (#9)', async () => {
    const work = makeTempDir()
    const sqlPath = join(work, 'shop.sql')
    const layoutDir = join(work, 'erd')
    mkdirSync(layoutDir)
    writeFileSync(sqlPath, SHOP_SQL, 'utf8')

    // Absent groups.json -> not using groups -> exit 0
    const noGroups = await runPlanCommand({
      input: sqlPath,
      layoutDir,
      check: true,
    })
    expect(noGroups.exitCode).toBe(0)
    expect(noGroups.ungroupedTables).toEqual([])
    expect(noGroups.duplicateGroupTables).toEqual([])
    expect(noGroups.staleGroupTables).toEqual([])

    // Empty groups.json -> not using groups -> exit 0
    writeFileSync(join(layoutDir, 'groups.json'), '[]\n', 'utf8')
    const emptyGroups = await runPlanCommand({
      input: sqlPath,
      layoutDir,
      check: true,
    })
    expect(emptyGroups.exitCode).toBe(0)
    expect(emptyGroups.ungroupedTables).toEqual([])

    // Complete, valid groups.json -> exit 0
    const validGroups = JSON.stringify([
      {
        id: 'g1',
        name: 'Sales',
        tableNames: ['shop.users', 'shop.orders', 'shop.refunds'],
      },
    ])
    writeFileSync(join(layoutDir, 'groups.json'), validGroups, 'utf8')
    const ok = await runPlanCommand({
      input: sqlPath,
      layoutDir,
      check: true,
    })
    expect(ok.exitCode).toBe(0)
    expect(ok.ungroupedTables).toEqual([])
    expect(ok.duplicateGroupTables).toEqual([])
    expect(ok.staleGroupTables).toEqual([])
    expect(existsSync(join(layoutDir, 'schema.json'))).toBe(false)
    expect(readFileSync(join(layoutDir, 'groups.json'), 'utf8')).toBe(
      validGroups,
    )
  })

  it('rejects combining --check and --update (#9)', async () => {
    const work = makeTempDir()
    const sqlPath = join(work, 'shop.sql')
    const layoutDir = join(work, 'erd')
    mkdirSync(layoutDir)
    writeFileSync(sqlPath, SHOP_SQL, 'utf8')

    await expect(
      runPlanCommand({
        input: sqlPath,
        layoutDir,
        check: true,
        update: true,
      }),
    ).rejects.toThrow(/--check.*--update/i)
    expect(existsSync(join(layoutDir, 'schema.json'))).toBe(false)
  })

  it('refuses --update and writes no files when groups.json or layout.json has zero schema matches (#10)', async () => {
    const work = makeTempDir()
    const sqlPath = join(work, 'shop.sql')
    const layoutDir = join(work, 'erd')
    mkdirSync(layoutDir)
    writeFileSync(sqlPath, SHOP_SQL, 'utf8')

    const prevSchemaRaw = JSON.stringify({
      tables: {},
      enums: {},
      extensions: {},
    })
    const groupsRaw = JSON.stringify([
      { id: 'g1', name: 'Sales', tableNames: ['users', 'orders', 'refunds'] },
    ])
    const layoutRaw = JSON.stringify({
      users: { x: 0, y: 0 },
      orders: { x: 400, y: 0 },
      refunds: { x: 800, y: 0 },
    })
    writeFileSync(join(layoutDir, 'schema.json'), prevSchemaRaw, 'utf8')
    writeFileSync(join(layoutDir, 'groups.json'), groupsRaw, 'utf8')
    writeFileSync(join(layoutDir, 'layout.json'), layoutRaw, 'utf8')

    // --check also fails on complete prefix mismatch
    const check = await runPlanCommand({
      input: sqlPath,
      layoutDir,
      check: true,
    })
    expect(check.exitCode).toBe(1)
    expect(check.staleGroupTables).toHaveLength(3)
    expect(check.ungroupedTables).toEqual([
      'shop.orders',
      'shop.refunds',
      'shop.users',
    ])

    // --update must abort before writing ANY file (including schema.json)
    const update = await runPlanCommand({
      input: sqlPath,
      layoutDir,
      update: true,
    })
    expect(update.exitCode).toBe(1)
    expect(update.updatedFiles).toEqual([])
    expect(update.errors.length).toBeGreaterThanOrEqual(2)
    expect(
      update.errors.some(
        (e) =>
          e.includes('groups.json') &&
          e.includes('users') &&
          e.includes('shop.'),
      ),
    ).toBe(true)
    expect(
      update.errors.some(
        (e) =>
          e.includes('layout.json') &&
          e.includes('users') &&
          e.includes('shop.'),
      ),
    ).toBe(true)

    // Files must be byte-for-byte untouched
    expect(readFileSync(join(layoutDir, 'schema.json'), 'utf8')).toBe(
      prevSchemaRaw,
    )
    expect(readFileSync(join(layoutDir, 'groups.json'), 'utf8')).toBe(groupsRaw)
    expect(readFileSync(join(layoutDir, 'layout.json'), 'utf8')).toBe(layoutRaw)

    // Even if groups.json matches, a zero-match layout.json must still abort all writes
    const validGroupsRaw = JSON.stringify([
      {
        id: 'g1',
        name: 'Sales',
        tableNames: ['shop.users', 'shop.orders', 'shop.refunds'],
      },
    ])
    writeFileSync(join(layoutDir, 'groups.json'), validGroupsRaw, 'utf8')
    const layoutMismatchOnly = await runPlanCommand({
      input: sqlPath,
      layoutDir,
      update: true,
    })
    expect(layoutMismatchOnly.exitCode).toBe(1)
    expect(layoutMismatchOnly.updatedFiles).toEqual([])
    expect(readFileSync(join(layoutDir, 'schema.json'), 'utf8')).toBe(
      prevSchemaRaw,
    )
    expect(readFileSync(join(layoutDir, 'layout.json'), 'utf8')).toBe(layoutRaw)
  })

  it('prunes only stale entries on partial mismatch with --update (#10)', async () => {
    const work = makeTempDir()
    const sqlPath = join(work, 'shop.sql')
    const layoutDir = join(work, 'erd')
    mkdirSync(layoutDir)
    writeFileSync(sqlPath, SHOP_SQL, 'utf8')

    writeFileSync(
      join(layoutDir, 'groups.json'),
      JSON.stringify([
        {
          id: 'g1',
          name: 'Sales',
          tableNames: ['shop.users', 'shop.orders', 'shop.legacy'],
        },
      ]),
      'utf8',
    )
    writeFileSync(
      join(layoutDir, 'layout.json'),
      JSON.stringify({
        'shop.users': { x: 10, y: 20 },
        'shop.legacy': { x: 400, y: 20 },
      }),
      'utf8',
    )

    const check = await runPlanCommand({
      input: sqlPath,
      layoutDir,
      check: true,
    })
    expect(check.exitCode).toBe(1)

    const updated = await runPlanCommand({
      input: sqlPath,
      layoutDir,
      update: true,
    })
    expect(updated.exitCode).toBe(0)
    expect(updated.errors).toEqual([])
    expect(updated.updatedFiles).toEqual([
      'schema.json',
      'layout.json',
      'groups.json',
    ])
    expect(
      JSON.parse(readFileSync(join(layoutDir, 'groups.json'), 'utf8')),
    ).toEqual([
      { id: 'g1', name: 'Sales', tableNames: ['shop.users', 'shop.orders'] },
    ])
    expect(
      Object.keys(
        JSON.parse(readFileSync(join(layoutDir, 'layout.json'), 'utf8')),
      ),
    ).toEqual(['shop.users'])
  })

  it('wires CLI stderr warnings for arrange and exitCode for plan --check / --update', async () => {
    const { createProgram } = await import('../index.ts')
    const { vi } = await import('vitest')

    const work = makeTempDir()
    const sqlPath = join(work, 'shop.sql')
    const layoutDir = join(work, 'erd')
    mkdirSync(layoutDir)
    writeFileSync(sqlPath, SHOP_SQL, 'utf8')
    writeFileSync(
      join(layoutDir, 'groups.json'),
      JSON.stringify([
        { id: 'g1', name: 'Sales', tableNames: ['users', 'orders', 'refunds'] },
      ]),
      'utf8',
    )

    const stdoutChunks: string[] = []
    const stderrChunks: string[] = []
    const stdoutSpy = vi
      .spyOn(process.stdout, 'write')
      .mockImplementation((chunk) => {
        stdoutChunks.push(String(chunk))
        return true
      })
    const stderrSpy = vi
      .spyOn(process.stderr, 'write')
      .mockImplementation((chunk) => {
        stderrChunks.push(String(chunk))
        return true
      })
    const prevExitCode = process.exitCode

    try {
      // 1. erd arrange --json writes warning to stderr and keeps stdout valid JSON
      process.exitCode = undefined
      await createProgram().parseAsync([
        'node',
        'crowfoot',
        'erd',
        'arrange',
        '--input',
        sqlPath,
        '--layout-dir',
        layoutDir,
        '--json',
      ])
      expect(process.exitCode ?? 0).toBe(0)
      expect(() => JSON.parse(stdoutChunks.join(''))).not.toThrow()
      expect(stderrChunks.join('')).toContain('3 table(s) not found in schema')

      // 2. erd plan --check sets process.exitCode = 1
      stdoutChunks.length = 0
      stderrChunks.length = 0
      process.exitCode = undefined
      await createProgram().parseAsync([
        'node',
        'crowfoot',
        'erd',
        'plan',
        '--input',
        sqlPath,
        '--layout-dir',
        layoutDir,
        '--check',
        '--json',
      ])
      expect(process.exitCode).toBe(1)
      const planJson = JSON.parse(stdoutChunks.join('')) as {
        ungroupedTables: string[]
        staleGroupTables: unknown[]
      }
      expect(planJson.ungroupedTables).toHaveLength(3)
      expect(planJson.staleGroupTables).toHaveLength(3)
    } finally {
      process.exitCode = prevExitCode
      stdoutSpy.mockRestore()
      stderrSpy.mockRestore()
    }
  })
})
