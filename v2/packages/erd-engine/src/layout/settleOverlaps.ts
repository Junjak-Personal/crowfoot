import { LAYOUT_METRICS } from '@crowfoot-v2/schema'
import type { Box2D, Point2D } from '../types.ts'
import type {
  LayoutPositions,
  OverlapBox,
  SettleOverlapsOptions,
  SettleOverlapsResult,
  TableSize,
} from './types.ts'

type MutableBox = {
  readonly id: string
  x: number
  y: number
  readonly width: number
  readonly height: number
}

const DEFAULT_MAX_ITERATIONS = 80

/**
 * Deterministically separates overlapping AABB boxes in flat world coordinates
 * so every pair maintains at least `gap` pixels of clearance.
 */
export const settleOverlaps = (
  boxes: readonly OverlapBox[],
  options: SettleOverlapsOptions = {},
): SettleOverlapsResult => {
  const gap = options.gap ?? LAYOUT_METRICS.COLUMN_GAP
  const maxIterations = options.maxIterations ?? DEFAULT_MAX_ITERATIONS
  const pinnedIds = options.pinnedIds ?? new Set<string>()

  const working: MutableBox[] = boxes.map((box) => ({
    id: box.id,
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height,
  }))

  let overlapsResolved = 0
  let iterations = 0

  for (let iter = 0; iter < maxIterations; iter++) {
    let movedInIter = false
    iterations = iter + 1

    for (let i = 0; i < working.length; i++) {
      const a = working[i]
      if (!a) continue

      for (let j = i + 1; j < working.length; j++) {
        const b = working[j]
        if (!b) continue

        const overlapX =
          Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) + gap
        const overlapY =
          Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) + gap

        if (overlapX <= 0 || overlapY <= 0) continue

        const aPinned = pinnedIds.has(a.id)
        const bPinned = pinnedIds.has(b.id)
        if (aPinned && bPinned) continue

        movedInIter = true
        overlapsResolved += 1

        const aCenterX = a.x + a.width * 0.5
        const bCenterX = b.x + b.width * 0.5
        const aCenterY = a.y + a.height * 0.5
        const bCenterY = b.y + b.height * 0.5

        if (overlapX <= overlapY) {
          const dir = bCenterX >= aCenterX ? 1 : -1
          const shift = overlapX + 0.5
          if (aPinned) {
            b.x += dir * shift
          } else if (bPinned) {
            a.x -= dir * shift
          } else {
            const half = shift * 0.5
            a.x -= dir * half
            b.x += dir * half
          }
        } else {
          const dir = bCenterY >= aCenterY ? 1 : -1
          const shift = overlapY + 0.5
          if (aPinned) {
            b.y += dir * shift
          } else if (bPinned) {
            a.y -= dir * shift
          } else {
            const half = shift * 0.5
            a.y -= dir * half
            b.y += dir * half
          }
        }
      }
    }

    if (!movedInIter) break
  }

  let remainingOverlaps = 0
  for (let i = 0; i < working.length; i++) {
    const a = working[i]
    if (!a) continue
    for (let j = i + 1; j < working.length; j++) {
      const b = working[j]
      if (!b) continue
      const ox = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
      const oy = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
      if (ox > 0 && oy > 0) remainingOverlaps += 1
    }
  }

  const positions: Record<string, Point2D> = {}
  for (const box of working) {
    positions[box.id] = { x: Math.round(box.x), y: Math.round(box.y) }
  }

  return {
    positions,
    overlapsResolved,
    iterations,
    remainingOverlaps,
  }
}

/**
 * Places orphan (0-relation) tables in flat world coordinates with zero `parentId`
 * nesting, arranged in a neat masonry grid adjacent to `anchorBounds`.
 */
export const layoutOrphanTablesFlat = (
  orphanIds: readonly string[],
  sizeMap: ReadonlyMap<string, TableSize>,
  anchorBounds: Box2D | null,
  gap: number = LAYOUT_METRICS.STACK_GAP,
): LayoutPositions => {
  if (orphanIds.length === 0) return {}

  const regionGap = Math.max(gap * 2.5, LAYOUT_METRICS.GROUP_GAP * 0.45)
  const originX = anchorBounds
    ? anchorBounds.x + anchorBounds.width + regionGap
    : 0
  const originY = anchorBounds ? anchorBounds.y : 0

  const columnCount = Math.max(
    1,
    Math.min(4, Math.ceil(Math.sqrt(orphanIds.length))),
  )
  let maxOrphanWidth: number = LAYOUT_METRICS.DEFAULT_TABLE_WIDTH
  for (const id of orphanIds) {
    const size = sizeMap.get(id)
    if (size && size.width > maxOrphanWidth) maxOrphanWidth = size.width
  }
  const strideX = maxOrphanWidth + gap
  const colHeights = Array.from({ length: columnCount }, () => 0)
  const positions: Record<string, Point2D> = {}

  for (const id of orphanIds) {
    let targetCol = 0
    for (let c = 1; c < columnCount; c++) {
      if ((colHeights[c] ?? 0) < (colHeights[targetCol] ?? 0)) {
        targetCol = c
      }
    }

    const size = sizeMap.get(id) ?? {
      width: LAYOUT_METRICS.DEFAULT_TABLE_WIDTH,
      height: LAYOUT_METRICS.HEADER_HEIGHT + LAYOUT_METRICS.ROW_HEIGHT * 4,
    }

    const x = Math.round(originX + targetCol * strideX)
    const y = Math.round(originY + (colHeights[targetCol] ?? 0))
    positions[id] = { x, y }
    colHeights[targetCol] = (colHeights[targetCol] ?? 0) + size.height + gap
  }

  return positions
}
