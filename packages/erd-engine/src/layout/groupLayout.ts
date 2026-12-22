import { LAYOUT_METRICS } from '@crowfoot/schema'
import type { ElkExtendedEdge, ElkNode } from 'elkjs/lib/elk-api'
import type { Point2D } from '../types.ts'
import { settleOverlaps } from './settleOverlaps.ts'
import type {
  ElkRunner,
  LayoutPositions,
  OverlapBox,
  TableSize,
} from './types.ts'

export type GroupLayoutTable = {
  readonly id: string
  readonly width: number
  readonly height: number
}

export type GroupLayoutEdge = {
  readonly source: string
  readonly target: string
}

export type GroupLayoutSpec = {
  readonly id: string
  readonly tableNames: readonly string[]
}

export type ComputeGroupedLayoutInput = {
  readonly tables: readonly GroupLayoutTable[]
  readonly edges: readonly GroupLayoutEdge[]
  readonly groups: readonly GroupLayoutSpec[]
  readonly runElk: ElkRunner
  readonly tableGap?: number
  readonly groupGap?: number
}

export type ComputeGroupedLayoutResult = {
  readonly positions: LayoutPositions
  readonly elkUsed: boolean
  readonly overlapsResolved: number
}

type LocalBlock = {
  readonly positions: Record<string, Point2D>
  readonly width: number
  readonly height: number
  readonly elkUsed: boolean
  readonly overlapsResolved: number
}

type GroupBlock = {
  readonly id: string
  readonly index: number
  readonly memberIds: readonly string[]
  readonly localPositions: Record<string, Point2D>
  readonly outerWidth: number
  readonly outerHeight: number
}

type PlacedGroup = {
  readonly block: GroupBlock
  readonly x: number
  readonly y: number
}

const TARGET_ASPECT_RATIO = 1.6
const DEFAULT_GROUP_GAP = 80

const packMasonryCompact = (
  tableIds: readonly string[],
  sizeMap: ReadonlyMap<string, TableSize>,
  gap: number,
  targetRatio = 1.35,
): {
  readonly positions: Record<string, Point2D>
  readonly width: number
  readonly height: number
} => {
  if (tableIds.length === 0) return { positions: {}, width: 0, height: 0 }

  const maxCols = Math.min(4, tableIds.length)
  let best: {
    positions: Record<string, Point2D>
    width: number
    height: number
    score: number
  } | null = null

  for (let cols = 1; cols <= maxCols; cols++) {
    const colHeights = Array.from({ length: cols }, () => 0)
    const colWidths = Array.from({ length: cols }, () => 0)
    const colItems: string[][] = Array.from({ length: cols }, () => [])

    for (const id of tableIds) {
      let shortest = 0
      for (let c = 1; c < cols; c++) {
        if ((colHeights[c] ?? 0) < (colHeights[shortest] ?? 0)) shortest = c
      }
      const size = sizeMap.get(id) ?? {
        width: LAYOUT_METRICS.DEFAULT_TABLE_WIDTH,
        height: LAYOUT_METRICS.HEADER_HEIGHT,
      }
      colItems[shortest]?.push(id)
      colWidths[shortest] = Math.max(colWidths[shortest] ?? 0, size.width)
      colHeights[shortest] =
        (colHeights[shortest] ?? 0) +
        (colHeights[shortest] ? gap : 0) +
        size.height
    }

    const positions: Record<string, Point2D> = {}
    let curX = 0
    let maxH = 0
    for (let c = 0; c < cols; c++) {
      const items = colItems[c] ?? []
      if (items.length === 0) continue
      let curY = 0
      for (const id of items) {
        const size = sizeMap.get(id) ?? {
          width: LAYOUT_METRICS.DEFAULT_TABLE_WIDTH,
          height: LAYOUT_METRICS.HEADER_HEIGHT,
        }
        positions[id] = { x: Math.round(curX), y: Math.round(curY) }
        curY += size.height + gap
      }
      const colH = Math.max(0, curY - gap)
      if (colH > maxH) maxH = colH
      curX += (colWidths[c] ?? 0) + gap
    }

    const width = Math.max(0, curX - gap)
    const height = maxH
    const ratio = height > 0 ? width / height : 1
    // Slight preference for fewer columns when counts are tiny (e.g. 2 tables stacked)
    const ratioError = Math.abs(Math.log(Math.max(0.05, ratio / targetRatio)))
    const score = ratioError + (tableIds.length <= 2 && cols > 1 ? 0.45 : 0)

    if (!best || score < best.score) {
      best = { positions, width, height, score }
    }
  }

  return {
    positions: best?.positions ?? {},
    width: best?.width ?? 0,
    height: best?.height ?? 0,
  }
}

