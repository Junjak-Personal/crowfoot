import type { PgNode, PgStringNode, PgTypeName } from './astTypes.ts'

const PG_CATALOG_ALIASES: Readonly<Record<string, string>> = {
  int2: 'smallint',
  int4: 'integer',
  int8: 'bigint',
  bool: 'boolean',
  float4: 'real',
  float8: 'double precision',
  bpchar: 'char',
  varchar: 'varchar',
  timestamptz: 'timestamptz',
  timestamp: 'timestamp',
  timetz: 'timetz',
  time: 'time',
  numeric: 'numeric',
  varbit: 'varbit',
  bit: 'bit',
}

/**
 * PostgreSQL reserved and type_func_name keywords that require double-quoting
 * when used as column, function, schema, or type identifiers in expressions.
 */
const PG_QUOTED_KEYWORDS = new Set([
  'all',
  'analyse',
  'analyze',
  'and',
  'any',
  'array',
  'as',
  'asc',
  'asymmetric',
  'authorization',
  'binary',
  'both',
  'case',
  'cast',
  'check',
  'collate',
  'collation',
  'column',
  'concurrently',
  'constraint',
  'create',
  'cross',
  'current_catalog',
  'current_date',
  'current_role',
  'current_schema',
  'current_time',
  'current_timestamp',
  'current_user',
  'default',
  'deferrable',
  'desc',
  'distinct',
  'do',
  'else',
  'end',
  'except',
  'false',
  'fetch',
  'for',
  'foreign',
  'freeze',
  'from',
  'full',
  'grant',
  'group',
  'having',
  'ilike',
  'in',
  'initially',
  'inner',
  'intersect',
  'into',
  'is',
  'isnull',
  'join',
  'lateral',
  'leading',
  'left',
  'like',
  'limit',
  'localtime',
  'localtimestamp',
  'natural',
  'not',
  'notnull',
  'null',
  'offset',
  'on',
  'only',
  'or',
  'order',
  'outer',
  'overlaps',
  'placing',
  'primary',
  'references',
  'returning',
  'right',
  'select',
  'session_user',
  'similar',
  'some',
  'symmetric',
  'system_user',
  'table',
  'tablesample',
  'then',
  'to',
  'trailing',
  'true',
  'union',
  'unique',
  'user',
  'using',
  'variadic',
  'verbose',
  'when',
  'where',
  'window',
  'with',
])

const UNQUOTED_IDENT_RE = /^[a-z_][a-z0-9_$]*$/

export const quotePgIdentIfNeeded = (ident: string): string => {
  if (UNQUOTED_IDENT_RE.test(ident) && !PG_QUOTED_KEYWORDS.has(ident)) {
    return ident
  }
  return `"${ident.replaceAll('"', '""')}"`
}

export const extractStringList = (
  nodes: readonly PgStringNode[] | undefined,
): string[] => {
  if (!nodes) return []
  const result: string[] = []
  for (const n of nodes) {
    const val = n.String?.sval
    if (val !== undefined) result.push(val)
  }
  return result
}

export const normalizeObjectName = (parts: readonly string[]): string => {
  if (parts.length === 0) return ''
  if (parts.length === 1) return parts[0] ?? ''
  const schema = parts[0]
  const name = parts[parts.length - 1] ?? ''
  if (schema === 'public' || schema === 'pg_catalog') {
    return name
  }
  return `${schema}.${name}`
}

const INTERVAL_FULL_RANGE = 0x7fff

const INTERVAL_RANGE_MASKS: Readonly<Record<number, string>> = {
  2: 'month',
  4: 'year',
  6: 'year to month',
  8: 'day',
  1024: 'hour',
  1032: 'day to hour',
  2048: 'minute',
  3072: 'hour to minute',
  3080: 'day to minute',
  4096: 'second',
  6144: 'minute to second',
  7168: 'hour to second',
  7176: 'day to second',
}

const formatTypmod = (node: PgNode): string => {
  const ac = node.A_Const
  if (ac) {
    if (ac.ival !== undefined) return String(ac.ival.ival ?? 0)
    if (ac.fval !== undefined) return ac.fval.fval ?? '0'
    if (ac.sval !== undefined) return ac.sval.sval ?? ''
  }
  return ''
}

const formatArrayBounds = (arrayBounds: PgTypeName['arrayBounds']): string => {
  if (!arrayBounds || arrayBounds.length === 0) return ''
  return arrayBounds
    .map((b) => {
      const bound = b.Integer?.ival
      return bound !== undefined && bound > 0 ? `[${bound}]` : '[]'
    })
    .join('')
}

