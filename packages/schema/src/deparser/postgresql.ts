import type { Column, ForeignKeyAction, Schema } from '../ir/types.ts'
import type { DeparseResult, SchemaDeparser } from './types.ts'

const quoteIdent = (ident: string): string => `"${ident.replaceAll('"', '""')}"`

const quoteQualified = (name: string): string =>
  name.split('.').map(quoteIdent).join('.')

const quoteString = (value: string): string =>
  `'${value.replaceAll("'", "''")}'`

const isRawSqlExpression = (val: string): boolean => {
  const trimmed = val.trim()
  if (trimmed === '') return false
  if (trimmed.startsWith("'") && trimmed.includes('::')) return true
  if (trimmed.startsWith('(') && trimmed.endsWith(')')) return true
  if (/^CASE\b[\s\S]*\bEND$/i.test(trimmed)) return true
  if (/^[BX]'[0-9a-fA-F]*'$/i.test(trimmed)) return true
  if (/^[a-zA-Z_"][a-zA-Z0-9_."]*\s*\([\s\S]*\)$/.test(trimmed)) return true
  if (/^ARRAY\[[\s\S]*\]$/i.test(trimmed)) return true
  if (
    /^(CURRENT_TIMESTAMP|CURRENT_DATE|CURRENT_TIME|LOCALTIME|LOCALTIMESTAMP|CURRENT_USER|CURRENT_ROLE|CURRENT_CATALOG|CURRENT_SCHEMA|SESSION_USER|USER|NULL)(\(\d+\))?$/i.test(
      trimmed,
    )
  ) {
    return true
  }
  return false
}

const formatDefault = (val: Column['default']): string | null => {
  if (val === null) return null
  if (typeof val === 'number') return String(val)
  if (typeof val === 'boolean') return val ? 'true' : 'false'
  return isRawSqlExpression(val) ? val : quoteString(val)
}

const formatFkAction = (action: ForeignKeyAction): string =>
  action.replaceAll('_', ' ')

const formatIndexColumn = (
  col: string,
  tableColumns: Readonly<Record<string, Column>>,
): string => (col in tableColumns ? quoteIdent(col) : `(${col})`)

export const deparsePostgreSQL: SchemaDeparser = (
  schema: Schema,
): DeparseResult => {
  const sections: string[] = []

  const extNames = Object.keys(schema.extensions).sort()
  if (extNames.length > 0) {
    sections.push(
      extNames
        .map((name) => `CREATE EXTENSION IF NOT EXISTS ${quoteIdent(name)};`)
        .join('\n'),
    )
  }

  const enumNames = Object.keys(schema.enums).sort()
  for (const name of enumNames) {
    const e = schema.enums[name]
    if (!e) continue
    const vals = e.values.map(quoteString).join(', ')
    const lines = [`CREATE TYPE ${quoteQualified(e.name)} AS ENUM (${vals});`]
    if (e.comment !== null) {
      lines.push(
        `COMMENT ON TYPE ${quoteQualified(e.name)} IS ${quoteString(e.comment)};`,
      )
    }
    sections.push(lines.join('\n'))
  }

  const fkStatements: string[] = []
  const indexStatements: string[] = []
  const commentStatements: string[] = []

  for (const tableName of Object.keys(schema.tables).sort()) {
    const table = schema.tables[tableName]
    if (!table) continue

    const bodyLines: string[] = []
    for (const col of Object.values(table.columns)) {
      const parts = [quoteIdent(col.name), col.type]
      if (col.notNull) parts.push('NOT NULL')
      const def = formatDefault(col.default)
      if (def !== null) parts.push(`DEFAULT ${def}`)
      if (col.generated !== undefined) {
        parts.push(`GENERATED ALWAYS AS (${col.generated}) STORED`)
      }
      if (col.check !== null) parts.push(`CHECK (${col.check})`)
      bodyLines.push(`  ${parts.join(' ')}`)

      if (col.comment !== null) {
        commentStatements.push(
          `COMMENT ON COLUMN ${quoteQualified(table.name)}.${quoteIdent(col.name)} IS ${quoteString(col.comment)};`,
        )
      }
    }

    for (const cName of Object.keys(table.constraints).sort()) {
      const c = table.constraints[cName]
      if (!c) continue
      if (c.type === 'PRIMARY KEY') {
        bodyLines.push(
          `  CONSTRAINT ${quoteIdent(c.name)} PRIMARY KEY (${c.columnNames.map(quoteIdent).join(', ')})`,
        )
      } else if (c.type === 'UNIQUE') {
        bodyLines.push(
          `  CONSTRAINT ${quoteIdent(c.name)} UNIQUE (${c.columnNames.map(quoteIdent).join(', ')})`,
        )
      } else if (c.type === 'CHECK') {
        bodyLines.push(`  CONSTRAINT ${quoteIdent(c.name)} CHECK (${c.detail})`)
      } else if (c.type === 'EXCLUDE') {
        bodyLines.push(`  CONSTRAINT ${quoteIdent(c.name)} EXCLUDE ${c.detail}`)
      } else if (c.type === 'FOREIGN KEY') {
        fkStatements.push(
          `ALTER TABLE ${quoteQualified(table.name)} ADD CONSTRAINT ${quoteIdent(c.name)} FOREIGN KEY (${c.columnNames.map(quoteIdent).join(', ')}) REFERENCES ${quoteQualified(c.targetTableName)} (${c.targetColumnNames.map(quoteIdent).join(', ')}) ON UPDATE ${formatFkAction(c.updateConstraint)} ON DELETE ${formatFkAction(c.deleteConstraint)};`,
        )
      }
    }

    sections.push(
      `CREATE TABLE ${quoteQualified(table.name)} (\n${bodyLines.join(',\n')}\n);`,
    )

    for (const idxName of Object.keys(table.indexes).sort()) {
      const idx = table.indexes[idxName]
      if (!idx) continue
      const uniqueKw = idx.unique ? 'UNIQUE ' : ''
      const method = idx.type ? ` USING ${idx.type}` : ''
      const cols = idx.columns
        .map((c) => formatIndexColumn(c, table.columns))
        .join(', ')
      const whereClause = idx.where ? ` WHERE (${idx.where})` : ''
      indexStatements.push(
        `CREATE ${uniqueKw}INDEX ${quoteIdent(idx.name)} ON ${quoteQualified(table.name)}${method} (${cols})${whereClause};`,
      )
    }

    if (table.comment !== null) {
      commentStatements.push(
        `COMMENT ON TABLE ${quoteQualified(table.name)} IS ${quoteString(table.comment)};`,
      )
    }
  }

  if (fkStatements.length > 0) sections.push(fkStatements.join('\n'))
  if (indexStatements.length > 0) sections.push(indexStatements.join('\n'))
  if (commentStatements.length > 0) sections.push(commentStatements.join('\n'))

  return {
    ok: true,
    output: sections.length > 0 ? `${sections.join('\n\n')}\n` : '',
  }
}