const normalizeLocalBlock = (
  rawPositions: Record<string, Point2D>,
  memberIds: readonly string[],
  sizeMap: ReadonlyMap<string, TableSize>,
  gap: number,
): {
  readonly positions: Record<string, Point2D>
  readonly width: number
  readonly height: number
  readonly overlapsResolved: number
} => {
  const boxes: OverlapBox[] = memberIds.map((id) => {
    const pos = rawPositions[id] ?? { x: 0, y: 0 }
    const size = sizeMap.get(id) ?? {
      width: LAYOUT_METRICS.DEFAULT_TABLE_WIDTH,
      height: LAYOUT_METRICS.HEADER_HEIGHT,
    }
    return { id, x: pos.x, y: pos.y, width: size.width, height: size.height }
  })

  const settled = settleOverlaps(boxes, { gap })
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY

  for (const id of memberIds) {
    const pos = settled.positions[id] ?? { x: 0, y: 0 }
    const size = sizeMap.get(id) ?? {
      width: LAYOUT_METRICS.DEFAULT_TABLE_WIDTH,
      height: LAYOUT_METRICS.HEADER_HEIGHT,
    }
    if (pos.x < minX) minX = pos.x
    if (pos.y < minY) minY = pos.y
    if (pos.x + size.width > maxX) maxX = pos.x + size.width
    if (pos.y + size.height > maxY) maxY = pos.y + size.height
  }

  if (!Number.isFinite(minX)) {
    return {
      positions: {},
      width: 0,
      height: 0,
      overlapsResolved: settled.overlapsResolved,
    }
  }

  const normalized: Record<string, Point2D> = {}
  for (const id of memberIds) {
    const pos = settled.positions[id] ?? { x: 0, y: 0 }
    normalized[id] = {
      x: Math.round(pos.x - minX),
      y: Math.round(pos.y - minY),
    }
  }

  return {
    positions: normalized,
    width: Math.round(maxX - minX),
    height: Math.round(maxY - minY),
    overlapsResolved: settled.overlapsResolved,
  }
}

