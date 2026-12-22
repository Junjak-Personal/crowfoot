import { computeLabelCounterScale } from './camera.ts'
import {
  GEOMETRY_CONSTANTS,
  getColumnPortPosition,
  resolveRelationEndpoints,
  unionBoxes,
} from './geometry.ts'
import { getMemoHandleRects } from './interaction/memoHandles.ts'
import { drawCrowfootMarker, type MarkerKind } from './markers.ts'
import { DEFAULT_THEME, type ErdTheme, withAlpha } from './theme.ts'
import type {
  Box2D,
  ConnectingState,
  DiffDisplayMode,
  ErdCamera,
  ErdColumn,
  ErdGroup,
  ErdMemo,
  ErdRelation,
  ErdTable,
  GroupMetrics,
  GroupPreviewState,
  LodTier,
  Point2D,
  PortEndpoints,
  SelectionState,
  TableMetrics,
} from './types.ts'

export type CanvasContext =
  | CanvasRenderingContext2D
  | OffscreenCanvasRenderingContext2D

export type BezierCurve = {
  readonly p0: Point2D
  readonly p1: Point2D
  readonly p2: Point2D
  readonly p3: Point2D
  readonly endpoints: PortEndpoints
}

export type CachedEdgePath = {
  readonly relation: ErdRelation
  readonly curve: BezierCurve
  readonly path: Path2D | null
}

export type RenderSceneInput = {
  readonly width: number
  readonly height: number
  readonly dpr: number
  readonly camera: ErdCamera
  readonly lodTier: LodTier
  readonly diffMode: DiffDisplayMode
  readonly tables: readonly ErdTable[]
  readonly visibleTableIds: ReadonlySet<string>
  readonly visibleRelations: readonly ErdRelation[]
  readonly groups: readonly ErdGroup[]
  readonly groupMetricsById: ReadonlyMap<string, GroupMetrics>
  readonly tableMetricsById: ReadonlyMap<string, TableMetrics>
  readonly tablesById: ReadonlyMap<string, ErdTable>
  readonly groupedTableIds: ReadonlySet<string>
  readonly memos: readonly ErdMemo[]
  readonly highlightedTableIds: ReadonlySet<string>
  readonly highlightedRelationIds: ReadonlySet<string>
  readonly hoveredTableId: string | null
  readonly activeTableId: string | null
  readonly selection: SelectionState
  readonly marqueeWorld: Box2D | null
  readonly editMode?: boolean
  readonly editingMemoId?: string | null
  readonly groupPreview?: GroupPreviewState
  readonly connecting?: ConnectingState
  readonly preferVectorTables: boolean
  readonly animationTimeMs: number
}

const MARKER_INSET = 18

export const buildBezierCurve = (endpoints: PortEndpoints): BezierCurve => {
  const sDir = endpoints.sourceSide === 'right' ? 1 : -1
  const tDir = endpoints.targetSide === 'right' ? 1 : -1

  const p0: Point2D = {
    x: endpoints.source.x + sDir * MARKER_INSET,
    y: endpoints.source.y,
  }
  const p3: Point2D = {
    x: endpoints.target.x + tDir * MARKER_INSET,
    y: endpoints.target.y,
  }

  const dx = Math.abs(p3.x - p0.x)
  const controlOffset = Math.max(44, Math.min(180, dx * 0.48))

  const p1: Point2D = { x: p0.x + sDir * controlOffset, y: p0.y }
  const p2: Point2D = { x: p3.x + tDir * controlOffset, y: p3.y }

  return { p0, p1, p2, p3, endpoints }
}

export const sampleCubicBezier = (curve: BezierCurve, t: number): Point2D => {
  const u = 1 - t
  const uu = u * u
  const uuu = uu * u
  const tt = t * t
  const ttt = tt * t

  return {
    x:
      uuu * curve.p0.x +
      3 * uu * t * curve.p1.x +
      3 * u * tt * curve.p2.x +
      ttt * curve.p3.x,
    y:
      uuu * curve.p0.y +
      3 * uu * t * curve.p1.y +
      3 * u * tt * curve.p2.y +
      ttt * curve.p3.y,
  }
}

const traceRoundedRect = (
  ctx: CanvasContext,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void => {
  const radius = Math.min(r, w * 0.5, h * 0.5)
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.lineTo(x + w - radius, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius)
  ctx.lineTo(x + w, y + h - radius)
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h)
  ctx.lineTo(x + radius, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius)
  ctx.lineTo(x, y + radius)
  ctx.quadraticCurveTo(x, y, x + radius, y)
  ctx.closePath()
}

export const getCollapsedTableBox = (
  metrics: TableMetrics,
  zoom: number,
): Box2D => {
  const scale = computeLabelCounterScale(zoom)
  const height = Math.min(
    metrics.box.height,
    Math.round(GEOMETRY_CONSTANTS.HEADER_HEIGHT * scale * 0.88),
  )
  return {
    x: metrics.box.x,
    y: metrics.box.y,
    width: metrics.box.width,
    height,
  }
}

