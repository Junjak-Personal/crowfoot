import * as v from 'valibot'
import type { Schema } from './types.ts'

export const foreignKeyActionSchema = v.picklist([
  'CASCADE',
  'RESTRICT',
  'SET_NULL',
  'SET_DEFAULT',
  'NO_ACTION',
])

export const columnSchema = v.object({
  name: v.string(),
  type: v.string(),
  default: v.nullable(v.union([v.string(), v.number(), v.boolean()])),
  check: v.nullable(v.string()),
  generated: v.optional(v.string()),
  notNull: v.boolean(),
  comment: v.nullable(v.string()),
})

export const primaryKeySchema = v.object({
  type: v.literal('PRIMARY KEY'),
  name: v.string(),
  columnNames: v.array(v.string()),
})

export const foreignKeySchema = v.object({
  type: v.literal('FOREIGN KEY'),
  name: v.string(),
  columnNames: v.array(v.string()),
  targetTableName: v.string(),
  targetColumnNames: v.array(v.string()),
  updateConstraint: v.optional(foreignKeyActionSchema, 'NO_ACTION'),
  deleteConstraint: v.optional(foreignKeyActionSchema, 'NO_ACTION'),
})

export const uniqueConstraintSchema = v.object({
  type: v.literal('UNIQUE'),
  name: v.string(),
  columnNames: v.array(v.string()),
})

export const checkConstraintSchema = v.object({
  type: v.literal('CHECK'),
  name: v.string(),
  detail: v.pipe(v.string(), v.minLength(1)),
})

export const excludeConstraintSchema = v.object({
  type: v.literal('EXCLUDE'),
  name: v.string(),
  detail: v.pipe(v.string(), v.minLength(1)),
})

export const constraintSchema = v.variant('type', [
  primaryKeySchema,
  foreignKeySchema,
  uniqueConstraintSchema,
  checkConstraintSchema,
  excludeConstraintSchema,
])

export const indexSchema = v.object({
  name: v.string(),
  unique: v.boolean(),
  columns: v.array(v.string()),
  type: v.string(),
  where: v.optional(v.string()),
})

export const tableSchema = v.object({
  name: v.string(),
  columns: v.record(v.string(), columnSchema),
  comment: v.nullable(v.string()),
  indexes: v.optional(v.record(v.string(), indexSchema), {}),
  constraints: v.optional(v.record(v.string(), constraintSchema), {}),
})

export const enumTypeSchema = v.object({
  name: v.string(),
  values: v.array(v.string()),
  comment: v.optional(v.nullable(v.string()), null),
})

export const extensionSchema = v.object({
  name: v.string(),
})

export const schemaSourceSchema = v.object({
  path: v.string(),
  sha256: v.string(),
})

export const schemaMetaSchema = v.object({
  sources: v.array(schemaSourceSchema),
  crowfootVersion: v.string(),
  builtAt: v.string(),
  files: v.optional(v.array(v.string())),
})

export const schemaDocumentSchema = v.object({
  tables: v.record(v.string(), tableSchema),
  enums: v.optional(v.record(v.string(), enumTypeSchema), {}),
  extensions: v.optional(v.record(v.string(), extensionSchema), {}),
  meta: v.optional(schemaMetaSchema),
})

export type ValidationResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly issues: readonly string[] }

const formatIssues = (issues: readonly v.BaseIssue<unknown>[]): string[] =>
  issues.map((issue) => {
    const path = issue.path?.map((p) => String(p.key)).join('.') ?? ''
    return path ? `${path}: ${issue.message}` : issue.message
  })

export const validateSchema = (raw: unknown): ValidationResult<Schema> => {
  const result = v.safeParse(schemaDocumentSchema, raw)
  if (!result.success) {
    return { ok: false, issues: formatIssues(result.issues) }
  }
  return { ok: true, value: result.output }
}

export const serializeSchema = (schema: Schema): string =>
  `${JSON.stringify(schema, null, 2)}\n`

export const createEmptySchema = (): Schema => ({
  tables: {},
  enums: {},
  extensions: {},
})