const layoutTableSubset = async (
  memberIds: readonly string[],
  edges: readonly GroupLayoutEdge[],
  sizeMap: ReadonlyMap<string, TableSize>,
  runElk: ElkRunner,
  gap: number,
): Promise<LocalBlock> => {
  if (memberIds.length === 0) {
    return {
      positions: {},
      width: 0,
      height: 0,
      elkUsed: false,
      overlapsResolved: 0,
    }
  }

  if (memberIds.length === 1) {
    const onlyId = memberIds[0]!
    const size = sizeMap.get(onlyId) ?? {
      width: LAYOUT_METRICS.DEFAULT_TABLE_WIDTH,
      height: LAYOUT_METRICS.HEADER_HEIGHT,
    }
    return {
      positions: { [onlyId]: { x: 0, y: 0 } },
      width: size.width,
      height: size.height,
      elkUsed: false,
      overlapsResolved: 0,
    }
  }

  const memberSet = new Set(memberIds)
  const connectedIds = new Set<string>()
  const intraEdges: ElkExtendedEdge[] = []
  const seenEdges = new Set<string>()

  for (let i = 0; i < edges.length; i++) {
    const e = edges[i]
    if (!e || e.source === e.target) continue
    if (!memberSet.has(e.source) || !memberSet.has(e.target)) continue
    connectedIds.add(e.source)
    connectedIds.add(e.target)
    const key = `${e.source}->${e.target}`
    if (seenEdges.has(key)) continue
    seenEdges.add(key)
    intraEdges.push({
      id: `ge_${i}`,
      sources: [e.source],
      targets: [e.target],
    })
  }

  const intraConnected = memberIds.filter((id) => connectedIds.has(id))
  const intraOrphans = memberIds.filter((id) => !connectedIds.has(id))

  const rawPositions: Record<string, Point2D> = {}
  let elkUsed = false
  let connW = 0
  let connH = 0

  if (intraConnected.length > 0) {
    const graph: ElkNode = {
      id: 'group-sub',
      layoutOptions: {
        'elk.algorithm': 'layered',
        'elk.direction': 'RIGHT',
        'elk.aspectRatio': '1.6',
        'elk.spacing.nodeNode': String(gap),
        'elk.layered.spacing.nodeNodeBetweenLayers': String(gap * 2),
        'elk.layered.spacing.edgeNodeBetweenLayers': String(gap),
        'elk.spacing.componentComponent': String(Math.round(gap * 1.5)),
        'elk.separateConnectedComponents': 'true',
        'elk.layered.crossingMinimization.strategy': 'LAYER_SWEEP',
        'elk.layered.mergeEdges': 'true',
      },
      children: intraConnected.map((id) => {
        const size = sizeMap.get(id) ?? {
          width: LAYOUT_METRICS.DEFAULT_TABLE_WIDTH,
          height: LAYOUT_METRICS.HEADER_HEIGHT,
        }
        return { id, width: size.width, height: size.height }
      }),
      edges: intraEdges,
    }

    const laid = await runElk(graph)
    elkUsed = true

    let minX = Number.POSITIVE_INFINITY
    let minY = Number.POSITIVE_INFINITY
    let maxX = Number.NEGATIVE_INFINITY
    let maxY = Number.NEGATIVE_INFINITY

    for (const child of laid.children ?? []) {
      const x = Math.round(child.x ?? 0)
      const y = Math.round(child.y ?? 0)
      rawPositions[child.id] = { x, y }
      const size = sizeMap.get(child.id)
      if (x < minX) minX = x
      if (y < minY) minY = y
      if (x + (size?.width ?? 0) > maxX) maxX = x + (size?.width ?? 0)
      if (y + (size?.height ?? 0) > maxY) maxY = y + (size?.height ?? 0)
    }

    if (Number.isFinite(minX)) {
      for (const id of intraConnected) {
        const pos = rawPositions[id]
        if (pos) {
          rawPositions[id] = { x: pos.x - minX, y: pos.y - minY }
        }
      }
      connW = maxX - minX
      connH = maxY - minY
    }
  }

  if (intraOrphans.length > 0) {
    const packed = packMasonryCompact(intraOrphans, sizeMap, gap)
    let offsetX = 0
    let offsetY = 0
    if (intraConnected.length > 0) {
      const rightW = connW + gap + packed.width
      const rightH = Math.max(connH, packed.height)
      const belowW = Math.max(connW, packed.width)
      const belowH = connH + gap + packed.height

      const rightErr = Math.abs(
        Math.log(Math.max(0.05, rightW / Math.max(1, rightH) / 1.5)),
      )
      const belowErr = Math.abs(
        Math.log(Math.max(0.05, belowW / Math.max(1, belowH) / 1.5)),
      )

      if (rightErr <= belowErr) {
        offsetX = connW + gap
      } else {
        offsetY = connH + gap
      }
    }

    for (const [id, pos] of Object.entries(packed.positions)) {
      rawPositions[id] = {
        x: Math.round(pos.x + offsetX),
        y: Math.round(pos.y + offsetY),
      }
    }
  }

  const normalized = normalizeLocalBlock(rawPositions, memberIds, sizeMap, gap)
  return {
    positions: normalized.positions,
    width: normalized.width,
    height: normalized.height,
    elkUsed,
    overlapsResolved: normalized.overlapsResolved,
  }
}

