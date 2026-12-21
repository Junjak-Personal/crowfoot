import * as v from 'valibot'
import type { ValidationResult } from '../ir/validation.ts'

/**
 * Single Source of Truth (SSOT) for deterministic ERD geometry.
 * Shared across `erd-engine` Canvas2D rendering and CLI `erd arrange --check`.
 */
export const LAYOUT_METRICS = {
  MIN_TABLE_WIDTH: 220,
  MAX_TABLE_WIDTH: 360,
  DEFAULT_TABLE_WIDTH: 320,
  HEADER_HEIGHT: 38,
  ROW_HEIGHT: 28,
  HORIZONTAL_PADDING: 14,
  ICON_SLOT_WIDTH: 20,
  NAME_TYPE_GAP: 14,
  DIFF_BADGE_RESERVE: 26,
  GROUP_PADDING: 28,
  GROUP_HEADER_HEIGHT: 28,
  GROUP_HEADER_OFFSET_Y: 8,
  PORT_OFFSET: 1,
  STACK_GAP: 40,
  COLUMN_GAP: 40,
  GROUP_GAP: 340,
  MIN_MEMO_WIDTH: 160,
  MIN_MEMO_HEIGHT: 80,
  DEFAULT_MEMO_FONT_SIZE: 14,
} as const

export const estimateTableHeight = (columnCount: number): number =>
  LAYOUT_METRICS.HEADER_HEIGHT + columnCount * LAYOUT_METRICS.ROW_HEIGHT

export const TINT_COLOR_KEYS = [
  'sky',
  'teal',
  'green',
  'gold',
  'orange',
  'vermilion',
  'rose',
  'violet',
  'indigo',
  'steel',
] as const

export type TintColorKey = (typeof TINT_COLOR_KEYS)[number]

export const tintColorSchema = v.picklist(TINT_COLOR_KEYS)

const optionalTintSchema = v.optional(
  v.pipe(
    v.string(),
    v.transform((val): TintColorKey | undefined =>
      (TINT_COLOR_KEYS as readonly string[]).includes(val)
        ? (val as TintColorKey)
        : undefined,
    ),
  ),
)

export const layoutEntrySchema = v.object({
  x: v.number(),
  y: v.number(),
  color: optionalTintSchema,
})

export type LayoutEntry = {
  readonly x: number
  readonly y: number
  readonly color?: TintColorKey
}

export type LayoutDocument = Readonly<Record<string, LayoutEntry>>

export const layoutDocumentSchema = v.record(v.string(), layoutEntrySchema)

export const groupEntrySchema = v.object({
  id: v.string(),
  name: v.string(),
  tableNames: v.array(v.string()),
  color: optionalTintSchema,
})

export type GroupEntry = {
  readonly id: string
  readonly name: string
  readonly tableNames: readonly string[]
  readonly color?: TintColorKey
}

export type GroupsDocument = readonly GroupEntry[]

export const groupsDocumentSchema = v.array(groupEntrySchema)

export const memoEntrySchema = v.object({
  id: v.string(),
  text: v.string(),
  x: v.number(),
  y: v.number(),
  width: v.number(),
  height: v.number(),
  fontSize: v.optional(v.number(), LAYOUT_METRICS.DEFAULT_MEMO_FONT_SIZE),
  color: optionalTintSchema,
})

export type MemoEntry = {
  readonly id: string
  readonly text: string
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly fontSize: number
  readonly color?: TintColorKey
}

export type MemosDocument = readonly MemoEntry[]

export const memosDocumentSchema = v.array(memoEntrySchema)

export const planGroupEntrySchema = v.object({
  id: v.optional(v.string()),
  name: v.string(),
  color: optionalTintSchema,
  tables: v.array(v.string()),
})

export const planMemoEntrySchema = v.object({
  id: v.optional(v.string()),
  text: v.string(),
  color: optionalTintSchema,
  fontSize: v.optional(v.number()),
})

export const planDocumentSchema = v.object({
  groups: v.array(planGroupEntrySchema),
  memos: v.optional(v.array(planMemoEntrySchema), []),
})

export type PlanGroupEntry = {
  readonly id?: string
  readonly name: string
  readonly color?: TintColorKey
  readonly tables: readonly string[]
}

export type PlanMemoEntry = {
  readonly id?: string
  readonly text: string
  readonly color?: TintColorKey
  readonly fontSize?: number
}

export type PlanDocument = {
  readonly groups: readonly PlanGroupEntry[]
  readonly memos: readonly PlanMemoEntry[]
}

const formatIssues = (issues: readonly v.BaseIssue<unknown>[]): string[] =>
  issues.map((issue) => {
    const path = issue.path?.map((p) => String(p.key)).join('.') ?? ''
    return path ? `${path}: ${issue.message}` : issue.message
  })

export const parseLayoutDocument = (
  raw: unknown,
): ValidationResult<LayoutDocument> => {
  const result = v.safeParse(layoutDocumentSchema, raw)
  if (!result.success) return { ok: false, issues: formatIssues(result.issues) }
  return { ok: true, value: result.output }
}

export const parseGroupsDocument = (
  raw: unknown,
): ValidationResult<GroupsDocument> => {
  const result = v.safeParse(groupsDocumentSchema, raw)
  if (!result.success) return { ok: false, issues: formatIssues(result.issues) }
  return { ok: true, value: result.output }
}

export const parseMemosDocument = (
  raw: unknown,
): ValidationResult<MemosDocument> => {
  const result = v.safeParse(memosDocumentSchema, raw)
  if (!result.success) return { ok: false, issues: formatIssues(result.issues) }
  return { ok: true, value: result.output }
}

export const parsePlanDocument = (
  raw: unknown,
): ValidationResult<PlanDocument> => {
  const result = v.safeParse(planDocumentSchema, raw)
  if (!result.success) return { ok: false, issues: formatIssues(result.issues) }
  return { ok: true, value: result.output }
}
