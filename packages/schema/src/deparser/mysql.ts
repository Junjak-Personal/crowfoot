import type { Column, EnumType, ForeignKeyAction, Schema } from '../ir/types.ts'
import type { DeparseResult, SchemaDeparser } from './types.ts'

const backtick = (ident: string): string => `\`${ident.replaceAll('`', '``')}\``

const escapeMySqlString = (val: string): string =>
  `'${val.replaceAll('\\', '\\\\').replaceAll("'", "''")}'`

const mapTypeToMySql = (
  rawType: string,
  enums: Readonly<Record<string, EnumType>>,
): { readonly typeSql: string; readonly autoIncrement: boolean } => {
  const trimmed = rawType.trim()
  const lower = trimmed.toLowerCase()

  if (lower.endsWith('[]')) {
    return { typeSql: 'JSON', autoIncrement: false }
  }

  const matchedEnum = enums[trimmed] ?? enums[lower]
  if (matchedEnum) {
    const vals = matchedEnum.values.map(escapeMySqlString).join(', ')
    return { typeSql: `ENUM(${vals})`, autoIncrement: false }
  }

  if (lower === 'serial' || lower === 'serial4') {
    return { typeSql: 'INT', autoIncrement: true }
  }
  if (lower === 'bigserial' || lower === 'serial8') {
    return { typeSql: 'BIGINT', autoIncrement: true }
  }
  if (lower === 'smallserial' || lower === 'serial2') {
    return { typeSql: 'SMALLINT', autoIncrement: true }
  }
  if (lower === 'uuid') return { typeSql: 'CHAR(36)', autoIncrement: false }
  if (lower === 'boolean' || lower === 'bool') {
    return { typeSql: 'TINYINT(1)', autoIncrement: false }
  }
  if (lower === 'integer' || lower === 'int4' || lower === 'int') {
    return { typeSql: 'INT', autoIncrement: false }
  }
  if (lower === 'bigint' || lower === 'int8') {
    return { typeSql: 'BIGINT', autoIncrement: false }
  }
  if (lower === 'smallint' || lower === 'int2') {
    return { typeSql: 'SMALLINT', autoIncrement: false }
  }
  if (lower === 'real' || lower === 'float4') {
    return { typeSql: 'FLOAT', autoIncrement: false }
  }
  if (lower === 'double precision' || lower === 'float8') {
    return { typeSql: 'DOUBLE', autoIncrement: false }
  }
  if (lower === 'jsonb' || lower === 'json') {
    return { typeSql: 'JSON', autoIncrement: false }
  }
  if (lower === 'bytea') return { typeSql: 'LONGBLOB', autoIncrement: false }
  if (lower === 'text') return { typeSql: 'TEXT', autoIncrement: false }
  if (lower === 'date') return { typeSql: 'DATE', autoIncrement: false }
  if (lower.startsWith('timestamptz') || lower.startsWith('timestamp')) {
    return { typeSql: 'DATETIME(6)', autoIncrement: false }
  }
  if (lower.startsWith('time'))
    return { typeSql: 'TIME(6)', autoIncrement: false }
  if (lower.startsWith('numeric') || lower.startsWith('decimal')) {
    const mod = trimmed.slice(trimmed.indexOf('('))
    return {
      typeSql: trimmed.includes('(') ? `DECIMAL${mod}` : 'DECIMAL(18, 4)',
      autoIncrement: false,
    }
  }
  if (lower.startsWith('varchar') || lower.startsWith('character varying')) {
    const paren = trimmed.indexOf('(')
    return {
      typeSql: paren !== -1 ? `VARCHAR${trimmed.slice(paren)}` : 'VARCHAR(255)',
      autoIncrement: false,
    }
  }
  if (lower.startsWith('char')) {
    const paren = trimmed.indexOf('(')
    return {
      typeSql: paren !== -1 ? `CHAR${trimmed.slice(paren)}` : 'CHAR(1)',
      autoIncrement: false,
    }
  }

  return { typeSql: trimmed.toUpperCase(), autoIncrement: false }
}