const orderGroupsByAffinity = (
  blocks: readonly GroupBlock[],
  affinity: ReadonlyMap<string, ReadonlyMap<string, number>>,
): GroupBlock[] => {
  if (blocks.length <= 1) return [...blocks]

  const totalWeight = new Map<string, number>()
  for (const b of blocks) {
    let sum = 0
    for (const w of affinity.get(b.id)?.values() ?? []) sum += w
    totalWeight.set(b.id, sum)
  }

  const remaining = new Set(blocks.map((b) => b.id))
  const byId = new Map(blocks.map((b) => [b.id, b]))
  const ordered: GroupBlock[] = []

  // Seed with the group having the highest inter-group FK weight
  // (ties broken by input order when weights are 0, or member count desc when connected)
  let first = blocks[0]!
  for (const b of blocks) {
    const bw = totalWeight.get(b.id) ?? 0
    const fw = totalWeight.get(first.id) ?? 0
    if (
      bw > fw ||
      (bw === fw && bw > 0 && b.memberIds.length > first.memberIds.length)
    ) {
      first = b
    }
  }

  ordered.push(first)
  remaining.delete(first.id)

  while (remaining.size > 0) {
    let nextBlock: GroupBlock | null = null
    let bestAff = -1
    let bestDeg = -1

    for (const id of remaining) {
      const candidate = byId.get(id)!
      let aff = 0
      const neighbors = affinity.get(id)
      if (neighbors) {
        for (const placed of ordered) {
          aff += neighbors.get(placed.id) ?? 0
        }
      }
      const deg = totalWeight.get(id) ?? 0

      if (
        !nextBlock ||
        aff > bestAff ||
        (aff === bestAff && deg > bestDeg) ||
        (aff === bestAff &&
          deg === bestDeg &&
          candidate.index < nextBlock.index)
      ) {
        nextBlock = candidate
        bestAff = aff
        bestDeg = deg
      }
    }

    if (!nextBlock) break
    ordered.push(nextBlock)
    remaining.delete(nextBlock.id)
  }

  return ordered
}

const overlapsAnyPlaced = (
  x: number,
  y: number,
  w: number,
  h: number,
  placed: readonly PlacedGroup[],
  gap: number,
): boolean => {
  const eps = 0.5
  for (const p of placed) {
    if (
      x < p.x + p.block.outerWidth + gap - eps &&
      x + w + gap - eps > p.x &&
      y < p.y + p.block.outerHeight + gap - eps &&
      y + h + gap - eps > p.y
    ) {
      return true
    }
  }
  return false
}