const formatIntervalType = (
  typmods: readonly PgNode[] | undefined,
): string | null => {
  if (!typmods || typmods.length === 0) return 'interval'
  const mask = typmods[0]?.A_Const?.ival?.ival
  if (mask === undefined) return null
  const precision =
    typmods.length >= 2 ? typmods[1]?.A_Const?.ival?.ival : undefined

  if (mask === INTERVAL_FULL_RANGE) {
    return precision !== undefined ? `interval(${precision})` : 'interval'
  }
  const range = INTERVAL_RANGE_MASKS[mask]
  if (!range) return null
  return precision !== undefined
    ? `interval ${range}(${precision})`
    : `interval ${range}`
}

export const formatPgTypeName = (typeName: PgTypeName | undefined): string => {
  if (!typeName) return 'unknown'
  const rawNames = extractStringList(typeName.names)
  let base: string

  if (rawNames[0] === 'pg_catalog' && rawNames[1]) {
    if (rawNames[1] === 'interval') {
      const formatted = formatIntervalType(typeName.typmods)
      if (formatted) {
        return `${typeName.setof ? 'SETOF ' : ''}${formatted}${formatArrayBounds(typeName.arrayBounds)}`
      }
    }
    base = PG_CATALOG_ALIASES[rawNames[1]] ?? rawNames[1]
  } else if (rawNames.length === 1 && rawNames[0]) {
    base = PG_CATALOG_ALIASES[rawNames[0]] ?? rawNames[0]
  } else {
    base = normalizeObjectName(rawNames)
  }

  let mods = ''
  if (typeName.typmods && typeName.typmods.length > 0) {
    const formattedMods = typeName.typmods.map(formatTypmod).filter(Boolean)
    if (formattedMods.length > 0) {
      mods = `(${formattedMods.join(', ')})`
    }
  }

  const arrays = formatArrayBounds(typeName.arrayBounds)
  return `${typeName.setof ? 'SETOF ' : ''}${base}${mods}${arrays}`
}

/**
 * Formats a `TypeName` inside a SQL expression (`TypeCast`) so that re-parsing
 * the emitted SQL produces the exact same `TypeName` AST (preserving `pg_catalog`
 * SQL-standard spellings, quoted identifiers, interval fields, and array bounds).
 */
export const formatPgExprTypeName = (
  typeName: PgTypeName | undefined,
): string | null => {
  if (!typeName) return null
  const rawNames = extractStringList(typeName.names)
  if (rawNames.length === 0) return null

  const arrays = formatArrayBounds(typeName.arrayBounds)
  const prefix = typeName.setof ? 'SETOF ' : ''

  let mods = ''
  if (typeName.typmods && typeName.typmods.length > 0) {
    const formattedMods = typeName.typmods.map(formatTypmod)
    if (formattedMods.some((m) => m === '')) return null
    mods = `(${formattedMods.join(', ')})`
  }

  if (rawNames.length === 2 && rawNames[0] === 'pg_catalog') {
    const pgName = rawNames[1]
    switch (pgName) {
      case 'int2':
        return `${prefix}smallint${mods}${arrays}`
      case 'int4':
        return `${prefix}integer${mods}${arrays}`
      case 'int8':
        return `${prefix}bigint${mods}${arrays}`
      case 'bool':
        return `${prefix}boolean${mods}${arrays}`
      case 'float4':
        return `${prefix}real${mods}${arrays}`
      case 'float8':
        return `${prefix}double precision${mods}${arrays}`
      case 'bpchar':
        return `${prefix}char${mods}${arrays}`
      case 'varchar':
        return `${prefix}varchar${mods}${arrays}`
      case 'numeric':
        return `${prefix}numeric${mods}${arrays}`
      case 'bit':
        return `${prefix}bit${mods}${arrays}`
      case 'varbit':
        return `${prefix}bit varying${mods}${arrays}`
      case 'timestamp':
        return `${prefix}timestamp${mods}${arrays}`
      case 'timestamptz':
        return `${prefix}timestamp${mods} with time zone${arrays}`
      case 'time':
        return `${prefix}time${mods}${arrays}`
      case 'timetz':
        return `${prefix}time${mods} with time zone${arrays}`
      case 'interval': {
        const formatted = formatIntervalType(typeName.typmods)
        if (!formatted) return null
        return `${prefix}${formatted}${arrays}`
      }
      default:
        return `${prefix}${rawNames.map(quotePgIdentIfNeeded).join('.')}${mods}${arrays}`
    }
  }

  const base = rawNames.map(quotePgIdentIfNeeded).join('.')
  return `${prefix}${base}${mods}${arrays}`
}
