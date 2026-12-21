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

const formatTypmod = (node: PgNode): string => {
  const ac = node.A_Const
  if (ac) {
    if (ac.ival !== undefined) return String(ac.ival.ival ?? 0)
    if (ac.fval !== undefined) return ac.fval.fval ?? '0'
    if (ac.sval !== undefined) return ac.sval.sval ?? ''
  }
  return ''
}

export const formatPgTypeName = (typeName: PgTypeName | undefined): string => {
  if (!typeName) return 'unknown'
  const rawNames = extractStringList(typeName.names)
  let base: string

  if (rawNames[0] === 'pg_catalog' && rawNames[1]) {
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

  const arrays =
    typeName.arrayBounds && typeName.arrayBounds.length > 0
      ? '[]'.repeat(typeName.arrayBounds.length)
      : ''

  return `${base}${mods}${arrays}`
}
