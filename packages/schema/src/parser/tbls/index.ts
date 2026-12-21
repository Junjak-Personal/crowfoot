import * as v from 'valibot'
import type {
  Column,
  Constraint,
  EnumType,
  ForeignKeyAction,
  Index,
  Schema,
  Table,
} from '../../ir/types.ts'
import { createEmptySchema } from '../../ir/validation.ts'
import type { FormatParser, ParseResult } from '../types.ts'

const tblsColumnSchema = v.object({
  name: v.string(),
  type: v.string(),
  nullable: v.optional(v.boolean(), true),
  default: v.optional(
    v.nullable(v.union([v.string(), v.number(), v.boolean()])),
    null,
  ),
  comment: v.optional(v.nullable(v.string()), null),
})

const tblsIndexSchema = v.object({
  name: v.string(),
  def: v.optional(v.string(), ''),
  table: v.optional(v.string()),
  columns: v.optional(v.nullable(v.array(v.string())), []),
  comment: v.optional(v.nullable(v.string()), null),
})

const tblsConstraintSchema = v.object({
  name: v.string(),
  type: v.string(),
  def: v.optional(v.string(), ''),
  table: v.optional(v.string()),
  referenced_table: v.optional(v.nullable(v.string()), null),
  columns: v.optional(v.nullable(v.array(v.string())), []),
  referenced_columns: v.optional(v.nullable(v.array(v.string())), []),
  comment: v.optional(v.nullable(v.string()), null),
})

const tblsTableSchema = v.object({
  name: v.string(),
  type: v.optional(v.string(), 'BASE TABLE'),
  comment: v.optional(v.nullable(v.string()), null),
  columns: v.optional(v.nullable(v.array(tblsColumnSchema)), []),
  indexes: v.optional(v.nullable(v.array(tblsIndexSchema)), []),
  constraints: v.optional(v.nullable(v.array(tblsConstraintSchema)), []),
})

const tblsRelationSchema = v.object({
  table: v.string(),
  columns: v.array(v.string()),
  parent_table: v.string(),
  parent_columns: v.array(v.string()),
  cardinality: v.optional(v.nullable(v.string()), null),
  def: v.optional(v.string(), ''),
  virtual: v.optional(v.boolean(), false),
})

const tblsEnumSchema = v.object({
  name: v.string(),
  values: v.array(v.string()),
})

const tblsDocumentSchema = v.object({
  name: v.optional(v.string()),
  desc: v.optional(v.string()),
  driver: v.optional(
    v.object({
      name: v.optional(v.string()),
      database_version: v.optional(v.string()),
    }),
  ),
  tables: v.optional(v.nullable(v.array(tblsTableSchema)), []),
  relations: v.optional(v.nullable(v.array(tblsRelationSchema)), []),
  enums: v.optional(v.nullable(v.array(tblsEnumSchema)), []),
})

const normalizeTblsTableName = (raw: string): string => {
  const trimmed = raw.trim().replaceAll('`', '').replaceAll('"', '')
  if (trimmed.startsWith('public.')) return trimmed.slice('public.'.length)
  return trimmed
}

const parseFkAction = (
  def: string,
  clause: 'ON UPDATE' | 'ON DELETE',
): ForeignKeyAction => {
  const regex = new RegExp(
    `${clause}\\s+(CASCADE|RESTRICT|SET\\s+NULL|SET\\s+DEFAULT|NO\\s+ACTION)`,
    'i',
  )
  const match = regex.exec(def)
  if (!match?.[1]) return 'NO_ACTION'
  const normalized = match[1].toUpperCase().replace(/\s+/g, '_')
  if (
    normalized === 'CASCADE' ||
    normalized === 'RESTRICT' ||
    normalized === 'SET_NULL' ||
    normalized === 'SET_DEFAULT' ||
    normalized === 'NO_ACTION'
  ) {
    return normalized
  }
  return 'NO_ACTION'
}

const detectIndexType = (def: string, driverName: string): string => {
  const usingMatch = /USING\s+([a-zA-Z0-9_]+)/i.exec(def)
  if (usingMatch?.[1]) return usingMatch[1].toLowerCase()
  if (driverName.toLowerCase().includes('sqlite')) return 'btree'
  return 'btree'
}

const extractCheckDetail = (def: string): string => {
  const trimmed = def.trim()
  const match = /^CHECK\s*\(([\s\S]+)\)$/i.exec(trimmed)
  return match?.[1]?.trim() || trimmed
}

const normalizeConstraintKind = (
  rawType: string,
  def: string,
): 'PRIMARY KEY' | 'FOREIGN KEY' | 'UNIQUE' | 'CHECK' | null => {
  const upper = rawType.toUpperCase().trim()
  if (upper.includes('PRIMARY')) return 'PRIMARY KEY'
  if (upper.includes('FOREIGN')) return 'FOREIGN KEY'
  if (upper.includes('UNIQUE')) return 'UNIQUE'
  if (upper.includes('CHECK')) return 'CHECK'

  const defUpper = def.toUpperCase()
  if (defUpper.includes('PRIMARY KEY')) return 'PRIMARY KEY'
  if (defUpper.includes('FOREIGN KEY')) return 'FOREIGN KEY'
  if (defUpper.includes('UNIQUE')) return 'UNIQUE'
  if (defUpper.includes('CHECK')) return 'CHECK'
  return null
}