const formatMySqlDefault = (
  val: Column['default'],
  typeSql: string,
): string | null => {
  if (val === null) return null
  if (typeSql === 'TEXT' || typeSql === 'JSON' || typeSql === 'LONGBLOB') {
    return null
  }
  if (typeof val === 'number') return String(val)
  if (typeof val === 'boolean') return val ? '1' : '0'
  const upper = val.trim().toUpperCase()
  if (upper === 'NOW()' || upper === 'CURRENT_TIMESTAMP') {
    return 'CURRENT_TIMESTAMP(6)'
  }
  if (upper.includes('(') || upper.includes('::')) {
    return null
  }
  return escapeMySqlString(val)
}

const formatFkAction = (action: ForeignKeyAction): string =>
  action.replaceAll('_', ' ')

export const deparseMySQL: SchemaDeparser = (schema: Schema): DeparseResult => {
  const blocks: string[] = []
  const fkStatements: string[] = []

  for (const tableName of Object.keys(schema.tables).sort()) {
    const table = schema.tables[tableName]
    if (!table) continue

    const lines: string[] = []
    for (const col of Object.values(table.columns)) {
      const { typeSql, autoIncrement } = mapTypeToMySql(col.type, schema.enums)
      const parts = [backtick(col.name), typeSql]
      if (col.notNull) parts.push('NOT NULL')
      if (autoIncrement) parts.push('AUTO_INCREMENT')
      const def = formatMySqlDefault(col.default, typeSql)
      if (def !== null) parts.push(`DEFAULT ${def}`)
      if (col.comment !== null)
        parts.push(`COMMENT ${escapeMySqlString(col.comment)}`)
      lines.push(`  ${parts.join(' ')}`)
    }

    for (const cName of Object.keys(table.constraints).sort()) {
      const c = table.constraints[cName]
      if (!c) continue
      if (c.type === 'PRIMARY KEY') {
        lines.push(`  PRIMARY KEY (${c.columnNames.map(backtick).join(', ')})`)
      } else if (c.type === 'UNIQUE') {
        lines.push(
          `  UNIQUE KEY ${backtick(c.name)} (${c.columnNames.map(backtick).join(', ')})`,
        )
      } else if (c.type === 'CHECK') {
        lines.push(`  CONSTRAINT ${backtick(c.name)} CHECK (${c.detail})`)
      } else if (c.type === 'FOREIGN KEY') {
        fkStatements.push(
          `ALTER TABLE ${backtick(table.name)} ADD CONSTRAINT ${backtick(c.name)} FOREIGN KEY (${c.columnNames.map(backtick).join(', ')}) REFERENCES ${backtick(c.targetTableName)} (${c.targetColumnNames.map(backtick).join(', ')}) ON UPDATE ${formatFkAction(c.updateConstraint)} ON DELETE ${formatFkAction(c.deleteConstraint)};`,
        )
      }
    }

    for (const idxName of Object.keys(table.indexes).sort()) {
      const idx = table.indexes[idxName]
      if (!idx || idx.columns.some((c) => c.includes('('))) continue
      const kw = idx.unique ? 'UNIQUE KEY' : 'KEY'
      lines.push(
        `  ${kw} ${backtick(idx.name)} (${idx.columns.map(backtick).join(', ')})`,
      )
    }

    const tableComment =
      table.comment !== null
        ? ` COMMENT=${escapeMySqlString(table.comment)}`
        : ''
    blocks.push(
      `CREATE TABLE ${backtick(table.name)} (\n${lines.join(',\n')}\n) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4${tableComment};`,
    )
  }

  if (fkStatements.length > 0) {
    blocks.push(fkStatements.join('\n'))
  }

  return {
    ok: true,
    output: blocks.length > 0 ? `${blocks.join('\n\n')}\n` : '',
  }
}