export const wrapCollapsedTableName = (
  ctx: CanvasContext,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] => {
  if (maxWidth <= 8 || maxLines <= 0) return []
  if (ctx.measureText(text).width <= maxWidth) return [text]
  if (maxLines === 1) return [truncateText(ctx, text, maxWidth)]

  let low = 1
  let high = text.length
  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    if (ctx.measureText(text.slice(0, mid)).width <= maxWidth) {
      low = mid
    } else {
      high = mid - 1
    }
  }
  const maxFit = Math.max(1, low)

  const isBreakChar = (ch: string | undefined): boolean =>
    ch === '_' || ch === '.' || ch === '-' || ch === '/' || ch === ' '

  let breakIdx = maxFit
  if (!isBreakChar(text[maxFit])) {
    for (let i = maxFit - 1; i >= 1; i--) {
      if (isBreakChar(text[i])) {
        breakIdx = i + 1
        break
      }
    }
  }

  const line1 = text.slice(0, breakIdx)
  const rest = text.slice(breakIdx)
  if (!rest) return [line1]
  return [line1, truncateText(ctx, rest, maxWidth)]
}

const truncateText = (
  ctx: CanvasContext,
  text: string,
  maxWidth: number,
): string => {
  if (maxWidth <= 8) return ''
  if (ctx.measureText(text).width <= maxWidth) return text

  let low = 0
  let high = text.length
  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    if (ctx.measureText(`${text.slice(0, mid)}…`).width <= maxWidth) {
      low = mid
    } else {
      high = mid - 1
    }
  }
  return low <= 0 ? '…' : `${text.slice(0, low)}…`
}

const drawColumnIcon = (
  ctx: CanvasContext,
  col: ErdColumn,
  cx: number,
  cy: number,
  theme: ErdTheme,
): void => {
  ctx.save()
  if (col.isPrimaryKey) {
    ctx.strokeStyle = theme.pkAccent
    ctx.fillStyle = theme.pkAccent
    ctx.lineWidth = 1.4
    ctx.beginPath()
    ctx.arc(cx - 2.5, cy, 2.7, 0, Math.PI * 2)
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(cx + 0.2, cy)
    ctx.lineTo(cx + 5.5, cy)
    ctx.moveTo(cx + 3.5, cy)
    ctx.lineTo(cx + 3.5, cy + 2.4)
    ctx.stroke()
  } else if (col.isForeignKey) {
    ctx.strokeStyle = theme.fkAccent
    ctx.lineWidth = 1.4
    ctx.beginPath()
    ctx.arc(cx - 2, cy, 2.4, Math.PI * 0.5, Math.PI * 1.5)
    ctx.arc(cx + 2, cy, 2.4, -Math.PI * 0.5, Math.PI * 0.5)
    ctx.stroke()
  } else {
    ctx.beginPath()
    ctx.moveTo(cx, cy - 3.6)
    ctx.lineTo(cx + 3.6, cy)
    ctx.lineTo(cx, cy + 3.6)
    ctx.lineTo(cx - 3.6, cy)
    ctx.closePath()
    if (col.notNull) {
      ctx.fillStyle = theme.textMuted
      ctx.fill()
    } else {
      ctx.strokeStyle = theme.nullableIcon
      ctx.lineWidth = 1.2
      ctx.stroke()
    }
  }
  ctx.restore()
}

const markerKindsFor = (
  cardinality: ErdRelation['cardinality'],
): { readonly source: MarkerKind; readonly target: MarkerKind } => {
  switch (cardinality) {
    case 'ONE_TO_ONE':
      return { source: 'one', target: 'zero-or-one' }
    case 'ONE_TO_MANY':
      return { source: 'one', target: 'zero-or-many' }
    case 'MANY_TO_ONE':
      return { source: 'zero-or-many', target: 'one' }
  }
}

type TableCacheEntry = {
  readonly bitmap: OffscreenCanvas
  readonly scale: number
  readonly diffKey: string
}

export class Canvas2DRenderer {
  readonly theme: ErdTheme
  private readonly tableBitmapCache = new Map<string, TableCacheEntry>()
  private readonly edgePathCache = new Map<string, CachedEdgePath>()
  private edgeCacheCollapsed: boolean | null = null

  constructor(theme: ErdTheme = DEFAULT_THEME) {
    this.theme = theme
  }

  invalidateTableCache(tableId?: string): void {
    if (tableId) {
      this.tableBitmapCache.delete(tableId)
    } else {
      this.tableBitmapCache.clear()
    }
  }

  invalidateEdgeCache(relationId?: string): void {
    if (relationId) {
      this.edgePathCache.delete(relationId)
    } else {
      this.edgePathCache.clear()
    }
  }

  renderScene(ctx: CanvasContext, input: RenderSceneInput): void {
    const { width, height, dpr, camera, lodTier } = input

    ctx.save()
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.fillStyle = this.theme.background
    ctx.fillRect(0, 0, width, height)

    if (lodTier !== 'group-only') {
      this.drawDotGrid(ctx, width, height, camera)
    }

    ctx.translate(camera.x, camera.y)
    ctx.scale(camera.zoom, camera.zoom)

    // 1. Group backdrops
    this.drawGroupBackdrops(ctx, input)

    // 2. Inactive relationship edges (hidden at group-only tier)
    if (lodTier !== 'group-only') {
      this.drawEdges(ctx, input, false)
    }

    // 3. Tables (full card or zoomed-out table-name chip)
    this.drawTables(ctx, input)

    // 4. Group header labels ALWAYS painted above edges and tables
    this.drawGroupHeaders(ctx, input)

    // 5. Memos
    this.drawMemos(ctx, input)

    ctx.restore()
  }

