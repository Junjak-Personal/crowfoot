import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, extname, join, relative, resolve } from 'node:path'
import {
  type InputFormat,
  type ParseError,
  parsePostgresMigrations,
  parseSchema,
  type Schema,
  type SchemaSource,
  type UnparsedStatement,
} from '@crowfoot/schema'

export const CLI_VERSION = '2.5.0'

export const formatSourcePath = (
  absFilePath: string,
  fallbackName: string,
  cwd: string = process.cwd(),
): string => {
  const rel = relative(cwd, absFilePath).replaceAll('\\', '/')
  const segments = rel.split('/').filter(Boolean)
  const isAbs =
    rel.startsWith('/') || /^[a-zA-Z]:\//.test(rel) || rel.startsWith('//')
  if (!rel || isAbs || segments.includes('..')) {
    return fallbackName
  }
  return segments.filter((s) => s !== '.').join('/') || fallbackName
}

export type LoadedSchemaResult = {
  readonly schema: Schema
  readonly format: InputFormat
  readonly sources: readonly SchemaSource[]
  readonly errors: readonly ParseError[]
  readonly unparsed: readonly UnparsedStatement[]
  readonly warnings: readonly string[]
}

const sha256 = (content: string): string =>
  createHash('sha256').update(content, 'utf8').digest('hex')

export const normalizeFormatFlag = (
  raw: string | undefined,
): { readonly format?: InputFormat; readonly warning?: string } => {
  if (!raw) return {}
  const lower = raw.trim().toLowerCase()
  if (lower === 'postgres' || lower === 'postgresql' || lower === 'sql') {
    return { format: 'postgres' }
  }
  if (lower === 'tbls') return { format: 'tbls' }
  if (lower === 'json') return { format: 'json' }
  if (lower === 'liam') {
    return {
      format: 'json',
      warning:
        'Deprecation: `--format liam` is deprecated in crowfoot v2.0; treating input as `--format json`.',
    }
  }
  throw new Error(
    `Unsupported format "${raw}". Supported formats in v2.0: postgres, tbls, json.`,
  )
}

export const inferFormatFromFile = (
  filePath: string,
  content: string,
): InputFormat => {
  const ext = extname(filePath).toLowerCase()
  if (ext === '.sql') return 'postgres'

  if (ext === '.json') {
    try {
      const parsed: unknown = JSON.parse(content)
      if (typeof parsed === 'object' && parsed !== null) {
        if (
          'tables' in parsed &&
          Array.isArray((parsed as { tables: unknown }).tables)
        ) {
          return 'tbls'
        }
        if (
          'tables' in parsed &&
          typeof (parsed as { tables: unknown }).tables === 'object'
        ) {
          return 'json'
        }
      }
    } catch {
      // fall through to json so parser produces clear JSON syntax error
    }
    return 'json'
  }

  const trimmed = content.trimStart()
  if (trimmed.startsWith('{')) {
    return inferFormatFromFile('input.json', content)
  }
  return 'postgres'
}

export const loadSchemaInput = async (
  inputPath: string,
  formatFlag?: string,
): Promise<LoadedSchemaResult> => {
  const absPath = resolve(inputPath)
  const stat = statSync(absPath)
  const warnings: string[] = []

  const normalized = normalizeFormatFlag(formatFlag)
  if (normalized.warning) warnings.push(normalized.warning)

  if (stat.isDirectory()) {
    const format: InputFormat = normalized.format ?? 'postgres'
    if (format !== 'postgres') {
      throw new Error(
        `Directory input "${inputPath}" is only supported for postgres migrations (got format "${format}").`,
      )
    }

    const sqlFiles = readdirSync(absPath)
      .filter((name) => name.toLowerCase().endsWith('.sql'))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))

    if (sqlFiles.length === 0) {
      throw new Error(
        `No .sql migration files found in directory "${inputPath}".`,
      )
    }

    const migrationInputs: { path: string; sql: string }[] = []
    const sources: SchemaSource[] = []

    for (const fileName of sqlFiles) {
      const fullPath = join(absPath, fileName)
      const sql = readFileSync(fullPath, 'utf8')
      const displayPath = formatSourcePath(fullPath, fileName)
      migrationInputs.push({ path: displayPath, sql })
      sources.push({ path: displayPath, sha256: sha256(sql) })
    }

    const res = await parsePostgresMigrations(migrationInputs)
    return {
      schema: {
        ...res.schema,
        meta: {
          sources,
          crowfootVersion: CLI_VERSION,
          builtAt: new Date().toISOString(),
        },
      },
      format: 'postgres',
      sources,
      errors: res.errors,
      unparsed: res.unparsed,
      warnings,
    }
  }

  const content = readFileSync(absPath, 'utf8')
  const format = normalized.format ?? inferFormatFromFile(absPath, content)
  const displayPath = formatSourcePath(absPath, basename(absPath))
  const sources: SchemaSource[] = [
    { path: displayPath, sha256: sha256(content) },
  ]
  const res = await parseSchema(content, format, { sourcePath: displayPath })

  return {
    schema: {
      ...res.schema,
      meta: {
        sources,
        crowfootVersion: CLI_VERSION,
        builtAt: new Date().toISOString(),
      },
    },
    format,
    sources,
    errors: res.errors,
    unparsed: res.unparsed,
    warnings,
  }
}
