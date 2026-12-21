import { estimateTableHeight, LAYOUT_METRICS } from '@crowfoot-v2/schema'
import type { ElkExtendedEdge, ElkNode } from 'elkjs/lib/elk-api'
import { unionBoxes } from '../geometry.ts'
import type { Box2D, ErdRelation, ErdTable, Point2D } from '../types.ts'
import { layoutOrphanTablesFlat, settleOverlaps } from './settleOverlaps.ts'
import type {
  AutoLayoutSpacing,
  LayoutPositions,
  OverlapBox,
  TableSize,
} from './types.ts'

const isFinitePosition = (pos: Point2D | undefined): pos is Point2D =>
  pos !== undefined && Number.isFinite(pos.x) && Number.isFinite(pos.y)

/**
 * Returns true when every table already has finite pinned coordinates.
 * Used to skip ELK Worker loading and execution altogether on initial render.
 */
export const areAllTablesPinned = (
  tables: readonly ErdTable[],
  pinnedPositions: LayoutPositions | undefined,
): boolean => {
  if (tables.length === 0 || !pinnedPositions) return false
  for (const table of tables) {
    if (!isFinitePosition(pinnedPositions[table.id])) {
      return false
    }
  }
  return true
}

export const estimateTableSizeMap = (
  tables: readonly ErdTable[],
  overrides?: ReadonlyMap<string, TableSize>,
): Map<string, TableSize> => {
  const sizes = new Map<string, TableSize>()
  for (const table of tables) {
    const custom = overrides?.get(table.id)
    if (custom) {
      sizes.set(table.id, custom)
      continue
    }

    let longestChars = table.name.length
    for (const col of table.columns) {
      const rowChars = col.name.length + col.type.length + 3
      if (rowChars > longestChars) longestChars = rowChars
    }
    const estWidth = Math.min(
      LAYOUT_METRICS.MAX_TABLE_WIDTH,
      Math.max(
        LAYOUT_METRICS.MIN_TABLE_WIDTH,
        Math.ceil(
          LAYOUT_METRICS.HORIZONTAL_PADDING * 2 +
            LAYOUT_METRICS.ICON_SLOT_WIDTH +
            LAYOUT_METRICS.NAME_TYPE_GAP +
            longestChars * 7.2,
        ),
      ),
    )

    sizes.set(table.id, {
      width: estWidth,
      height: estimateTableHeight(table.columns.length),
    })
  }
  return sizes
}

export const partitionConnectedAndOrphans = (
  tables: readonly ErdTable[],
  relations: readonly ErdRelation[],
): {
  readonly connected: readonly ErdTable[]
  readonly orphans: readonly ErdTable[]
} => {
  const tableIdSet = new Set(tables.map((t) => t.id))
  const connectedIds = new Set<string>()

  for (const rel of relations) {
    if (rel.sourceTable === rel.targetTable) continue
    if (tableIdSet.has(rel.sourceTable) && tableIdSet.has(rel.targetTable)) {
      connectedIds.add(rel.sourceTable)
      connectedIds.add(rel.targetTable)
    }
  }

  const connected: ErdTable[] = []
  const orphans: ErdTable[] = []
  for (const table of tables) {
    if (connectedIds.has(table.id)) connected.push(table)
    else orphans.push(table)
  }

  return { connected, orphans }
}

export const buildElkGraph = (
  connectedTables: readonly ErdTable[],
  relations: readonly ErdRelation[],
  sizeMap: ReadonlyMap<string, TableSize>,
  spacing: AutoLayoutSpacing = {},
): ElkNode => {
  const nodeNode = spacing.nodeNode ?? LAYOUT_METRICS.STACK_GAP + 16
  const layerLayer = spacing.layerLayer ?? LAYOUT_METRICS.COLUMN_GAP * 2.5

  const connectedIds = new Set(connectedTables.map((t) => t.id))
  const children: ElkNode[] = connectedTables.map((table) => {
    const size = sizeMap.get(table.id) ?? {
      width: LAYOUT_METRICS.DEFAULT_TABLE_WIDTH,
      height: estimateTableHeight(table.columns.length),
    }
    return {
      id: table.id,
      width: size.width,
      height: size.height,
    }
  })

  const edges: ElkExtendedEdge[] = []
  const seenEdges = new Set<string>()
  for (const rel of relations) {
    if (rel.sourceTable === rel.targetTable) continue
    if (
      !connectedIds.has(rel.sourceTable) ||
      !connectedIds.has(rel.targetTable)
    )
      continue
    const key = `${rel.sourceTable}->${rel.targetTable}`
    if (seenEdges.has(key)) continue
    seenEdges.add(key)
    edges.push({
      id: rel.id,
      sources: [rel.sourceTable],
      targets: [rel.targetTable],
    })
  }

  return {
    id: 'crowfoot-root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': 'RIGHT',
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.spacing.nodeNode': String(nodeNode),
      'elk.layered.spacing.nodeNodeBetweenLayers': String(layerLayer),
      'elk.layered.spacing.edgeNodeBetweenLayers': String(
        Math.round(nodeNode * 0.6),
      ),
      'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
      'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
      'elk.separateConnectedComponents': 'true',
      'elk.spacing.componentComponent': String(Math.round(layerLayer * 0.9)),
    },
    children,
    edges,
  }
}

