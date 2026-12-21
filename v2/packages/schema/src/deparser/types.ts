import type { Schema } from '../ir/types.ts'

export const DEPARSE_TARGETS = ['postgresql', 'mysql', 'yaml'] as const

export type DeparseTarget = (typeof DEPARSE_TARGETS)[number]

export type DeparseResult =
  | { readonly ok: true; readonly output: string }
  | { readonly ok: false; readonly error: string }

export type SchemaDeparser = (schema: Schema) => DeparseResult