  renderOverlay(ctx: CanvasContext, input: RenderSceneInput): void {
    const { width, height, dpr, camera, lodTier } = input

    ctx.save()
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, width, height)

    const hasHighlights =
      input.highlightedRelationIds.size > 0 ||
      input.highlightedTableIds.size > 0 ||
      input.selection.kind !== 'none' ||
      input.marqueeWorld !== null ||
      input.groupPreview != null ||
      input.connecting != null

    if (!hasHighlights) {
      ctx.restore()
      return
    }

    ctx.translate(camera.x, camera.y)
    ctx.scale(camera.zoom, camera.zoom)

    // Group membership preview dashed box (when hovering "Add to Group" in SelectionHud)
    if (input.groupPreview && input.groupPreview.tableIds.length > 0) {
      const boxes: Box2D[] = []
      for (const id of input.groupPreview.tableIds) {
        const m = input.tableMetricsById.get(id)
        if (m) boxes.push(m.box)
      }
      const union = unionBoxes(boxes)
      if (union) {
        const pad = GEOMETRY_CONSTANTS.GROUP_PADDING
        const tintHex = input.groupPreview.color
          ? this.theme.tints[input.groupPreview.color]
          : this.theme.tableBorderSelected
        const px = union.x - pad
        const py = union.y - pad
        const pw = union.width + pad * 2
        const ph = union.height + pad * 2

        ctx.save()
        ctx.fillStyle = withAlpha(tintHex, 0.14)
        ctx.strokeStyle = tintHex
        ctx.lineWidth = 2 / Math.max(0.3, camera.zoom)
        ctx.setLineDash([
          8 / Math.max(0.3, camera.zoom),
          5 / Math.max(0.3, camera.zoom),
        ])
        traceRoundedRect(ctx, px, py, pw, ph, 12)
        ctx.fill()
        ctx.stroke()
        ctx.restore()
      }
    }

    // Highlighted 1-hop edges + animated Canvas particles
    if (lodTier !== 'group-only' && input.highlightedRelationIds.size > 0) {
      this.drawEdges(ctx, input, true)
    }

    // Table highlight & selection outlines
    for (const tableId of input.visibleTableIds) {
      const table = input.tablesById.get(tableId)
      const metrics = input.tableMetricsById.get(tableId)
      if (!table || !metrics) continue
      if (lodTier === 'group-only' && input.groupedTableIds.has(tableId)) {
        continue
      }

      const isActive = input.activeTableId === tableId
      const isHovered = input.hoveredTableId === tableId
      const isHighlighted = input.highlightedTableIds.has(tableId)
      const isSelected =
        input.selection.kind === 'nodes' && input.selection.ids.has(tableId)

      if (!isActive && !isHovered && !isHighlighted && !isSelected) continue

      const box =
        lodTier !== 'full'
          ? getCollapsedTableBox(metrics, camera.zoom)
          : metrics.box

      ctx.save()
      const strokeWidth =
        (isActive || isSelected ? 2.5 : 1.75) / Math.min(1, camera.zoom * 1.4)
      ctx.lineWidth = strokeWidth
      ctx.strokeStyle = isSelected
        ? this.theme.tableBorderSelected
        : isActive
          ? this.theme.tableBorderActive
          : this.theme.tableBorderHighlight
      traceRoundedRect(
        ctx,
        box.x - 1,
        box.y - 1,
        box.width + 2,
        box.height + 2,
        8,
      )
      ctx.stroke()
      ctx.restore()
    }

    // Selected memo outline + 8-direction resize handles in edit mode
    if (input.selection.kind === 'nodes') {
      for (const memo of input.memos) {
        if (!input.selection.ids.has(memo.id)) continue
        ctx.save()
        const sw = 2 / Math.min(1, Math.max(0.25, camera.zoom))
        ctx.strokeStyle = this.theme.tableBorderSelected
        ctx.lineWidth = sw
        traceRoundedRect(
          ctx,
          memo.x - 1,
          memo.y - 1,
          memo.width + 2,
          memo.height + 2,
          9,
        )
        ctx.stroke()

        if (input.editMode) {
          const handles = getMemoHandleRects(memo, camera.zoom)
          ctx.fillStyle = '#f8fafc'
          ctx.strokeStyle = this.theme.tableBorderSelected
          ctx.lineWidth = 1.5 / Math.max(0.25, camera.zoom)
          for (const h of handles) {
            ctx.fillRect(h.box.x, h.box.y, h.box.width, h.box.height)
            ctx.strokeRect(h.box.x, h.box.y, h.box.width, h.box.height)
          }
        }
        ctx.restore()
      }
    }

