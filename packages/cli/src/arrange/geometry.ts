import {
  estimateTableHeight,
  LAYOUT_METRICS,
  type LayoutDocument,
  type Schema,
  type Table,
} from '@crowfoot/schema'

export type TableRect = {
  readonly id: string
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export type OverlapPair = {
  readonly a: string
  readonly b: string
  readonly overlapX: number
  readonly overlapY: number
}

const estimateTextWidth = (text: string, fontSizePx: number): number =>
  text.length * fontSizePx * 0.6

/**
 * Computes deterministic table dimensions strictly from `@crowfoot/schema`
 * `LAYOUT_METRICS` SSOT (zero drift from `@crowfoot/erd-engine`).
 */
export const computeTableDimensions = (
  table: Table,
): { readonly width: number; readonly height: number } => {
  let widest =
    LAYOUT_METRICS.HORIZONTAL_PADDING * 2 +
    LAYOUT_METRICS.ICON_SLOT_WIDTH +
    estimateTextWidth(table.name, 13) +
    LAYOUT_METRICS.DIFF_BADGE_RESERVE

  for (const col of Object.values(table.columns)) {
    const rowWidth =
      LAYOUT_METRICS.HORIZONTAL_PADDING * 2 +
      LAYOUT_METRICS.ICON_SLOT_WIDTH +
      estimateTextWidth(col.name, 12) +
      LAYOUT_METRICS.NAME_TYPE_GAP +
      estimateTextWidth(col.type, 11)
    if (rowWidth > widest) widest = rowWidth
  }

  const width = Math.min(
    LAYOUT_METRICS.MAX_TABLE_WIDTH,
    Math.max(LAYOUT_METRICS.MIN_TABLE_WIDTH, Math.ceil(widest)),
  )
  const height = estimateTableHeight(Object.keys(table.columns).length)
  return { width, height }
}

export const buildTableRects = (
  schema: Schema,
  layout: LayoutDocument,
): {
  readonly rects: readonly TableRect[]
  readonly unplaced: readonly string[]
} => {
  const rects: TableRect[] = []
  const unplaced: string[] = []

  for (const tableName of Object.keys(schema.tables).sort()) {
    const table = schema.tables[tableName]
    if (!table) continue
    const pos = layout[tableName]
    if (!pos) {
      unplaced.push(tableName)
      continue
    }
    const { width, height } = computeTableDimensions(table)
    rects.push({ id: tableName, x: pos.x, y: pos.y, width, height })
  }

  return { rects, unplaced }
}

export const findTableOverlaps = (
  rects: readonly TableRect[],
): OverlapPair[] => {
  const overlaps: OverlapPair[] = []
  const sorted = rects.slice().sort((a, b) => a.x - b.x)

  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i]
    if (!a) continue
    for (let j = i + 1; j < sorted.length; j++) {
      const b = sorted[j]
      if (!b) continue
      if (b.x >= a.x + a.width) break

      const overlapX =
        Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
      const overlapY =
        Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
      if (overlapX > 0 && overlapY > 0) {
        overlaps.push({
          a: a.id,
          b: b.id,
          overlapX: Math.round(overlapX),
          overlapY: Math.round(overlapY),
        })
      }
    }
  }

  return overlaps
}
