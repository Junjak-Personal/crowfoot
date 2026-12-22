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

export type Rect2D = {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export type GroupBoxBounds = {
  /** Backdrop box drawn around member tables (`GROUP_PADDING` on all sides). */
  readonly box: Rect2D
  /** Full visual footprint including the group header drawn above `box`. */
  readonly outerBox: Rect2D
}

/**
 * Computes a group's backdrop box and outer visual box (including its header
 * label drawn above the backdrop) strictly from `LAYOUT_METRICS`.
 */
export const computeGroupBoxFromMemberRects = (
  memberRects: readonly Rect2D[],
): GroupBoxBounds | null => {
  if (memberRects.length === 0) return null

  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY

  for (const r of memberRects) {
    if (r.x < minX) minX = r.x
    if (r.y < minY) minY = r.y
    if (r.x + r.width > maxX) maxX = r.x + r.width
    if (r.y + r.height > maxY) maxY = r.y + r.height
  }

  const pad = LAYOUT_METRICS.GROUP_PADDING
  const headerTop =
    LAYOUT_METRICS.GROUP_HEADER_HEIGHT + LAYOUT_METRICS.GROUP_HEADER_OFFSET_Y

  const box: Rect2D = {
    x: minX - pad,
    y: minY - pad,
    width: maxX - minX + pad * 2,
    height: maxY - minY + pad * 2,
  }
  const outerBox: Rect2D = {
    x: box.x,
    y: box.y - headerTop,
    width: box.width,
    height: box.height + headerTop,
  }

  return { box, outerBox }
}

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

/**
 * Maps v1.x sidecar colour keys that were renamed or merged in the v2 palette
 * to their closest v2 equivalents so v1 sidecars load without manual migration.
 */
export const V1_TINT_COLOR_ALIASES: Readonly<Record<string, TintColorKey>> = {
  red: 'rose',
  yellow: 'gold',
  blue: 'indigo',
  mint: 'green',
  sand: 'gold',
} as const

export const resolveTintColor = (value: string): TintColorKey | undefined => {
  if ((TINT_COLOR_KEYS as readonly string[]).includes(value)) {
    return value as TintColorKey
  }
  return V1_TINT_COLOR_ALIASES[value]
}

export const collectUnknownTintColors = (
  raw: unknown,
  kind: 'layout' | 'groups' | 'memos',
): string[] => {
  const unknown = new Set<string>()
  const inspectEntry = (entry: unknown) => {
    if (typeof entry !== 'object' || entry === null) return
    const color = (entry as { color?: unknown }).color
    if (typeof color === 'string' && resolveTintColor(color) === undefined) {
      unknown.add(color)
    }
  }

  if (kind === 'layout') {
    if (typeof raw === 'object' && raw !== null && !Array.isArray(raw)) {
      for (const entry of Object.values(raw as Record<string, unknown>)) {
        inspectEntry(entry)
      }
    }
  } else if (Array.isArray(raw)) {
    for (const entry of raw) {
      inspectEntry(entry)
    }
  }

  return Array.from(unknown).sort()
}

export const tintColorSchema = v.picklist(TINT_COLOR_KEYS)

const optionalTintSchema = v.optional(
  v.pipe(
    v.string(),
    v.transform((val): TintColorKey | undefined => resolveTintColor(val)),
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
