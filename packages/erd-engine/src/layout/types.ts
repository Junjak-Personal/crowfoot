import type { ElkNode } from 'elkjs/lib/elk-api'
import type { ErdGroup, ErdRelation, ErdTable, Point2D } from '../types.ts'

export type TableSize = {
  readonly width: number
  readonly height: number
}

export type LayoutPositions = Readonly<Record<string, Point2D>>

export type AutoLayoutSpacing = {
  readonly nodeNode?: number
  readonly layerLayer?: number
  readonly orphanGap?: number
}

export type ElkRunner = (graph: ElkNode) => Promise<ElkNode>

export type AutoLayoutInput = {
  readonly tables: readonly ErdTable[]
  readonly relations: readonly ErdRelation[]
  readonly groups?: readonly ErdGroup[]
  readonly pinnedPositions?: LayoutPositions
  /**
   * When `false` (default), ELK Worker loading and execution are completely skipped
   * if every table already has finite coordinates in `pinnedPositions`.
   * Set `true` for an explicit "Tidy Up" re-layout.
   */
  readonly force?: boolean
  readonly tableSizes?: ReadonlyMap<string, TableSize>
  readonly spacing?: AutoLayoutSpacing
  /** Optional custom ELK executor (useful for deterministic unit tests). */
  readonly elkRunner?: ElkRunner
}

export type AutoLayoutResult = {
  readonly positions: LayoutPositions
  readonly skippedElk: boolean
  readonly workerUsed: boolean
  readonly elapsedMs: number
  readonly connectedCount: number
  readonly orphanCount: number
  readonly overlapsResolved: number
}

export type OverlapBox = {
  readonly id: string
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export type SettleOverlapsOptions = {
  readonly gap?: number
  readonly maxIterations?: number
  readonly pinnedIds?: ReadonlySet<string>
}

export type SettleOverlapsResult = {
  readonly positions: LayoutPositions
  readonly overlapsResolved: number
  readonly iterations: number
  readonly remainingOverlaps: number
}
