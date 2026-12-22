import { mkdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  collectUnknownTintColors,
  diffSchemas,
  extractRelationships,
  type Schema,
  type SchemaDiffDocument,
  type UnparsedStatement,
} from '@crowfoot/schema'
import { CLI_VERSION, loadSchemaInput } from '../io/inputLoader.ts'
import {
  copySidecars,
  ensureDefaultSidecars,
  readOptionalJsonFile,
  SIDECAR_FILES,
  writeJsonFile,
} from '../io/sidecars.ts'
import { copyStaticSite } from '../io/staticSite.ts'

export type BuildCommandOptions = {
  readonly input: string
  readonly format?: string
  readonly baseline?: string
  readonly baselineFormat?: string
  readonly outputDir?: string
  readonly layoutDir?: string
  readonly json?: boolean
  readonly strict?: boolean
}

export type BuildReport = {
  readonly outputDir: string
  readonly format: string
  readonly sources: readonly {
    readonly path: string
    readonly sha256: string
  }[]
  readonly counts: {
    readonly tables: number
    readonly columns: number
    readonly relationships: number
    readonly indexes: number
    readonly constraints: number
    readonly enums: number
    readonly extensions: number
  }
  readonly copiedSidecars: readonly string[]
  readonly siteCopied: boolean
  readonly diffSummary?: SchemaDiffDocument['summary']
  readonly warnings: readonly string[]
  readonly errors: readonly {
    readonly code: string
    readonly message: string
  }[]
  readonly unparsed: readonly UnparsedStatement[]
  readonly exitCode: number
}

export const runBuildCommand = async (
  options: BuildCommandOptions,
): Promise<BuildReport> => {
  const outputDir = resolve(options.outputDir ?? 'dist')
  const loaded = await loadSchemaInput(options.input, options.format)

  const warnings = [...loaded.warnings]
  let diffDoc: SchemaDiffDocument | undefined

  if (options.baseline) {
    const baseLoaded = await loadSchemaInput(
      options.baseline,
      options.baselineFormat ?? options.format,
    )
    warnings.push(...baseLoaded.warnings)
    diffDoc = diffSchemas(baseLoaded.schema, loaded.schema)
  }

  mkdirSync(outputDir, { recursive: true })
  const siteCopied = copyStaticSite(outputDir)

  if (diffDoc) {
    writeJsonFile(join(outputDir, 'diff.json'), diffDoc)
  } else {
    rmSync(join(outputDir, 'diff.json'), { force: true })
  }

  const resolvedLayoutDir = options.layoutDir
    ? resolve(options.layoutDir)
    : null
  const copiedSidecars = resolvedLayoutDir
    ? copySidecars(resolvedLayoutDir, outputDir)
    : []

  ensureDefaultSidecars(outputDir)

  const optionalFiles: string[] = diffDoc
    ? ['diff.json', ...SIDECAR_FILES]
    : [...SIDECAR_FILES]

  const schemaWithFiles: Schema = {
    ...loaded.schema,
    meta: {
      sources: loaded.schema.meta?.sources ?? loaded.sources,
      crowfootVersion: loaded.schema.meta?.crowfootVersion ?? CLI_VERSION,
      builtAt: loaded.schema.meta?.builtAt ?? new Date().toISOString(),
      files: optionalFiles,
    },
  }
  writeJsonFile(join(outputDir, 'schema.json'), schemaWithFiles)

  if (resolvedLayoutDir) {
    const sidecarKinds = [
      ['layout.json', 'layout'],
      ['groups.json', 'groups'],
      ['memos.json', 'memos'],
    ] as const
    for (const [fileName, kind] of sidecarKinds) {
      if (!copiedSidecars.includes(fileName)) continue
      const raw = readOptionalJsonFile(join(resolvedLayoutDir, fileName))
      const unknownColors = collectUnknownTintColors(raw, kind)
      if (unknownColors.length > 0) {
        warnings.push(
          `Unknown colour key(s) in ${fileName}: ${unknownColors.join(', ')} (ignored)`,
        )
      }
    }
  }

  const tables = Object.values(loaded.schema.tables)
  const columns = tables.reduce((n, t) => n + Object.keys(t.columns).length, 0)
  const indexes = tables.reduce((n, t) => n + Object.keys(t.indexes).length, 0)
  const constraints = tables.reduce(
    (n, t) => n + Object.keys(t.constraints).length,
    0,
  )
  const relationships = extractRelationships(loaded.schema).length

  const hasFatalErrors = loaded.errors.length > 0
  const schemaChangingUnparsed = loaded.unparsed.filter(
    (u) => u.impact === 'may-change-schema',
  )
  const failedStrict = Boolean(
    options.strict && schemaChangingUnparsed.length > 0,
  )
  const exitCode = hasFatalErrors || failedStrict ? 1 : 0

  return {
    outputDir,
    format: loaded.format,
    sources: loaded.sources,
    counts: {
      tables: tables.length,
      columns,
      relationships,
      indexes,
      constraints,
      enums: Object.keys(loaded.schema.enums).length,
      extensions: Object.keys(loaded.schema.extensions).length,
    },
    copiedSidecars,
    siteCopied,
    ...(diffDoc ? { diffSummary: diffDoc.summary } : {}),
    warnings,
    errors: loaded.errors.map((e) => ({ code: e.code, message: e.message })),
    unparsed: loaded.unparsed,
    exitCode,
  }
}

export const formatBuildReportHuman = (report: BuildReport): string => {
  const lines: string[] = []
  for (const w of report.warnings) lines.push(`⚠ ${w}`)
  lines.push(`Built crowfoot v2 ERD in ${report.outputDir} (${report.format})`)
  lines.push(
    `  Tables: ${report.counts.tables} · Columns: ${report.counts.columns} · FKs: ${report.counts.relationships} · Indexes: ${report.counts.indexes}`,
  )
  if (report.diffSummary) {
    const d = report.diffSummary
    const colChanges = d.columnsAdded + d.columnsRemoved + d.columnsModified
    lines.push(
      `  Diff: +${d.tablesAdded} ~${d.tablesModified} -${d.tablesRemoved} tables · ${colChanges} column changes · +${d.relationsAdded}/-${d.relationsRemoved} FKs (wrote diff.json)`,
    )
  }
  if (report.copiedSidecars.length > 0) {
    lines.push(`  Sidecars copied: ${report.copiedSidecars.join(', ')}`)
  }
  if (report.unparsed.length > 0) {
    const mayChangeCount = report.unparsed.filter(
      (u) => u.impact === 'may-change-schema',
    ).length
    const notInErdCount = report.unparsed.length - mayChangeCount
    lines.push(
      `  Unparsed statements: ${report.unparsed.length} (${mayChangeCount} may change schema, ${notInErdCount} not drawn in ERD)`,
    )
  }
  if (report.errors.length > 0) {
    lines.push(`  Errors: ${report.errors.length}`)
  }
  return lines.join('\n')
}