    // Interactive FK connection preview curve
    if (input.connecting) {
      const srcMetrics = input.tableMetricsById.get(
        input.connecting.sourceTableId,
      )
      if (srcMetrics) {
        const srcCenterX = srcMetrics.box.x + srcMetrics.box.width * 0.5
        const side: 'left' | 'right' =
          input.connecting.cursorWorld.x >= srcCenterX ? 'right' : 'left'
        const startPt = input.connecting.sourceColumnName
          ? getColumnPortPosition(
              srcMetrics,
              input.connecting.sourceColumnName,
              side,
              lodTier === 'table-name',
            )
          : {
              x:
                side === 'right'
                  ? srcMetrics.box.x + srcMetrics.box.width
                  : srcMetrics.box.x,
              y: srcMetrics.box.y + srcMetrics.headerHeight * 0.5,
            }
        const endPt = input.connecting.cursorWorld
        const dir = side === 'right' ? 1 : -1
        const ctrl = Math.max(
          48,
          Math.min(180, Math.abs(endPt.x - startPt.x) * 0.45),
        )

        ctx.save()
        ctx.strokeStyle = this.theme.tableBorderSelected
        ctx.lineWidth = 2 / Math.max(0.4, camera.zoom)
        ctx.setLineDash([
          6 / Math.max(0.4, camera.zoom),
          4 / Math.max(0.4, camera.zoom),
        ])
        ctx.beginPath()
        ctx.moveTo(startPt.x, startPt.y)
        ctx.bezierCurveTo(
          startPt.x + dir * ctrl,
          startPt.y,
          endPt.x - dir * ctrl,
          endPt.y,
          endPt.x,
          endPt.y,
        )
        ctx.stroke()
        ctx.setLineDash([])
        ctx.fillStyle = this.theme.tableBorderSelected
        ctx.beginPath()
        ctx.arc(
          endPt.x,
          endPt.y,
          4.5 / Math.max(0.4, camera.zoom),
          0,
          Math.PI * 2,
        )
        ctx.fill()
        ctx.restore()
      }
    }

    // Marquee partial selection box
    if (input.marqueeWorld) {
      const m = input.marqueeWorld
      ctx.save()
      ctx.fillStyle = this.theme.marqueeFill
      ctx.strokeStyle = this.theme.marqueeStroke
      ctx.lineWidth = 1.25 / camera.zoom
      ctx.fillRect(m.x, m.y, m.width, m.height)
      ctx.strokeRect(m.x, m.y, m.width, m.height)
      ctx.restore()
    }