export const parseTblsSchema: FormatParser = async (
  input: string,
  options,
): Promise<ParseResult> => {
  let raw: unknown
  try {
    raw = JSON.parse(input)
  } catch (error) {
    return {
      schema: createEmptySchema(),
      errors: [
        {
          code: 'INVALID_JSON',
          message: error instanceof Error ? error.message : 'Invalid tbls JSON',
          sourcePath: options?.sourcePath,
        },
      ],
      unparsed: [],
    }
  }

  const parsed = v.safeParse(tblsDocumentSchema, raw)
  if (!parsed.success) {
    return {
      schema: createEmptySchema(),
      errors: parsed.issues.map((issue) => {
        const path = issue.path?.map((p) => String(p.key)).join('.') ?? ''
        return {
          code: 'VALIDATION_ERROR',
          message: path ? `${path}: ${issue.message}` : issue.message,
          sourcePath: options?.sourcePath,
        }
      }),
      unparsed: [],
    }
  }

  const doc = parsed.output
  const driverName = doc.driver?.name ?? ''
  const tables: Record<string, Table> = {}
  const enums: Record<string, EnumType> = {}
  const fkKeySetByTable = new Map<string, Set<string>>()

  for (const e of doc.enums ?? []) {
    const enumName = normalizeTblsTableName(e.name)
    enums[enumName] = { name: enumName, values: e.values, comment: null }
  }

  for (const rawTable of doc.tables ?? []) {
    if (rawTable.type.toUpperCase().includes('VIEW')) continue
    const tableName = normalizeTblsTableName(rawTable.name)
    const columns: Record<string, Column> = {}
    const indexes: Record<string, Index> = {}
    const constraints: Record<string, Constraint> = {}
    const fkSignatures = new Set<string>()
    fkKeySetByTable.set(tableName, fkSignatures)

    for (const rawCol of rawTable.columns ?? []) {
      columns[rawCol.name] = {
        name: rawCol.name,
        type: rawCol.type,
        default: rawCol.default ?? null,
        check: null,
        notNull: !rawCol.nullable,
        comment: rawCol.comment || null,
      }
    }

    for (const rawIdx of rawTable.indexes ?? []) {
      const idxCols = rawIdx.columns ?? []
      const isUnique = /\bUNIQUE\b/i.test(rawIdx.def)
      indexes[rawIdx.name] = {
        name: rawIdx.name,
        unique: isUnique,
        columns: idxCols,
        type: detectIndexType(rawIdx.def, driverName),
      }
    }

    for (const rawCon of rawTable.constraints ?? []) {
      const kind = normalizeConstraintKind(rawCon.type, rawCon.def)
      const cols = rawCon.columns ?? []
      if (!kind) continue

      if (kind === 'PRIMARY KEY' && cols.length > 0) {
        constraints[rawCon.name] = {
          type: 'PRIMARY KEY',
          name: rawCon.name,
          columnNames: cols,
        }
        for (const colName of cols) {
          const existing = columns[colName]
          if (existing) columns[colName] = { ...existing, notNull: true }
        }
      } else if (kind === 'UNIQUE' && cols.length > 0) {
        constraints[rawCon.name] = {
          type: 'UNIQUE',
          name: rawCon.name,
          columnNames: cols,
        }
      } else if (kind === 'CHECK') {
        const detail = extractCheckDetail(rawCon.def)
        if (detail) {
          constraints[rawCon.name] = {
            type: 'CHECK',
            name: rawCon.name,
            detail,
          }
        }
      } else if (
        kind === 'FOREIGN KEY' &&
        rawCon.referenced_table &&
        cols.length > 0
      ) {
        const targetTable = normalizeTblsTableName(rawCon.referenced_table)
        const targetCols =
          rawCon.referenced_columns && rawCon.referenced_columns.length > 0
            ? rawCon.referenced_columns
            : ['id']
        fkSignatures.add(
          `${cols.join(',')}->${targetTable}(${targetCols.join(',')})`,
        )
        constraints[rawCon.name] = {
          type: 'FOREIGN KEY',
          name: rawCon.name,
          columnNames: cols,
          targetTableName: targetTable,
          targetColumnNames: targetCols,
          updateConstraint: parseFkAction(rawCon.def, 'ON UPDATE'),
          deleteConstraint: parseFkAction(rawCon.def, 'ON DELETE'),
        }
      }
    }

    tables[tableName] = {
      name: tableName,
      comment: rawTable.comment || null,
      columns,
      indexes,
      constraints,
    }
  }

  // Merge top-level relations[] (especially needed for SQLite / MySQL tbls outputs where constraints omit FK metadata)
  for (const rel of doc.relations ?? []) {
    const childTableName = normalizeTblsTableName(rel.table)
    const parentTableName = normalizeTblsTableName(rel.parent_table)
    const childTable = tables[childTableName]
    if (
      !childTable ||
      rel.columns.length === 0 ||
      rel.parent_columns.length === 0
    ) {
      continue
    }

    const sig = `${rel.columns.join(',')}->${parentTableName}(${rel.parent_columns.join(',')})`
    const seen = fkKeySetByTable.get(childTableName)
    if (seen?.has(sig)) continue
    seen?.add(sig)

    const fkName = `fk_${childTableName}_${rel.columns.join('_')}_${parentTableName}`
    const nextConstraints: Record<string, Constraint> = {
      ...childTable.constraints,
      [fkName]: {
        type: 'FOREIGN KEY',
        name: fkName,
        columnNames: rel.columns,
        targetTableName: parentTableName,
        targetColumnNames: rel.parent_columns,
        updateConstraint: parseFkAction(rel.def, 'ON UPDATE'),
        deleteConstraint: parseFkAction(rel.def, 'ON DELETE'),
      },
    }
    tables[childTableName] = { ...childTable, constraints: nextConstraints }
  }

  const schema: Schema = {
    tables,
    enums,
    extensions: {},
  }

  return { schema, errors: [], unparsed: [] }
}
