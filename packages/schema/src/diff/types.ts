import * as v from 'valibot'
import type {
  Cardinality,
  Column,
  Constraint,
  SchemaSource,
  Table,
} from '../ir/types.ts'
import {
  columnSchema,
  schemaSourceSchema,
  tableSchema,
  type ValidationResult,
} from '../ir/validation.ts'

export type DiffKind = 'added' | 'removed' | 'modified'

export type ColumnFieldName =
  | 'type'
  | 'notNull'
  | 'default'
  | 'comment'
  | 'check'
  | 'generated'

export type ColumnFieldChange = {
  readonly field: ColumnFieldName
  readonly before: string | number | boolean | null
  readonly after: string | number | boolean | null
}

export type ColumnDiff =
  | {
      readonly kind: 'added'
      readonly columnName: string
      readonly after: Column
    }
  | {
      readonly kind: 'removed'
      readonly columnName: string
      readonly before: Column
    }
  | {
      readonly kind: 'modified'
      readonly columnName: string
      readonly changes: readonly ColumnFieldChange[]
    }

export type ConstraintDiff =
  | {
      readonly kind: 'added'
      readonly name: string
      readonly constraintType: Constraint['type']
      readonly summary: string
    }
  | {
      readonly kind: 'removed'
      readonly name: string
      readonly constraintType: Constraint['type']
      readonly summary: string
    }
  | {
      readonly kind: 'modified'
      readonly name: string
      readonly constraintType: Constraint['type']
      readonly before: string
      readonly after: string
    }

export type IndexDiff =
  | {
      readonly kind: 'added'
      readonly name: string
      readonly columns: readonly string[]
      readonly unique: boolean
    }
  | {
      readonly kind: 'removed'
      readonly name: string
      readonly columns: readonly string[]
      readonly unique: boolean
    }
  | {
      readonly kind: 'modified'
      readonly name: string
      readonly before: string
      readonly after: string
    }

export type TableDiff = {
  readonly kind: DiffKind
  readonly tableName: string
  readonly commentChange?: {
    readonly before: string | null
    readonly after: string | null
  }
  readonly columns: Readonly<Record<string, ColumnDiff>>
  readonly constraints: readonly ConstraintDiff[]
  readonly indexes: readonly IndexDiff[]
  readonly removedTableSnapshot?: Table
}

export type RelationDiff = {
  readonly kind: 'added' | 'removed'
  readonly relationId: string
  readonly sourceTable: string
  readonly sourceColumn: string
  readonly targetTable: string
  readonly targetColumn: string
  readonly cardinality: Cardinality
}

export type DiffSummary = {
  readonly tablesAdded: number
  readonly tablesRemoved: number
  readonly tablesModified: number
  readonly columnsAdded: number
  readonly columnsRemoved: number
  readonly columnsModified: number
  readonly relationsAdded: number
  readonly relationsRemoved: number
}

export type SchemaDiffDocument = {
  readonly version: 2
  readonly baselineSources: readonly SchemaSource[]
  readonly currentSources: readonly SchemaSource[]
  readonly summary: DiffSummary
  readonly tables: Readonly<Record<string, TableDiff>>
  readonly relations: Readonly<Record<string, RelationDiff>>
}

const primitiveOrNull = v.nullable(
  v.union([v.string(), v.number(), v.boolean()]),
)

const columnFieldChangeSchema = v.object({
  field: v.picklist([
    'type',
    'notNull',
    'default',
    'comment',
    'check',
    'generated',
  ]),
  before: primitiveOrNull,
  after: primitiveOrNull,
})

const columnDiffSchema = v.variant('kind', [
  v.object({
    kind: v.literal('added'),
    columnName: v.string(),
    after: columnSchema,
  }),
  v.object({
    kind: v.literal('removed'),
    columnName: v.string(),
    before: columnSchema,
  }),
  v.object({
    kind: v.literal('modified'),
    columnName: v.string(),
    changes: v.array(columnFieldChangeSchema),
  }),
])

const constraintTypeSchema = v.picklist([
  'PRIMARY KEY',
  'FOREIGN KEY',
  'UNIQUE',
  'CHECK',
  'EXCLUDE',
])

const constraintDiffSchema = v.variant('kind', [
  v.object({
    kind: v.literal('added'),
    name: v.string(),
    constraintType: constraintTypeSchema,
    summary: v.string(),
  }),
  v.object({
    kind: v.literal('removed'),
    name: v.string(),
    constraintType: constraintTypeSchema,
    summary: v.string(),
  }),
  v.object({
    kind: v.literal('modified'),
    name: v.string(),
    constraintType: constraintTypeSchema,
    before: v.string(),
    after: v.string(),
  }),
])

const indexDiffSchema = v.variant('kind', [
  v.object({
    kind: v.literal('added'),
    name: v.string(),
    columns: v.array(v.string()),
    unique: v.boolean(),
  }),
  v.object({
    kind: v.literal('removed'),
    name: v.string(),
    columns: v.array(v.string()),
    unique: v.boolean(),
  }),
  v.object({
    kind: v.literal('modified'),
    name: v.string(),
    before: v.string(),
    after: v.string(),
  }),
])

const tableDiffSchema = v.object({
  kind: v.picklist(['added', 'removed', 'modified']),
  tableName: v.string(),
  commentChange: v.optional(
    v.object({ before: v.nullable(v.string()), after: v.nullable(v.string()) }),
  ),
  columns: v.record(v.string(), columnDiffSchema),
  constraints: v.array(constraintDiffSchema),
  indexes: v.array(indexDiffSchema),
  removedTableSnapshot: v.optional(tableSchema),
})

const relationDiffSchema = v.object({
  kind: v.picklist(['added', 'removed']),
  relationId: v.string(),
  sourceTable: v.string(),
  sourceColumn: v.string(),
  targetTable: v.string(),
  targetColumn: v.string(),
  cardinality: v.picklist(['ONE_TO_ONE', 'ONE_TO_MANY', 'MANY_TO_ONE']),
})

export const schemaDiffDocumentSchema = v.object({
  version: v.literal(2),
  baselineSources: v.array(schemaSourceSchema),
  currentSources: v.array(schemaSourceSchema),
  summary: v.object({
    tablesAdded: v.number(),
    tablesRemoved: v.number(),
    tablesModified: v.number(),
    columnsAdded: v.number(),
    columnsRemoved: v.number(),
    columnsModified: v.number(),
    relationsAdded: v.number(),
    relationsRemoved: v.number(),
  }),
  tables: v.record(v.string(), tableDiffSchema),
  relations: v.record(v.string(), relationDiffSchema),
})

export const parseDiffDocument = (
  raw: unknown,
): ValidationResult<SchemaDiffDocument> => {
  const result = v.safeParse(schemaDiffDocumentSchema, raw)
  if (!result.success) {
    return {
      ok: false,
      issues: result.issues.map((i) => {
        const path = i.path?.map((p) => String(p.key)).join('.') ?? ''
        return path ? `${path}: ${i.message}` : i.message
      }),
    }
  }
  return { ok: true, value: result.output }
}
