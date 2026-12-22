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
import { formatBuildReportHuman, runBuildCommand } from '../commands/build.ts'

const tempDirs: string[] = []

const makeTempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'cf-v2-build-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

const V1_SQL = `
CREATE TABLE users (
  id bigint PRIMARY KEY,
  email text NOT NULL UNIQUE
);

CREATE TABLE orders (
  id bigint PRIMARY KEY,
  user_id bigint NOT NULL REFERENCES users(id),
  total numeric(10, 2) NOT NULL DEFAULT 0
);
`

const V2_SQL = `
CREATE TABLE users (
  id bigint PRIMARY KEY,
  email text NOT NULL UNIQUE,
  display_name text
);

CREATE TABLE orders (
  id bigint PRIMARY KEY,
  user_id bigint NOT NULL REFERENCES users(id),
  total numeric(12, 2) NOT NULL DEFAULT 0
);

CREATE TABLE invoices (
  id bigint PRIMARY KEY,
  order_id bigint NOT NULL REFERENCES orders(id)
);
`

describe('crowfoot erd build', () => {
  it('builds static site + schema.json from a single postgres SQL file', async () => {
    const work = makeTempDir()
    const sqlPath = join(work, 'schema.sql')
    const outDir = join(work, 'out')
    writeFileSync(sqlPath, V1_SQL, 'utf8')

    const report = await runBuildCommand({
      input: sqlPath,
      outputDir: outDir,
    })

    expect(report.exitCode).toBe(0)
    expect(report.format).toBe('postgres')
    expect(report.counts.tables).toBe(2)
    expect(report.counts.relationships).toBe(1)
    expect(report.siteCopied).toBe(true)
    expect(existsSync(join(outDir, 'index.html'))).toBe(true)
    expect(existsSync(join(outDir, 'serve.json'))).toBe(true)
    expect(existsSync(join(outDir, 'schema.json'))).toBe(true)
    expect(existsSync(join(outDir, 'diff.json'))).toBe(false)

    const schemaJson = JSON.parse(
      readFileSync(join(outDir, 'schema.json'), 'utf8'),
    ) as {
      tables: Record<string, unknown>
      meta?: { files?: string[] }
    }
    expect(Object.keys(schemaJson.tables).sort()).toEqual(['orders', 'users'])
    expect(schemaJson.meta?.files).toEqual([
      'layout.json',
      'groups.json',
      'memos.json',
    ])
  })

  it('replays a postgres migration directory in numeric order', async () => {
    const work = makeTempDir()
    const migDir = join(work, 'migrations')
    const outDir = join(work, 'out')
    mkdirSync(migDir)

    writeFileSync(
      join(migDir, '1_init.sql'),
      'CREATE TABLE accounts (id bigint PRIMARY KEY, name text NOT NULL);',
      'utf8',
    )
    writeFileSync(
      join(migDir, '2_add_col.sql'),
      'ALTER TABLE accounts ADD COLUMN active boolean NOT NULL DEFAULT true;',
      'utf8',
    )
    writeFileSync(
      join(migDir, '10_tokens.sql'),
      'CREATE TABLE tokens (id bigint PRIMARY KEY, account_id bigint NOT NULL REFERENCES accounts(id));',
      'utf8',
    )

    const report = await runBuildCommand({
      input: migDir,
      outputDir: outDir,
    })

    expect(report.exitCode).toBe(0)
    expect(report.sources).toHaveLength(3)
    expect(report.counts.tables).toBe(2)
    expect(report.counts.columns).toBe(5)
    expect(report.counts.relationships).toBe(1)
  })

  it('parses tbls JSON with automatic format inference', async () => {
    const work = makeTempDir()
    const tblsPath = join(work, 'tbls.json')
    const outDir = join(work, 'out')
    writeFileSync(
      tblsPath,
      JSON.stringify({
        name: 'shop',
        driver: { name: 'postgres' },
        tables: [
          {
            name: 'public.customers',
            type: 'BASE TABLE',
            columns: [
              { name: 'id', type: 'bigint', nullable: false },
              { name: 'email', type: 'text', nullable: false },
            ],
            constraints: [
              { name: 'customers_pkey', type: 'PRIMARY KEY', columns: ['id'] },
            ],
          },
        ],
        relations: [],
      }),
      'utf8',
    )

    const report = await runBuildCommand({ input: tblsPath, outputDir: outDir })
    expect(report.exitCode).toBe(0)
    expect(report.format).toBe('tbls')
    expect(report.counts.tables).toBe(1)
    expect(report.counts.columns).toBe(2)
  })

  it('supports json input and maps --format liam with deprecation warning', async () => {
    const work = makeTempDir()
    const jsonPath = join(work, 'schema.json')
    const outDir = join(work, 'out')
    writeFileSync(
      jsonPath,
      JSON.stringify({
        tables: {
          items: {
            name: 'items',
            comment: null,
            columns: {
              id: {
                name: 'id',
                type: 'integer',
                default: null,
                check: null,
                notNull: true,
                comment: null,
              },
            },
            indexes: {},
            constraints: {
              items_pkey: {
                type: 'PRIMARY KEY',
                name: 'items_pkey',
                columnNames: ['id'],
              },
            },
          },
        },
        enums: {},
        extensions: {},
      }),
      'utf8',
    )

    const report = await runBuildCommand({
      input: jsonPath,
      format: 'liam',
      outputDir: outDir,
    })

    expect(report.exitCode).toBe(0)
    expect(report.format).toBe('json')
    expect(report.counts.tables).toBe(1)
    expect(report.warnings.some((w) => w.includes('--format liam'))).toBe(true)
  })

  it('generates diff.json with --baseline and copies sidecars from --layout-dir', async () => {
    const work = makeTempDir()
    const v1Path = join(work, 'v1.sql')
    const v2Path = join(work, 'v2.sql')
    const layoutDir = join(work, 'layout')
    const outDir = join(work, 'out')
    mkdirSync(layoutDir)

    writeFileSync(v1Path, V1_SQL, 'utf8')
    writeFileSync(v2Path, V2_SQL, 'utf8')
    writeFileSync(
      join(layoutDir, 'layout.json'),
      JSON.stringify({ users: { x: 10, y: 20 } }),
    )
    writeFileSync(
      join(layoutDir, 'groups.json'),
      JSON.stringify([
        { id: 'g1', name: 'Core', tableNames: ['users', 'orders'] },
      ]),
    )
    writeFileSync(
      join(layoutDir, 'memos.json'),
      JSON.stringify([
        { id: 'm1', x: 50, y: 60, width: 200, height: 100, text: 'Note' },
      ]),
    )

    const report = await runBuildCommand({
      input: v2Path,
      baseline: v1Path,
      layoutDir,
      outputDir: outDir,
    })

    expect(report.exitCode).toBe(0)
    expect(report.copiedSidecars).toEqual([
      'layout.json',
      'groups.json',
      'memos.json',
    ])
    expect(existsSync(join(outDir, 'diff.json'))).toBe(true)
    expect(report.diffSummary).toBeDefined()
    expect(report.diffSummary?.tablesAdded).toBe(1)
    expect(report.diffSummary?.tablesModified).toBe(2)
    expect(report.diffSummary?.tablesRemoved).toBe(0)
    expect(report.diffSummary?.relationsAdded).toBe(1)

    const human = formatBuildReportHuman(report)
    expect(human).toContain('Diff: +1 ~2 -0 tables')
    expect(human).toContain('diff.json')

    const schemaJson = JSON.parse(
      readFileSync(join(outDir, 'schema.json'), 'utf8'),
    ) as { meta?: { files?: string[] } }
    expect(schemaJson.meta?.files).toEqual([
      'diff.json',
      'layout.json',
      'groups.json',
      'memos.json',
    ])
  })

  it('distinguishes harmless not-in-erd statements from schema-changing statements under --strict', async () => {
    const work = makeTempDir()
    const baseSql = `
CREATE TABLE users  (id uuid PRIMARY KEY, name text NOT NULL);
CREATE TABLE posts  (id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id));
CREATE TABLE orders (id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id));
CREATE TABLE items  (id uuid PRIMARY KEY, order_id uuid NOT NULL REFERENCES orders(id));
`
    // Case A: views, functions, triggers are not drawn in an ERD -> --strict passes
    const caseAPath = join(work, 'case_a.sql')
    writeFileSync(
      caseAPath,
      `${baseSql}
CREATE VIEW user_names AS SELECT id, name FROM users;
CREATE FUNCTION f() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;
CREATE TRIGGER t BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION f();
`,
      'utf8',
    )

    const strictCaseA = await runBuildCommand({
      input: caseAPath,
      outputDir: join(work, 'out_a'),
      strict: true,
    })
    expect(strictCaseA.unparsed).toHaveLength(3)
    expect(strictCaseA.unparsed.every((u) => u.impact === 'not-in-erd')).toBe(
      true,
    )
    expect(strictCaseA.exitCode).toBe(0)

    // Case B: DO block with dynamic DDL may change tables -> --strict fails
    const migDir = join(work, 'migrations')
    mkdirSync(migDir)
    writeFileSync(join(migDir, 'V1__init.sql'), baseSql, 'utf8')
    writeFileSync(
      join(migDir, 'V2__do.sql'),
      `DO $$ BEGIN EXECUTE 'ALTER TABLE items ADD COLUMN user_id uuid REFERENCES users(id)'; END $$;`,
      'utf8',
    )

    const nonStrictCaseB = await runBuildCommand({
      input: migDir,
      outputDir: join(work, 'out_b_nonstrict'),
    })
    expect(nonStrictCaseB.unparsed).toHaveLength(1)
    expect(nonStrictCaseB.unparsed[0]?.kind).toBe('DoStmt')
    expect(nonStrictCaseB.unparsed[0]?.impact).toBe('may-change-schema')
    expect(nonStrictCaseB.exitCode).toBe(0)

    const strictCaseB = await runBuildCommand({
      input: migDir,
      outputDir: join(work, 'out_b_strict'),
      strict: true,
    })
    expect(strictCaseB.unparsed).toHaveLength(1)
    expect(strictCaseB.exitCode).toBe(1)
  })

  it('warns on unknown sidecar colour keys while accepting mapped v1 colours silently', async () => {
    const work = makeTempDir()
    const sqlPath = join(work, 'schema.sql')
    const layoutDir = join(work, 'erd')
    const outDir = join(work, 'out')
    mkdirSync(layoutDir)
    writeFileSync(sqlPath, V1_SQL, 'utf8')

    writeFileSync(
      join(layoutDir, 'layout.json'),
      JSON.stringify({
        users: { x: 0, y: 0, color: 'blue' },
        orders: { x: 400, y: 0, color: 'chartreuse' },
      }),
    )
    writeFileSync(
      join(layoutDir, 'groups.json'),
      JSON.stringify([
        { id: 'a', name: 'A', color: 'mint', tableNames: ['users'] },
        { id: 'b', name: 'B', color: 'magenta', tableNames: ['orders'] },
      ]),
    )
    writeFileSync(
      join(layoutDir, 'memos.json'),
      JSON.stringify([
        {
          id: 'm1',
          text: 'Hi',
          x: 0,
          y: 300,
          width: 200,
          height: 100,
          color: 'sand',
        },
      ]),
    )

    const report = await runBuildCommand({
      input: sqlPath,
      layoutDir,
      outputDir: outDir,
    })

    expect(report.exitCode).toBe(0)
    expect(
      report.warnings.some(
        (w) => w.includes('layout.json') && w.includes('chartreuse'),
      ),
    ).toBe(true)
    expect(
      report.warnings.some(
        (w) => w.includes('groups.json') && w.includes('magenta'),
      ),
    ).toBe(true)
    expect(report.warnings.some((w) => w.includes('blue'))).toBe(false)
    expect(report.warnings.some((w) => w.includes('mint'))).toBe(false)
    expect(report.warnings.some((w) => w.includes('sand'))).toBe(false)
  })

  it('writes empty default sidecars when absent, preserves existing sidecars on rebuild, and clears stale diff.json when rebuilt without --baseline', async () => {
    const work = makeTempDir()
    const v1Path = join(work, 'v1.sql')
    const v2Path = join(work, 'v2.sql')
    const outDir = join(work, 'dist')
    writeFileSync(v1Path, V1_SQL, 'utf8')
    writeFileSync(v2Path, V2_SQL, 'utf8')

    // 1. Initial build with --baseline and no --layout-dir
    const withBaseline = await runBuildCommand({
      input: v2Path,
      baseline: v1Path,
      outputDir: outDir,
    })
    expect(withBaseline.exitCode).toBe(0)
    expect(existsSync(join(outDir, 'diff.json'))).toBe(true)
    expect(
      JSON.parse(readFileSync(join(outDir, 'layout.json'), 'utf8')),
    ).toEqual({})
    expect(
      JSON.parse(readFileSync(join(outDir, 'groups.json'), 'utf8')),
    ).toEqual([])
    expect(
      JSON.parse(readFileSync(join(outDir, 'memos.json'), 'utf8')),
    ).toEqual([])

    // 2. Post-build sidecar copy into dist/
    const customLayout = { users: { x: 123, y: 456 } }
    const customGroups = [{ id: 'g1', name: 'Core', tableNames: ['users'] }]
    const customMemos = [
      { id: 'm1', text: 'Pinned', x: 10, y: 20, width: 200, height: 100 },
    ]
    writeFileSync(join(outDir, 'layout.json'), JSON.stringify(customLayout))
    writeFileSync(join(outDir, 'groups.json'), JSON.stringify(customGroups))
    writeFileSync(join(outDir, 'memos.json'), JSON.stringify(customMemos))

    // 3. Rebuild into the same dist/ WITHOUT --baseline and WITHOUT --layout-dir
    const rebuilt = await runBuildCommand({
      input: v2Path,
      outputDir: outDir,
    })
    expect(rebuilt.exitCode).toBe(0)
    // Stale diff.json must not remain or be listed in schema.json meta.files
    expect(existsSync(join(outDir, 'diff.json'))).toBe(false)
    const schemaJson = JSON.parse(
      readFileSync(join(outDir, 'schema.json'), 'utf8'),
    ) as { meta?: { files?: string[] } }
    expect(schemaJson.meta?.files).not.toContain('diff.json')
    // Existing sidecars in dist/ must NOT be overwritten or deleted
    expect(
      JSON.parse(readFileSync(join(outDir, 'layout.json'), 'utf8')),
    ).toEqual(customLayout)
    expect(
      JSON.parse(readFileSync(join(outDir, 'groups.json'), 'utf8')),
    ).toEqual(customGroups)
    expect(
      JSON.parse(readFileSync(join(outDir, 'memos.json'), 'utf8')),
    ).toEqual(customMemos)
  })

  it('never writes absolute or parent-escaping source paths into schema.json or diff.json', async () => {
    const work = makeTempDir()
    const sqlPath = join(work, 'schema.sql')
    const baseSqlPath = join(work, 'baseline.sql')
    const migDir = join(work, 'migrations')
    mkdirSync(migDir)

    writeFileSync(sqlPath, V2_SQL, 'utf8')
    writeFileSync(baseSqlPath, V1_SQL, 'utf8')
    writeFileSync(
      join(migDir, '001_init.sql'),
      'CREATE TABLE accounts (id bigint PRIMARY KEY);',
      'utf8',
    )
    writeFileSync(
      join(migDir, '002_events.sql'),
      'CREATE TABLE events (id bigint PRIMARY KEY, account_id bigint REFERENCES accounts(id));',
      'utf8',
    )

    // 1. Absolute single file + absolute baseline
    const singleOut = join(work, 'out-single')
    const singleReport = await runBuildCommand({
      input: sqlPath,
      baseline: baseSqlPath,
      outputDir: singleOut,
    })
    expect(singleReport.exitCode).toBe(0)

    const singleSchema = JSON.parse(
      readFileSync(join(singleOut, 'schema.json'), 'utf8'),
    ) as { meta?: { sources?: { path: string; sha256: string }[] } }
    expect(singleSchema.meta?.sources).toHaveLength(1)
    expect(singleSchema.meta?.sources?.[0]?.path).toBe('schema.sql')
    expect(singleSchema.meta?.sources?.[0]?.sha256).toMatch(/^[0-9a-f]{64}$/)

    const diffJson = JSON.parse(
      readFileSync(join(singleOut, 'diff.json'), 'utf8'),
    ) as {
      baselineSources?: { path: string; sha256: string }[]
      currentSources?: { path: string; sha256: string }[]
    }
    expect(diffJson.baselineSources?.[0]?.path).toBe('baseline.sql')
    expect(diffJson.currentSources?.[0]?.path).toBe('schema.sql')

    // 2. Absolute migration directory: files stay distinct without leaking dir path
    const migOut = join(work, 'out-mig')
    const migReport = await runBuildCommand({
      input: migDir,
      outputDir: migOut,
    })
    expect(migReport.exitCode).toBe(0)
    const migSchema = JSON.parse(
      readFileSync(join(migOut, 'schema.json'), 'utf8'),
    ) as { meta?: { sources?: { path: string; sha256: string }[] } }
    expect(migSchema.meta?.sources?.map((s) => s.path)).toEqual([
      '001_init.sql',
      '002_events.sql',
    ])
    for (const s of migSchema.meta?.sources ?? []) {
      expect(s.sha256).toMatch(/^[0-9a-f]{64}$/)
    }

    // 3. Rebuilding from a schema.json that already contains an absolute path does not carry it over
    const legacySchemaPath = join(work, 'legacy-schema.json')
    writeFileSync(
      legacySchemaPath,
      JSON.stringify({
        ...singleSchema,
        meta: {
          sources: [
            {
              path: '/home/someone/project/schema.sql',
              sha256: 'deadbeef'.repeat(8),
            },
          ],
          crowfootVersion: '2.2.0',
          builtAt: '2026-01-01T00:00:00Z',
        },
      }),
      'utf8',
    )
    const rebuiltOut = join(work, 'out-rebuilt')
    const rebuiltReport = await runBuildCommand({
      input: legacySchemaPath,
      outputDir: rebuiltOut,
    })
    expect(rebuiltReport.exitCode).toBe(0)
    const rebuiltText = readFileSync(join(rebuiltOut, 'schema.json'), 'utf8')
    expect(rebuiltText).not.toContain('/home/someone')
    expect(rebuiltText).not.toContain(work)
    const rebuiltSchema = JSON.parse(rebuiltText) as {
      meta?: { sources?: { path: string; sha256: string }[] }
    }
    expect(rebuiltSchema.meta?.sources?.[0]?.path).toBe('legacy-schema.json')

    // 4. Relative path inside cwd stays relative; relative path outside cwd does not leak parent segments
    const prevCwd = process.cwd()
    try {
      const insideDir = join(work, 'repo')
      const outsideDir = join(work, 'external')
      mkdirSync(join(insideDir, 'db'), { recursive: true })
      mkdirSync(outsideDir, { recursive: true })
      writeFileSync(join(insideDir, 'db', 'schema.sql'), V1_SQL, 'utf8')
      writeFileSync(join(outsideDir, 'ext.sql'), V1_SQL, 'utf8')
      process.chdir(insideDir)

      const relInsideOut = join(work, 'out-rel-inside')
      const relInside = await runBuildCommand({
        input: './db/schema.sql',
        outputDir: relInsideOut,
      })
      expect(relInside.exitCode).toBe(0)
      expect(relInside.sources[0]?.path).toBe('db/schema.sql')

      const relOutsideOut = join(work, 'out-rel-outside')
      const relOutside = await runBuildCommand({
        input: '../external/ext.sql',
        outputDir: relOutsideOut,
      })
      expect(relOutside.exitCode).toBe(0)
      expect(relOutside.sources[0]?.path).toBe('ext.sql')
    } finally {
      process.chdir(prevCwd)
    }
  })

  it('preserves PostgreSQL expressions, partial index WHERE, and catches expression diffs with --baseline (#12)', async () => {
    const work = makeTempDir()
    const baseSql = join(work, 'base.sql')
    const nextSql = join(work, 'next.sql')
    const outDir = join(work, 'out')

    writeFileSync(
      baseSql,
      `
CREATE TABLE public.items (
  id bigint NOT NULL,
  a integer, b integer, c integer,
  flag boolean DEFAULT CASE WHEN true THEN true ELSE false END,
  CONSTRAINT paren_or CHECK ((((a > 0) OR (b > 0)) AND (c > 0))),
  CONSTRAINT arith CHECK ((((a + b) * c) > 0)),
  CONSTRAINT any_ck CHECK ((a = ANY (ARRAY[1, 2]))),
  CONSTRAINT all_ck CHECK ((a <> ALL (ARRAY[1, 2]))),
  CONSTRAINT distinct_ck CHECK ((a = b)),
  CONSTRAINT case_ck CHECK (CASE WHEN (a IS NULL) THEN true ELSE (b > 0) END)
);
CREATE UNIQUE INDEX items_part ON public.items USING btree (a);
`,
      'utf8',
    )

    writeFileSync(
      nextSql,
      `
CREATE TABLE public.items (
  id bigint NOT NULL,
  a integer, b integer, c integer,
  flag boolean DEFAULT CASE WHEN true THEN true ELSE false END,
  CONSTRAINT paren_or CHECK ((((a > 0) OR (b > 0)) AND (c > 0))),
  CONSTRAINT arith CHECK ((((a + b) * c) > 0)),
  CONSTRAINT any_ck CHECK ((a = ANY (ARRAY[1, 2]))),
  CONSTRAINT all_ck CHECK ((a <> ALL (ARRAY[1, 2]))),
  CONSTRAINT distinct_ck CHECK ((a IS DISTINCT FROM b)),
  CONSTRAINT case_ck CHECK (CASE WHEN (a IS NULL) THEN true ELSE (b > 0) END)
);
CREATE UNIQUE INDEX items_part ON public.items USING btree (a) WHERE (b > 0);
`,
      'utf8',
    )

    const report = await runBuildCommand({
      input: nextSql,
      baseline: baseSql,
      outputDir: outDir,
      strict: true,
    })

    expect(report.exitCode).toBe(0)
    expect(report.unparsed).toEqual([])
    expect(report.diffSummary?.tablesModified).toBe(1)

    const schemaJson = JSON.parse(
      readFileSync(join(outDir, 'schema.json'), 'utf8'),
    ) as {
      tables: {
        items: {
          columns: { flag: { default: unknown } }
          constraints: Record<string, { detail?: string }>
          indexes: { items_part: { where?: string } }
        }
      }
    }
    expect(schemaJson.tables.items.columns.flag.default).toBe(
      'CASE WHEN true THEN true ELSE false END',
    )
    expect(schemaJson.tables.items.constraints['distinct_ck']?.detail).toBe(
      'a IS DISTINCT FROM b',
    )
    expect(schemaJson.tables.items.indexes.items_part.where).toBe('b > 0')

    const diffJson = JSON.parse(
      readFileSync(join(outDir, 'diff.json'), 'utf8'),
    ) as {
      tables: {
        items: {
          constraints: { name: string; before: string; after: string }[]
          indexes: { name: string; before: string; after: string }[]
        }
      }
    }
    expect(diffJson.tables.items.constraints[0]).toMatchObject({
      name: 'distinct_ck',
      before: 'CHECK (a = b)',
      after: 'CHECK (a IS DISTINCT FROM b)',
    })
    expect(diffJson.tables.items.indexes[0]).toMatchObject({
      name: 'items_part',
      before: 'UNIQUE INDEX (a) USING btree',
      after: 'UNIQUE INDEX (a) USING btree WHERE (b > 0)',
    })
  })
})
