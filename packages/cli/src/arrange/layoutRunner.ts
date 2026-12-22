import { computeGroupedLayout } from '@crowfoot/erd-engine'
import {
  extractRelationships,
  type GroupsDocument,
  LAYOUT_METRICS,
  type LayoutDocument,
  type LayoutEntry,
  type Schema,
} from '@crowfoot/schema'
import ELK, { type ElkNode } from 'elkjs/lib/elk.bundled.js'
import {
  computeTableDimensions,
  findTableOverlaps,
  type TableRect,
} from './geometry.ts'

const elk = new ELK()

const ELK_OPTIONS: Record<string, string> = {
  'elk.algorithm': 'layered',
  'elk.direction': 'RIGHT',
  'elk.layered.spacing.baseValue': String(LAYOUT_METRICS.STACK_GAP),
  'elk.spacing.nodeNode': String(LAYOUT_METRICS.STACK_GAP),
  'elk.spacing.componentComponent': '90',
  'elk.layered.spacing.edgeNodeBetweenLayers': '100',
  'elk.layered.crossingMinimization.strategy': 'LAYER_SWEEP',
  'elk.layered.mergeEdges': 'true',
}

const packOrphanTables = (
  orphanNames: readonly string[],
  dimsByName: ReadonlyMap<
    string,
    { readonly width: number; readonly height: number }
  >,
  startX: number,
  startY: number,
): Record<string, { x: number; y: number }> => {
  const placed: Record<string, { x: number; y: number }> = {}
  if (orphanNames.length === 0) return placed

  const cols = Math.min(
    4,
    Math.max(1, Math.ceil(Math.sqrt(orphanNames.length))),
  )
  const colWidth = LAYOUT_METRICS.MAX_TABLE_WIDTH + LAYOUT_METRICS.COLUMN_GAP
  const nextY = Array.from({ length: cols }, () => startY)

  for (const name of orphanNames) {
    let shortest = 0
    for (let c = 1; c < cols; c++) {
      if ((nextY[c] ?? 0) < (nextY[shortest] ?? 0)) shortest = c
    }
    const dim = dimsByName.get(name) ?? {
      width: LAYOUT_METRICS.DEFAULT_TABLE_WIDTH,
      height: LAYOUT_METRICS.HEADER_HEIGHT,
    }
    placed[name] = {
      x: Math.round(startX + shortest * colWidth),
      y: Math.round(nextY[shortest] ?? startY),
    }
    nextY[shortest] =
      (nextY[shortest] ?? startY) + dim.height + LAYOUT_METRICS.STACK_GAP
  }

  return placed
}

const resolveAnyRemainingOverlaps = (
  positions: Record<string, { x: number; y: number }>,
  dimsByName: ReadonlyMap<
    string,
    { readonly width: number; readonly height: number }
  >,
): void => {
  const gap = LAYOUT_METRICS.STACK_GAP
  for (let pass = 0; pass < 32; pass++) {
    const rects: TableRect[] = []
    for (const [id, pos] of Object.entries(positions)) {
      const dim = dimsByName.get(id)
      if (!dim) continue
      rects.push({
        id,
        x: pos.x,
        y: pos.y,
        width: dim.width,
        height: dim.height,
      })
    }
    const overlaps = findTableOverlaps(rects)
    if (overlaps.length === 0) return

    for (const pair of overlaps) {
      const posA = positions[pair.a]
      const posB = positions[pair.b]
      const dimA = dimsByName.get(pair.a)
      if (!posA || !posB || !dimA) continue
      posB.y = Math.round(posA.y + dimA.height + gap)
    }
  }
}

export const computeArrangedLayout = async (
  schema: Schema,
  existingLayout: LayoutDocument = {},
  groups: GroupsDocument = [],
): Promise<{
  readonly layout: LayoutDocument
  readonly connectedCount: number
  readonly orphanCount: number
  readonly elapsedMs: number
}> => {
  const start = performance.now()
  const tableNames = Object.keys(schema.tables).sort()
  const relationships = extractRelationships(schema)

  const dimsByName = new Map<
    string,
    { readonly width: number; readonly height: number }
  >()
  for (const name of tableNames) {
    const table = schema.tables[name]
    if (table) dimsByName.set(name, computeTableDimensions(table))
  }

  const connectedSet = new Set<string>()
  for (const rel of relationships) {
    if (schema.tables[rel.sourceTable] && schema.tables[rel.targetTable]) {
      connectedSet.add(rel.sourceTable)
      connectedSet.add(rel.targetTable)
    }
  }

  const connectedNames = tableNames.filter((n) => connectedSet.has(n))
  const orphanNames = tableNames.filter((n) => !connectedSet.has(n))

  const hasActiveGroups = groups.some((g) =>
    g.tableNames.some((n) => dimsByName.has(n)),
  )

  const rawPositions: Record<string, { x: number; y: number }> = {}

  if (hasActiveGroups) {
    const grouped = await computeGroupedLayout({
      tables: tableNames.map((name) => {
        const dim = dimsByName.get(name)!
        return { id: name, width: dim.width, height: dim.height }
      }),
      edges: relationships
        .filter(
          (r) => dimsByName.has(r.sourceTable) && dimsByName.has(r.targetTable),
        )
        .map((r) => ({ source: r.sourceTable, target: r.targetTable })),
      groups,
      runElk: (graph) => elk.layout(graph),
    })
    for (const [id, pos] of Object.entries(grouped.positions)) {
      rawPositions[id] = { x: pos.x, y: pos.y }
    }
  } else {
    let maxRight = 0

    if (connectedNames.length > 0) {
      const graph: ElkNode = {
        id: 'root',
        layoutOptions: ELK_OPTIONS,
        children: connectedNames.map((name) => {
          const dim = dimsByName.get(name)!
          return { id: name, width: dim.width, height: dim.height }
        }),
        edges: relationships
          .filter(
            (r) =>
              connectedSet.has(r.sourceTable) &&
              connectedSet.has(r.targetTable),
          )
          .map((r, i) => ({
            id: `e_${i}_${r.id}`,
            sources: [r.sourceTable],
            targets: [r.targetTable],
          })),
      }

      const laid = await elk.layout(graph)
      for (const child of laid.children ?? []) {
        const x = Math.round(child.x ?? 0)
        const y = Math.round(child.y ?? 0)
        rawPositions[child.id] = { x, y }
        const dim = dimsByName.get(child.id)
        const right = x + (dim?.width ?? 0)
        if (right > maxRight) maxRight = right
      }
    }

    // Flat-world orphan area placed cleanly to the right of connected tables
    const orphanStartX = connectedNames.length > 0 ? maxRight + 160 : 0
    const orphanPlaced = packOrphanTables(
      orphanNames,
      dimsByName,
      orphanStartX,
      0,
    )
    Object.assign(rawPositions, orphanPlaced)

    resolveAnyRemainingOverlaps(rawPositions, dimsByName)
  }

  // Preserve existing tint colors from layout.json
  const layout: Record<string, LayoutEntry> = {}
  for (const name of tableNames) {
    const pos = rawPositions[name]
    if (!pos) continue
    const color = existingLayout[name]?.color
    layout[name] = color
      ? { x: pos.x, y: pos.y, color }
      : { x: pos.x, y: pos.y }
  }

  return {
    layout,
    connectedCount: connectedNames.length,
    orphanCount: orphanNames.length,
    elapsedMs: Math.round(performance.now() - start),
  }
}