const packGroupsByAffinity = (
  ordered: readonly GroupBlock[],
  affinity: ReadonlyMap<string, ReadonlyMap<string, number>>,
  gap: number,
): PlacedGroup[] => {
  if (ordered.length === 0) return []

  const first = ordered[0]!
  const placed: PlacedGroup[] = [{ block: first, x: 0, y: 0 }]

  let gMinX = 0
  let gMinY = 0
  let gMaxX = first.outerWidth
  let gMaxY = first.outerHeight

  for (let i = 1; i < ordered.length; i++) {
    const block = ordered[i]!
    const w = block.outerWidth
    const h = block.outerHeight

    const candidates: Point2D[] = []
    for (const p of placed) {
      const pw = p.block.outerWidth
      const ph = p.block.outerHeight

      // Right of p
      const rx = Math.round(p.x + pw + gap)
      candidates.push(
        { x: rx, y: p.y },
        { x: rx, y: Math.round(p.y + ph - h) },
        { x: rx, y: Math.round(p.y + (ph - h) * 0.5) },
      )
      // Left of p
      const lx = Math.round(p.x - w - gap)
      candidates.push(
        { x: lx, y: p.y },
        { x: lx, y: Math.round(p.y + ph - h) },
        { x: lx, y: Math.round(p.y + (ph - h) * 0.5) },
      )
      // Below p
      const by = Math.round(p.y + ph + gap)
      candidates.push(
        { x: p.x, y: by },
        { x: Math.round(p.x + pw - w), y: by },
        { x: Math.round(p.x + (pw - w) * 0.5), y: by },
      )
      // Above p
      const ay = Math.round(p.y - h - gap)
      candidates.push(
        { x: p.x, y: ay },
        { x: Math.round(p.x + pw - w), y: ay },
        { x: Math.round(p.x + (pw - w) * 0.5), y: ay },
      )
    }

    // Guaranteed valid global-edge fallbacks
    candidates.push(
      { x: Math.round(gMaxX + gap), y: gMinY },
      { x: gMinX, y: Math.round(gMaxY + gap) },
    )

    const neighbors = affinity.get(block.id)
    let totalNeighborWeight = 0
    if (neighbors) {
      for (const p of placed) {
        totalNeighborWeight += neighbors.get(p.block.id) ?? 0
      }
    }

    let bestPos: Point2D | null = null
    let bestScore = Number.POSITIVE_INFINITY

    for (const cand of candidates) {
      if (overlapsAnyPlaced(cand.x, cand.y, w, h, placed, gap)) continue

      const nMinX = Math.min(gMinX, cand.x)
      const nMinY = Math.min(gMinY, cand.y)
      const nMaxX = Math.max(gMaxX, cand.x + w)
      const nMaxY = Math.max(gMaxY, cand.y + h)
      const bw = nMaxX - nMinX
      const bh = nMaxY - nMinY

      const perimeterScore = bw + bh * TARGET_ASPECT_RATIO
      const aspectPenalty = Math.abs(bw - bh * TARGET_ASPECT_RATIO) * 0.35

      let edgeScore = 0
      if (neighbors && totalNeighborWeight > 0) {
        const cx = cand.x + w * 0.5
        const cy = cand.y + h * 0.5
        let weightedDist = 0
        for (const p of placed) {
          const weight = neighbors.get(p.block.id) ?? 0
          if (weight <= 0) continue
          const pcx = p.x + p.block.outerWidth * 0.5
          const pcy = p.y + p.block.outerHeight * 0.5
          weightedDist += weight * Math.hypot(cx - pcx, cy - pcy)
        }
        edgeScore = (weightedDist / totalNeighborWeight) * 0.9
      }

      // Slight tie-breaker favoring right/down growth for natural reading order
      const directionTieBreak =
        (cand.x < gMinX ? 12 : 0) + (cand.y < gMinY ? 12 : 0)

      const score =
        perimeterScore + aspectPenalty + edgeScore + directionTieBreak
      if (score < bestScore) {
        bestScore = score
        bestPos = cand
      }
    }

    const chosen = bestPos ?? { x: Math.round(gMaxX + gap), y: gMinY }
    placed.push({ block, x: chosen.x, y: chosen.y })

    if (chosen.x < gMinX) gMinX = chosen.x
    if (chosen.y < gMinY) gMinY = chosen.y
    if (chosen.x + w > gMaxX) gMaxX = chosen.x + w
    if (chosen.y + h > gMaxY) gMaxY = chosen.y + h
  }

  // Shift so top-left of all outer group boxes starts at (0, 0)
  return placed.map((p) => ({
    block: p.block,
    x: Math.round(p.x - gMinX),
    y: Math.round(p.y - gMinY),
  }))
}

/**
 * Group-aware hierarchical layout shared by CLI `erd arrange` and viewer
 * auto-layout (`computeAutoLayoutWorker`).
 *
 * - Lays out each group's internal tables (intra-group ELK + compact masonry).
 * - Packs group outer boxes (including `GROUP_PADDING`, `GROUP_HEADER_HEIGHT`,
 *   and `GROUP_HEADER_OFFSET_Y` from `LAYOUT_METRICS`) by inter-group FK
 *   affinity with balanced aspect ratio and zero overlaps.
 * - Places any ungrouped tables in a clean region outside all group boxes.
 */