export const assembleFlatWorldLayout = (params: {
  readonly connectedTables: readonly ErdTable[]
  readonly orphanTables: readonly ErdTable[]
  readonly elkResult: ElkNode | null
  readonly sizeMap: ReadonlyMap<string, TableSize>
  readonly pinnedPositions?: LayoutPositions
  readonly force: boolean
  readonly orphanGap?: number
}): {
  readonly positions: LayoutPositions
  readonly overlapsResolved: number
} => {
  const {
    connectedTables,
    orphanTables,
    elkResult,
    sizeMap,
    pinnedPositions,
    force,
    orphanGap = LAYOUT_METRICS.STACK_GAP,
  } = params

  const elkPosById = new Map<string, Point2D>()
  for (const child of elkResult?.children ?? []) {
    if (typeof child.x === 'number' && typeof child.y === 'number') {
      elkPosById.set(child.id, {
        x: Math.round(child.x),
        y: Math.round(child.y),
      })
    }
  }

  const rawPositions: Record<string, Point2D> = {}
  const pinnedIds = new Set<string>()
  const connectedBoxes: Box2D[] = []

  for (const table of connectedTables) {
    const size = sizeMap.get(table.id) ?? {
      width: LAYOUT_METRICS.DEFAULT_TABLE_WIDTH,
      height: estimateTableHeight(table.columns.length),
    }
    const pinned = !force ? pinnedPositions?.[table.id] : undefined
    let pos: Point2D
    if (isFinitePosition(pinned)) {
      pos = { x: Math.round(pinned.x), y: Math.round(pinned.y) }
      pinnedIds.add(table.id)
    } else {
      pos = elkPosById.get(table.id) ?? { x: table.x, y: table.y }
    }
    rawPositions[table.id] = pos
    connectedBoxes.push({
      x: pos.x,
      y: pos.y,
      width: size.width,
      height: size.height,
    })
  }

  const anchorBounds = unionBoxes(connectedBoxes)
  const unpinnedOrphanIds: string[] = []
  for (const orphan of orphanTables) {
    const pinned = !force ? pinnedPositions?.[orphan.id] : undefined
    if (isFinitePosition(pinned)) {
      rawPositions[orphan.id] = {
        x: Math.round(pinned.x),
        y: Math.round(pinned.y),
      }
      pinnedIds.add(orphan.id)
    } else {
      unpinnedOrphanIds.push(orphan.id)
    }
  }

  const orphanFlat = layoutOrphanTablesFlat(
    unpinnedOrphanIds,
    sizeMap,
    anchorBounds,
    orphanGap,
  )
  for (const [id, pos] of Object.entries(orphanFlat)) {
    rawPositions[id] = pos
  }

  const overlapBoxes: OverlapBox[] = [...connectedTables, ...orphanTables].map(
    (table) => {
      const size = sizeMap.get(table.id) ?? {
        width: LAYOUT_METRICS.DEFAULT_TABLE_WIDTH,
        height: estimateTableHeight(table.columns.length),
      }
      const pos = rawPositions[table.id] ?? { x: table.x, y: table.y }
      return {
        id: table.id,
        x: pos.x,
        y: pos.y,
        width: size.width,
        height: size.height,
      }
    },
  )

  const settled = settleOverlaps(overlapBoxes, {
    gap: Math.min(orphanGap, LAYOUT_METRICS.COLUMN_GAP),
    pinnedIds,
  })

  return {
    positions: settled.positions,
    overlapsResolved: settled.overlapsResolved,
  }
}