    ctx.restore()
  }

  private drawDotGrid(
    ctx: CanvasContext,
    width: number,
    height: number,
    camera: ErdCamera,
  ): void {
    const baseGap = 24
    const scaledGap = baseGap * camera.zoom
    if (scaledGap < 9) return

    const offsetX = ((camera.x % scaledGap) + scaledGap) % scaledGap
    const offsetY = ((camera.y % scaledGap) + scaledGap) % scaledGap

    ctx.fillStyle = this.theme.dotColor
    const radius = Math.max(0.8, Math.min(1.4, camera.zoom * 1.1))
    ctx.beginPath()
    for (let x = offsetX; x < width; x += scaledGap) {
      for (let y = offsetY; y < height; y += scaledGap) {
        ctx.rect(x - radius * 0.5, y - radius * 0.5, radius, radius)
      }
    }
    ctx.fill()
  }

  private drawGroupBackdrops(
    ctx: CanvasContext,
    input: RenderSceneInput,
  ): void {
    const isGroupOnly = input.lodTier === 'group-only'
    for (const group of input.groups) {
      const gm = input.groupMetricsById.get(group.id)
      if (!gm) continue
      const isSelected =
        input.selection.kind === 'group' && input.selection.groupId === group.id
      const tintHex = group.color
        ? this.theme.tints[group.color]
        : this.theme.groupBorder

      ctx.save()
      if (!isGroupOnly) {
        ctx.fillStyle = withAlpha(tintHex, isSelected ? 0.14 : 0.06)
        ctx.strokeStyle = isSelected ? tintHex : withAlpha(tintHex, 0.55)
        ctx.lineWidth =
          (isSelected ? 2 : 1.25) / Math.max(0.35, input.camera.zoom)
        if (!isSelected) {
          ctx.setLineDash([8, 6])
        }
        traceRoundedRect(
          ctx,
          gm.box.x,
          gm.box.y,
          gm.box.width,
          gm.box.height,
          10,
        )
        ctx.fill()
        ctx.stroke()
      } else {
        // Subtle region halo in group-only overview
        ctx.fillStyle = withAlpha(tintHex, 0.08)
        ctx.strokeStyle = withAlpha(tintHex, 0.35)
        ctx.lineWidth = 1.5 / Math.max(0.12, input.camera.zoom)
        traceRoundedRect(
          ctx,
          gm.box.x,
          gm.box.y,
          gm.box.width,
          gm.box.height,
          14,
        )
        ctx.fill()
        ctx.stroke()
      }
      ctx.restore()
    }
  }

  private drawGroupHeaders(ctx: CanvasContext, input: RenderSceneInput): void {
    const scale = computeLabelCounterScale(input.camera.zoom)
    const isGroupOnly = input.lodTier === 'group-only'
    const fontSize = Math.round((isGroupOnly ? 17 : 13) * scale)
    const font = `600 ${fontSize}px ${this.theme.fontSans}`
    ctx.font = font

    for (const group of input.groups) {
      const gm = input.groupMetricsById.get(group.id)
      if (!gm) continue
      const isSelected =
        input.selection.kind === 'group' && input.selection.groupId === group.id
      const tintHex = group.color
        ? this.theme.tints[group.color]
        : this.theme.groupBorder

      const title = group.name || 'Unnamed group'
      const diffLabel =
        input.diffMode !== 'off' && gm.changedCount > 0
          ? `  Δ${gm.changedCount}`
          : ''
      const fullLabel = `${title}${diffLabel}`
      const textW = ctx.measureText(fullLabel).width
      const padX = Math.round(12 * scale)
      const pillW = textW + padX * 2
      const pillH = isGroupOnly
        ? fontSize + Math.round(6 * scale) * 2
        : Math.round(GEOMETRY_CONSTANTS.GROUP_HEADER_HEIGHT * scale)

      const pillX = isGroupOnly
        ? gm.box.x + (gm.box.width - pillW) * 0.5
        : gm.box.x
      const pillY = isGroupOnly
        ? gm.box.y + (gm.box.height - pillH) * 0.5
        : gm.box.y - pillH - GEOMETRY_CONSTANTS.GROUP_HEADER_OFFSET_Y * scale

      ctx.save()
      ctx.fillStyle = isSelected ? tintHex : this.theme.groupChipBg
      ctx.strokeStyle = tintHex
      ctx.lineWidth = 1.2 * scale
      traceRoundedRect(ctx, pillX, pillY, pillW, pillH, pillH * 0.5)
      ctx.fill()
      ctx.stroke()

      ctx.fillStyle = isSelected ? '#0f1115' : this.theme.groupChipText
      ctx.textBaseline = 'middle'
      ctx.textAlign = 'left'
      ctx.fillText(title, pillX + padX, pillY + pillH * 0.5 + 0.5)

      if (diffLabel) {
        const titleW = ctx.measureText(title).width
        ctx.fillStyle = isSelected ? '#0f1115' : this.theme.diffModified
        ctx.fillText(
          diffLabel,
          pillX + padX + titleW,
          pillY + pillH * 0.5 + 0.5,
        )
      }
      ctx.restore()
    }
  }

  private getOrBuildEdge(
    relation: ErdRelation,
    sourceMetrics: TableMetrics,
    targetMetrics: TableMetrics,
    collapsed: boolean,
  ): CachedEdgePath {
    if (this.edgeCacheCollapsed !== collapsed) {
      this.edgePathCache.clear()
      this.edgeCacheCollapsed = collapsed
    }

    const cached = this.edgePathCache.get(relation.id)
    if (cached) return cached

    const endpoints = resolveRelationEndpoints(
      relation,
      sourceMetrics,
      targetMetrics,
      collapsed,
    )
    const curve = buildBezierCurve(endpoints)

    let path: Path2D | null = null
    if (typeof Path2D !== 'undefined') {
      path = new Path2D()
      path.moveTo(curve.p0.x, curve.p0.y)
      path.bezierCurveTo(
        curve.p1.x,
        curve.p1.y,
        curve.p2.x,
        curve.p2.y,
        curve.p3.x,
        curve.p3.y,
      )
    }

    const entry: CachedEdgePath = { relation, curve, path }
    this.edgePathCache.set(relation.id, entry)
    return entry
  }

  private drawEdges(
    ctx: CanvasContext,
    input: RenderSceneInput,
    highlightedOnly: boolean,
  ): void {
    const collapsed = input.lodTier === 'table-name'
    const drawMarkers = input.camera.zoom >= 0.28 || highlightedOnly
    const baseLineWidth = highlightedOnly ? 2 : 1.15

    const defaultCurves: CachedEdgePath[] = []
    const styledCurves: {
      readonly edge: CachedEdgePath
      readonly color: string
      readonly dashed: boolean
    }[] = []

    for (const relation of input.visibleRelations) {
      const isHighlighted = input.highlightedRelationIds.has(relation.id)
      if (highlightedOnly && !isHighlighted) continue
      if (!highlightedOnly && isHighlighted) continue
      if (input.diffMode === 'off' && relation.diff?.kind === 'removed')
        continue

      const sourceMetrics = input.tableMetricsById.get(relation.sourceTable)
      const targetMetrics = input.tableMetricsById.get(relation.targetTable)
      if (!sourceMetrics || !targetMetrics) continue

      const edge = this.getOrBuildEdge(
        relation,
        sourceMetrics,
        targetMetrics,
        collapsed,
      )

      if (highlightedOnly) {
        styledCurves.push({
          edge,
          color: this.theme.edgeHighlight,
          dashed: relation.diff?.kind === 'removed',
        })
      } else if (input.diffMode !== 'off' && relation.diff) {
        styledCurves.push({
          edge,
          color:
            relation.diff.kind === 'added'
              ? this.theme.diffAdded
              : this.theme.diffRemoved,
          dashed: relation.diff.kind === 'removed',
        })
      } else {
        defaultCurves.push(edge)
      }
    }

    // Batch draw all default inactive edges in a single stroke pass
    if (defaultCurves.length > 0) {
      ctx.save()
      ctx.strokeStyle = this.theme.edgeDefault
      ctx.lineWidth = baseLineWidth
      ctx.beginPath()
      for (const item of defaultCurves) {
        const { p0, p1, p2, p3 } = item.curve
        ctx.moveTo(p0.x, p0.y)
        ctx.bezierCurveTo(p1.x, p1.y, p2.x, p2.y, p3.x, p3.y)
      }
      ctx.stroke()

      if (drawMarkers) {
        for (const item of defaultCurves) {
          this.drawEdgeMarkers(ctx, item, this.theme.edgeDefault, baseLineWidth)
        }
      }
      ctx.restore()
    }

    // Draw styled edges (diff added/removed or 1-hop highlighted)
    for (const item of styledCurves) {
      ctx.save()
      ctx.strokeStyle = item.color
      ctx.lineWidth = highlightedOnly ? 2.1 : 1.5
      if (item.dashed) {
        ctx.setLineDash([6, 4])
      }
      if (item.edge.path) {
        ctx.stroke(item.edge.path)
      } else {
        const { p0, p1, p2, p3 } = item.edge.curve
        ctx.beginPath()
        ctx.moveTo(p0.x, p0.y)
        ctx.bezierCurveTo(p1.x, p1.y, p2.x, p2.y, p3.x, p3.y)
        ctx.stroke()
      }
      ctx.setLineDash([])
      if (drawMarkers) {
        this.drawEdgeMarkers(
          ctx,
          item.edge,
          item.color,
          highlightedOnly ? 1.8 : 1.35,
        )
      }
      ctx.restore()
    }

    // Canvas particles on highlighted edges (capped for huge hub tables to stay 60fps)
    if (
      highlightedOnly &&
      styledCurves.length > 0 &&
      styledCurves.length <= 45
    ) {
      const particleCount = styledCurves.length > 20 ? 2 : 3
      const phase = (input.animationTimeMs % 3200) / 3200
      ctx.save()
      ctx.fillStyle = this.theme.particleColor
      ctx.beginPath()
      for (const item of styledCurves) {
        for (let i = 0; i < particleCount; i++) {
          const t = (phase + i / particleCount) % 1
          const pt = sampleCubicBezier(item.edge.curve, t)
          ctx.moveTo(pt.x + 2.8, pt.y)
          ctx.arc(pt.x, pt.y, 2.8, 0, Math.PI * 2)
        }
      }
      ctx.fill()
      ctx.restore()
    }
  }

  private drawEdgeMarkers(
    ctx: CanvasContext,
    edge: CachedEdgePath,
    color: string,
    lineWidth: number,
  ): void {
    const { endpoints } = edge.curve
    const kinds = markerKindsFor(edge.relation.cardinality)
    drawCrowfootMarker(
      ctx,
      endpoints.source,
      endpoints.sourceSide === 'right' ? 1 : -1,
      kinds.source,
      color,
      this.theme.background,
      lineWidth,
    )
    drawCrowfootMarker(
      ctx,
      endpoints.target,
      endpoints.targetSide === 'right' ? 1 : -1,
      kinds.target,
      color,
      this.theme.background,
      lineWidth,
    )
  }

  private drawTables(ctx: CanvasContext, input: RenderSceneInput): void {
    const { lodTier, camera, diffMode, dpr } = input

    for (const tableId of input.visibleTableIds) {
      const table = input.tablesById.get(tableId)
      const metrics = input.tableMetricsById.get(tableId)
      if (!table || !metrics) continue
      if (lodTier === 'group-only' && input.groupedTableIds.has(tableId)) {
        continue
      }

      if (lodTier !== 'full') {
        this.drawCollapsedTableChip(ctx, table, metrics, camera.zoom, diffMode)
        continue
      }

      if (
        !input.preferVectorTables &&
        typeof OffscreenCanvas !== 'undefined' &&
        camera.zoom <= 1.25
      ) {
        const cached = this.getTableBitmap(table, metrics, dpr, diffMode)
        if (cached) {
          ctx.drawImage(
            cached.bitmap,
            metrics.box.x - 2,
            metrics.box.y - 2,
            metrics.box.width + 4,
            metrics.box.height + 4,
          )
          continue
        }
      }

      this.drawFullTableCard(ctx, table, metrics, diffMode)
    }
  }

  private getTableBitmap(
    table: ErdTable,
    metrics: TableMetrics,
    dpr: number,
    diffMode: DiffDisplayMode,
  ): TableCacheEntry | null {
    const scale = Math.min(2, Math.max(1, dpr))
    const diffKey = diffMode === 'off' ? 'off' : 'on'
    const existing = this.tableBitmapCache.get(table.id)
    if (existing && existing.scale === scale && existing.diffKey === diffKey) {
      return existing
    }

    const pad = 2
    const w = Math.ceil((metrics.box.width + pad * 2) * scale)
    const h = Math.ceil((metrics.box.height + pad * 2) * scale)
    if (w <= 0 || h <= 0) return null

    const bitmap = new OffscreenCanvas(w, h)
    const bctx = bitmap.getContext('2d')
    if (!bctx) return null

    bctx.setTransform(
      scale,
      0,
      0,
      scale,
      (pad - metrics.box.x) * scale,
      (pad - metrics.box.y) * scale,
    )
    this.drawFullTableCard(bctx, table, metrics, diffMode)

    const entry: TableCacheEntry = { bitmap, scale, diffKey }
    this.tableBitmapCache.set(table.id, entry)
    return entry
  }

  private drawCollapsedTableChip(
    ctx: CanvasContext,
    table: ErdTable,
    metrics: TableMetrics,
    zoom: number,
    diffMode: DiffDisplayMode,
  ): void {
    const scale = computeLabelCounterScale(zoom)
    const box = getCollapsedTableBox(metrics, zoom)
    const tint = table.color ? this.theme.tints[table.color] : null
    const diff = diffMode === 'off' ? undefined : table.diff

    ctx.save()
    if (diff?.kind === 'removed') {
      ctx.globalAlpha = 0.72
    }

    ctx.fillStyle = tint ? withAlpha(tint, 0.22) : this.theme.tableHeaderBg
    ctx.strokeStyle =
      diff?.kind === 'added'
        ? this.theme.diffAdded
        : diff?.kind === 'removed'
          ? this.theme.diffRemoved
          : diff?.kind === 'modified'
            ? this.theme.diffModified
            : (tint ?? this.theme.tableBorder)
    ctx.lineWidth = (diff ? 2 : 1.2) * Math.max(1, scale * 0.6)
    if (diff?.kind === 'removed') {
      ctx.setLineDash([6 * scale, 4 * scale])
    }

    const radius = Math.min(6 * scale * 0.6, box.height * 0.35)
    traceRoundedRect(ctx, box.x, box.y, box.width, box.height, radius)
    ctx.fill()
    ctx.stroke()
    ctx.setLineDash([])

    // Clip interior so label text never bleeds outside the collapsed box
    traceRoundedRect(ctx, box.x, box.y, box.width, box.height, radius)
    ctx.clip()

    const desiredFontSize = Math.round(11 * scale)
    const maxFontForHeight = Math.max(10, Math.floor((box.height - 6) * 0.68))
    const fontSize = Math.min(desiredFontSize, maxFontForHeight)
    const lineHeight = Math.round(fontSize * 1.2)
    const padY = Math.max(3, Math.round(4 * scale * 0.6))
    const maxLines = box.height >= lineHeight * 2 + padY * 2 ? 2 : 1

    ctx.font = `600 ${fontSize}px ${this.theme.fontSans}`
    ctx.fillStyle = this.theme.textPrimary
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'left'

    const padX = Math.max(6, Math.round(8 * scale * 0.7))
    const badgeSpace = diff ? fontSize * 1.5 : 0
    const lines = wrapCollapsedTableName(
      ctx,
      table.name,
      box.width - padX * 2 - badgeSpace,
      maxLines,
    )

    const totalTextH = lines.length * lineHeight
    const firstLineCenterY =
      box.y + (box.height - totalTextH) * 0.5 + lineHeight * 0.5 + 0.5
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      if (!line) continue
      ctx.fillText(line, box.x + padX, firstLineCenterY + i * lineHeight)
    }

    if (diff) {
      const symbol =
        diff.kind === 'added' ? '+' : diff.kind === 'removed' ? '−' : '~'
      ctx.fillStyle =
        diff.kind === 'added'
          ? this.theme.diffAdded
          : diff.kind === 'removed'
            ? this.theme.diffRemoved
            : this.theme.diffModified
      ctx.textAlign = 'right'
      ctx.fillText(
        symbol,
        box.x + box.width - padX,
        box.y + box.height * 0.5 + 0.5,
      )
    }

    ctx.restore()
  }

  private drawFullTableCard(
    ctx: CanvasContext,
    table: ErdTable,
    metrics: TableMetrics,
    diffMode: DiffDisplayMode,
  ): void {
    const { x, y, width, height } = metrics.box
    const headerH = metrics.headerHeight
    const rowH = metrics.rowHeight
    const tint = table.color ? this.theme.tints[table.color] : null
    const diff = diffMode === 'off' ? undefined : table.diff

    ctx.save()
    if (diff?.kind === 'removed') {
      ctx.globalAlpha = 0.75
    }

    // Card background
    traceRoundedRect(ctx, x, y, width, height, 7)
    ctx.fillStyle = this.theme.tableBg
    ctx.fill()

    // Clip interior for header and row fills
    ctx.save()
    traceRoundedRect(ctx, x, y, width, height, 7)
    ctx.clip()

    // Header band
    ctx.fillStyle = tint ? withAlpha(tint, 0.24) : this.theme.tableHeaderBg
    ctx.fillRect(x, y, width, headerH)

    // Header bottom divider
    ctx.fillStyle = this.theme.rowDivider
    ctx.fillRect(x, y + headerH - 1, width, 1)

    // Table icon (small grid glyph)
    const iconX = x + GEOMETRY_CONSTANTS.HORIZONTAL_PADDING
    const iconY = y + headerH * 0.5 - 5
    ctx.strokeStyle = tint ?? this.theme.textSecondary
    ctx.lineWidth = 1.2
    ctx.strokeRect(iconX, iconY, 10, 10)
    ctx.beginPath()
    ctx.moveTo(iconX, iconY + 3.5)
    ctx.lineTo(iconX + 10, iconY + 3.5)
    ctx.stroke()

    // Table name
    ctx.font = `600 13px ${this.theme.fontSans}`
    ctx.fillStyle = this.theme.textPrimary
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'left'
    const nameX = iconX + GEOMETRY_CONSTANTS.ICON_SLOT_WIDTH
    const badgeReserve = diff ? 24 : 0
    const title = truncateText(
      ctx,
      table.name,
      width -
        (nameX - x) -
        GEOMETRY_CONSTANTS.HORIZONTAL_PADDING -
        badgeReserve,
    )
    ctx.fillText(title, nameX, y + headerH * 0.5 + 0.5)

    // Table-level diff badge (+ / - / ~)
    if (diff) {
      const badgeColor =
        diff.kind === 'added'
          ? this.theme.diffAdded
          : diff.kind === 'removed'
            ? this.theme.diffRemoved
            : this.theme.diffModified
      const badgeText =
        diff.kind === 'added' ? '+' : diff.kind === 'removed' ? '−' : '~'
      const bx = x + width - 22
      const by = y + headerH * 0.5 - 8
      traceRoundedRect(ctx, bx, by, 16, 16, 4)
      ctx.fillStyle = withAlpha(badgeColor, 0.22)
      ctx.fill()
      ctx.font = `700 11px ${this.theme.fontMono}`
      ctx.fillStyle = badgeColor
      ctx.textAlign = 'center'
      ctx.fillText(badgeText, bx + 8, by + 8.5)
    }

    // Column rows
    const colFont = `400 12px ${this.theme.fontSans}`
    const typeFont = `400 11px ${this.theme.fontMono}`

    for (let i = 0; i < table.columns.length; i++) {
      const col = table.columns[i]
      if (!col) continue
      const ry = y + headerH + i * rowH
      const colDiff = diffMode === 'off' ? undefined : col.diff

      if (colDiff) {
        ctx.fillStyle =
          colDiff.kind === 'added'
            ? this.theme.diffAddedBg
            : colDiff.kind === 'removed'
              ? this.theme.diffRemovedBg
              : this.theme.diffModifiedBg
        ctx.fillRect(x, ry, width, rowH)

        ctx.fillStyle =
          colDiff.kind === 'added'
            ? this.theme.diffAdded
            : colDiff.kind === 'removed'
              ? this.theme.diffRemoved
              : this.theme.diffModified
        ctx.fillRect(x, ry, 3, rowH)
      }

      if (i > 0) {
        ctx.fillStyle = this.theme.rowDivider
        ctx.fillRect(x, ry, width, 1)
      }

      const centerY = ry + rowH * 0.5
      drawColumnIcon(
        ctx,
        col,
        x + GEOMETRY_CONSTANTS.HORIZONTAL_PADDING + 5,
        centerY,
        this.theme,
      )

      // Type label (right-aligned)
      ctx.font = typeFont
      ctx.fillStyle = this.theme.textMuted
      ctx.textAlign = 'right'
      ctx.textBaseline = 'middle'
      const typeX = x + width - GEOMETRY_CONSTANTS.HORIZONTAL_PADDING
      const typeLabel = truncateText(ctx, col.type, width * 0.4)
      const typeWidth = ctx.measureText(typeLabel).width
      ctx.fillText(typeLabel, typeX, centerY + 0.5)

      // Column name (left-aligned)
      ctx.font = colFont
      ctx.fillStyle =
        colDiff?.kind === 'removed'
          ? this.theme.textMuted
          : this.theme.textPrimary
      ctx.textAlign = 'left'
      const colNameMaxW =
        width -
        GEOMETRY_CONSTANTS.HORIZONTAL_PADDING * 2 -
        GEOMETRY_CONSTANTS.ICON_SLOT_WIDTH -
        typeWidth -
        GEOMETRY_CONSTANTS.NAME_TYPE_GAP
      const colName = truncateText(ctx, col.name, colNameMaxW)
      ctx.fillText(colName, nameX, centerY + 0.5)

      if (colDiff?.kind === 'removed') {
        const struckW = ctx.measureText(colName).width
        ctx.strokeStyle = this.theme.diffRemoved
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.moveTo(nameX, centerY + 0.5)
        ctx.lineTo(nameX + struckW, centerY + 0.5)
        ctx.stroke()
      }
    }

    ctx.restore() // end interior clip

    // Outer card border
    traceRoundedRect(ctx, x, y, width, height, 7)
    if (diff) {
      ctx.strokeStyle =
        diff.kind === 'added'
          ? this.theme.diffAdded
          : diff.kind === 'removed'
            ? this.theme.diffRemoved
            : this.theme.diffModified
      ctx.lineWidth = diff.kind === 'removed' ? 1.5 : 2
      if (diff.kind === 'removed') {
        ctx.setLineDash([6, 4])
      }
    } else {
      ctx.strokeStyle = tint ? withAlpha(tint, 0.75) : this.theme.tableBorder
      ctx.lineWidth = 1
    }
    ctx.stroke()
    ctx.restore()
  }

  private drawMemos(ctx: CanvasContext, input: RenderSceneInput): void {
    for (const memo of input.memos) {
      const tint = memo.color ? this.theme.tints[memo.color] : null
      ctx.save()
      traceRoundedRect(ctx, memo.x, memo.y, memo.width, memo.height, 8)
      ctx.fillStyle = tint ? withAlpha(tint, 0.16) : this.theme.memoBg
      ctx.fill()
      ctx.strokeStyle = tint ? withAlpha(tint, 0.65) : this.theme.memoBorder
      ctx.lineWidth = 1.25
      ctx.stroke()

      if (memo.id === input.editingMemoId) {
        ctx.restore()
        continue
      }

      ctx.clip()
      ctx.font = `400 ${memo.fontSize}px ${this.theme.fontSans}`
      ctx.fillStyle = this.theme.textSecondary
      ctx.textBaseline = 'top'
      ctx.textAlign = 'left'

      const pad = 12
      const maxW = Math.max(20, memo.width - pad * 2)
      const lineH = memo.fontSize * 1.45
      let cursorY = memo.y + pad

      for (const rawLine of memo.text.split('\n')) {
        if (cursorY > memo.y + memo.height - pad) break
        const words = rawLine.split(' ')
        let current = ''
        for (const word of words) {
          const candidate = current === '' ? word : `${current} ${word}`
          if (ctx.measureText(candidate).width <= maxW) {
            current = candidate
          } else {
            if (current !== '') {
              ctx.fillText(current, memo.x + pad, cursorY)
              cursorY += lineH
            }
            current = word
          }
        }
        if (current !== '' || rawLine === '') {
          ctx.fillText(current, memo.x + pad, cursorY)
          cursorY += lineH
        }
      }

      ctx.restore()
    }
  }
}