export const computeGroupedLayout = async (
  input: ComputeGroupedLayoutInput,
): Promise<ComputeGroupedLayoutResult> => {
  const tableGap = input.tableGap ?? LAYOUT_METRICS.STACK_GAP
  const groupGap = input.groupGap ?? DEFAULT_GROUP_GAP
  const pad = LAYOUT_METRICS.GROUP_PADDING
  const headerTop =
    LAYOUT_METRICS.GROUP_HEADER_HEIGHT + LAYOUT_METRICS.GROUP_HEADER_OFFSET_Y

  const sizeMap = new Map<string, TableSize>()
  const tableIds: string[] = []
  for (const t of input.tables) {
    sizeMap.set(t.id, { width: t.width, height: t.height })
    tableIds.push(t.id)
  }

  // Normalize group ownership (first group wins for any duplicate membership)
  const ownerByTable = new Map<string, string>()
  const normalizedGroups: { id: string; memberIds: string[] }[] = []
  for (const group of input.groups) {
    const memberIds: string[] = []
    for (const name of group.tableNames) {
      if (!sizeMap.has(name) || ownerByTable.has(name)) continue
      ownerByTable.set(name, group.id)
      memberIds.push(name)
    }
    if (memberIds.length > 0) {
      normalizedGroups.push({ id: group.id, memberIds })
    }
  }

  const ungroupedIds = tableIds.filter((id) => !ownerByTable.has(id))

  let elkUsed = false
  let overlapsResolved = 0
  const groupBlocks: GroupBlock[] = []

  for (let idx = 0; idx < normalizedGroups.length; idx++) {
    const g = normalizedGroups[idx]!
    const local = await layoutTableSubset(
      g.memberIds,
      input.edges,
      sizeMap,
      input.runElk,
      tableGap,
    )
    if (local.elkUsed) elkUsed = true
    overlapsResolved += local.overlapsResolved

    groupBlocks.push({
      id: g.id,
      index: idx,
      memberIds: g.memberIds,
      localPositions: local.positions,
      outerWidth: local.width + pad * 2,
      outerHeight: local.height + pad * 2 + headerTop,
    })
  }

  // Build inter-group undirected FK affinity weights
  const affinity = new Map<string, Map<string, number>>()
  const addAffinity = (a: string, b: string) => {
    let mapA = affinity.get(a)
    if (!mapA) {
      mapA = new Map()
      affinity.set(a, mapA)
    }
    mapA.set(b, (mapA.get(b) ?? 0) + 1)
  }

  for (const e of input.edges) {
    const gA = ownerByTable.get(e.source)
    const gB = ownerByTable.get(e.target)
    if (gA && gB && gA !== gB) {
      addAffinity(gA, gB)
      addAffinity(gB, gA)
    }
  }

  const ordered = orderGroupsByAffinity(groupBlocks, affinity)
  const placedGroups = packGroupsByAffinity(ordered, affinity, groupGap)

  const positions: Record<string, Point2D> = {}
  let groupsMaxX = 0
  let groupsMaxY = 0

  for (const p of placedGroups) {
    const innerOriginX = p.x + pad
    const innerOriginY = p.y + headerTop + pad
    for (const id of p.block.memberIds) {
      const localPos = p.block.localPositions[id] ?? { x: 0, y: 0 }
      positions[id] = {
        x: Math.round(innerOriginX + localPos.x),
        y: Math.round(innerOriginY + localPos.y),
      }
    }
    if (p.x + p.block.outerWidth > groupsMaxX) {
      groupsMaxX = p.x + p.block.outerWidth
    }
    if (p.y + p.block.outerHeight > groupsMaxY) {
      groupsMaxY = p.y + p.block.outerHeight
    }
  }

  // Place ungrouped tables cleanly outside the groups bounding box
  if (ungroupedIds.length > 0) {
    const ungroupedBlock = await layoutTableSubset(
      ungroupedIds,
      input.edges,
      sizeMap,
      input.runElk,
      tableGap,
    )
    if (ungroupedBlock.elkUsed) elkUsed = true
    overlapsResolved += ungroupedBlock.overlapsResolved

    let offsetX = 0
    let offsetY = 0
    if (placedGroups.length > 0) {
      const rightW = groupsMaxX + groupGap + ungroupedBlock.width
      const rightH = Math.max(groupsMaxY, ungroupedBlock.height)
      const belowW = Math.max(groupsMaxX, ungroupedBlock.width)
      const belowH = groupsMaxY + groupGap + ungroupedBlock.height

      const rightErr = Math.abs(
        Math.log(
          Math.max(0.05, rightW / Math.max(1, rightH) / TARGET_ASPECT_RATIO),
        ),
      )
      const belowErr = Math.abs(
        Math.log(
          Math.max(0.05, belowW / Math.max(1, belowH) / TARGET_ASPECT_RATIO),
        ),
      )

      if (rightErr <= belowErr) {
        offsetX = groupsMaxX + groupGap
        offsetY = headerTop + pad
      } else {
        offsetX = pad
        offsetY = groupsMaxY + groupGap
      }
    }

    for (const id of ungroupedIds) {
      const localPos = ungroupedBlock.positions[id] ?? { x: 0, y: 0 }
      positions[id] = {
        x: Math.round(offsetX + localPos.x),
        y: Math.round(offsetY + localPos.y),
      }
    }
  }

  return { positions, elkUsed, overlapsResolved }
}
