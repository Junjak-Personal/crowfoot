import {
  computeFocusTableIds,
  type LoadSchemaInput,
  loadErdFromSchema,
} from './adapters/schemaLoader.ts'
import {
  CAMERA_LIMITS,
  computeFitCamera,
  getViewportWorldBounds,
  lerpCamera,
  panCamera,
  resolveLodTier,
  screenToWorld,
  worldToScreen,
  zoomCameraAt,
} from './camera.ts'
import { type ExportPngOptions, exportSceneToPng } from './exporter.ts'
import {
  computeGroupMetrics,
  computeRelationBounds,
  computeTableMetrics,
  createCanvasTextMeasurer,
  pointInBox,
  resolveRelationEndpoints,
  type TextMeasurer,
  unionBoxes,
} from './geometry.ts'
import { Canvas2DRenderer, type RenderSceneInput } from './renderer.ts'
import { SpatialIndex } from './spatial.ts'
import { DEFAULT_THEME, type ErdTheme } from './theme.ts'
import type {
  Box2D,
  DiffDisplayMode,
  EngineSnapshot,
  EngineStats,
  ErdCamera,
  ErdDocument,
  ErdRelation,
  ErdTable,
  FocusDepth,
  FocusState,
  GroupMetrics,
  HitTarget,
  LodThresholds,
  LodTier,
  Point2D,
  SelectionState,
  ShowMode,
  TableMetrics,
} from './types.ts'

export type ErdEngineOptions = {
  readonly theme?: ErdTheme
  readonly lodThresholds?: LodThresholds
  readonly onStats?: (stats: EngineStats) => void
  readonly onSelectionChange?: (selection: SelectionState) => void
  readonly onActiveTableChange?: (tableId: string | null) => void
}

type CameraTween = {
  readonly from: ErdCamera
  readonly to: ErdCamera
  readonly startMs: number
  readonly durationMs: number
}

type DragInteraction =
  | { readonly kind: 'pan'; readonly lastScreen: Point2D }
  | { readonly kind: 'marquee'; readonly startWorld: Point2D; currentWorld: Point2D }
  | {
      readonly kind: 'tables'
      readonly originWorld: Point2D
      readonly starts: ReadonlyMap<string, Point2D>
    }

const ZOOM_STEP_FACTOR = 1.25

export class ErdEngine {
  private readonly container: HTMLElement
  private readonly sceneCanvas: HTMLCanvasElement
  private readonly overlayCanvas: HTMLCanvasElement
  private readonly sceneCtx: CanvasRenderingContext2D
  private readonly overlayCtx: CanvasRenderingContext2D
  private readonly renderer: Canvas2DRenderer
  private readonly measureText: TextMeasurer
  private readonly lodThresholds: LodThresholds
  private readonly onStats?: (stats: EngineStats) => void
  private readonly onSelectionChange?: (selection: SelectionState) => void
  private readonly onActiveTableChange?: (tableId: string | null) => void

  private readonly listeners = new Set<() => void>()
  private snapshot: EngineSnapshot

  private width = 1
  private height = 1
  private dpr = 1

  private document: ErdDocument = {
    tables: [],
    relations: [],
    groups: [],
    memos: [],
    diff: {
      mode: 'off',
      hasDiff: false,
      summary: {
        tablesAdded: 0,
        tablesRemoved: 0,
        tablesModified: 0,
        columnsChanged: 0,
        relationsAdded: 0,
        relationsRemoved: 0,
      },
    },
  }

  private tablesById = new Map<string, ErdTable>()
  private tableMetricsById = new Map<string, TableMetrics>()
  private groupMetricsById = new Map<string, GroupMetrics>()
  private groupedTableIds = new Set<string>()
  private adjacencyByTable = new Map<string, { tables: Set<string>; relations: Set<string> }>()
  private relationsById = new Map<string, ErdRelation>()

  private readonly tableIndex = new SpatialIndex<string>()
  private readonly relationIndex = new SpatialIndex<string>()
  private readonly memoIndex = new SpatialIndex<string>()

  private camera: ErdCamera = { x: 0, y: 0, zoom: 1 }
  private tween: CameraTween | null = null
  private diffMode: DiffDisplayMode = 'overlay'
  private showMode: ShowMode = 'ALL_FIELDS'
  private showGroups = true
  private focusState: FocusState = null
  private hiddenTableIds = new Set<string>()
  private hoveredTableId: string | null = null
  private activeTableId: string | null = null
  private selection: SelectionState = { kind: 'none' }
  private drag: DragInteraction | null = null
  private preferVectorTables = false
  private zoomSettleTimer: ReturnType<typeof setTimeout> | null = null

  private sceneDirty = true
  private overlayDirty = true
  private rafId: number | null = null
  private destroyed = false

  // Telemetry
  private readonly frameSamples: number[] = []
  private lastFrameMs = 0
  private fps = 60
  private fpsFrames = 0
  private fpsWindowStart = 0
  private lastVisibleTables = 0
  private lastVisibleRelations = 0

  private readonly resizeObserver: ResizeObserver

  constructor(container: HTMLElement, options: ErdEngineOptions = {}) {
    this.container = container
    this.renderer = new Canvas2DRenderer(options.theme ?? DEFAULT_THEME)
    this.measureText = createCanvasTextMeasurer()
    this.lodThresholds = options.lodThresholds ?? {
      tableNameZoom: CAMERA_LIMITS.DEFAULT_TABLE_NAME_ZOOM,
      groupOnlyZoom: CAMERA_LIMITS.DEFAULT_GROUP_ONLY_ZOOM,
    }
    this.onStats = options.onStats
    this.onSelectionChange = options.onSelectionChange
    this.onActiveTableChange = options.onActiveTableChange
    this.snapshot = this.buildSnapshot()

    this.container.style.position = this.container.style.position || 'relative'
    this.container.style.overflow = 'hidden'

    this.sceneCanvas = this.createCanvasLayer(1)
    this.overlayCanvas = this.createCanvasLayer(2)
    this.overlayCanvas.style.pointerEvents = 'none'

    this.container.append(this.sceneCanvas, this.overlayCanvas)

    const sCtx = this.sceneCanvas.getContext('2d', { alpha: false })
    const oCtx = this.overlayCanvas.getContext('2d')
    if (!sCtx || !oCtx) {
      throw new Error('Could not initialize 2D canvas contexts')
    }
    this.sceneCtx = sCtx
    this.overlayCtx = oCtx

    this.syncViewportSize()
    this.resizeObserver = new ResizeObserver(() => {
      this.syncViewportSize()
      this.markAllDirty()
    })
    this.resizeObserver.observe(this.container)

    this.bindEvents()
  }

  /** React `useSyncExternalStore`-compatible subscription API. */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /** Returns an immutable snapshot reference for `useSyncExternalStore`. */
  readonly getSnapshot = (): EngineSnapshot => this.snapshot

  private buildSnapshot(): EngineSnapshot {
    const selectedTableIds =
      this.selection.kind === 'nodes' ? Array.from(this.selection.ids) : []
    const selectedGroupId =
      this.selection.kind === 'group' ? this.selection.groupId : null

    const tableVisibility: Record<string, boolean> = {}
    for (const t of this.document.tables) {
      tableVisibility[t.id] = this.tablesById.has(t.id)
    }

    return {
      zoom: this.camera.zoom,
      lodTier: this.effectiveLodTier(),
      activeTableId: this.activeTableId,
      hoveredTableId: this.hoveredTableId,
      selectedTableIds,
      selectedGroupId,
      diffMode: this.diffMode,
      hasDiff: this.document.diff.hasDiff,
      diffSummary: this.document.diff.summary,
      showMode: this.showMode,
      showGroups: this.showGroups,
      focusState: this.focusState,
      hiddenTableIds: Array.from(this.hiddenTableIds),
      tableVisibility,
      stats: this.getStats(),
    }
  }

  private emitSnapshot(): void {
    this.snapshot = this.buildSnapshot()
    for (const listener of this.listeners) {
      listener()
    }
  }

  private createCanvasLayer(zIndex: number): HTMLCanvasElement {
    const canvas = document.createElement('canvas')
    canvas.style.position = 'absolute'
    canvas.style.inset = '0'
    canvas.style.width = '100%'
    canvas.style.height = '100%'
    canvas.style.display = 'block'
    canvas.style.zIndex = String(zIndex)
    return canvas
  }

  private syncViewportSize(): void {
    const rect = this.container.getBoundingClientRect()
    this.width = Math.max(1, Math.round(rect.width))
    this.height = Math.max(1, Math.round(rect.height))
    this.dpr = Math.min(2, window.devicePixelRatio || 1)

    const pixelW = Math.round(this.width * this.dpr)
    const pixelH = Math.round(this.height * this.dpr)
    for (const canvas of [this.sceneCanvas, this.overlayCanvas]) {
      if (canvas.width !== pixelW) canvas.width = pixelW
      if (canvas.height !== pixelH) canvas.height = pixelH
    }
  }

  loadSchema(input: LoadSchemaInput): void {
    this.setDocument(loadErdFromSchema(input))
  }

  getDocument(): ErdDocument {
    return this.document
  }

  setDocument(doc: ErdDocument): void {
    this.document = doc
    this.diffMode = doc.diff.mode
    this.focusState = null
    this.hiddenTableIds.clear()
    for (const t of doc.tables) {
      if (t.hidden) this.hiddenTableIds.add(t.id)
    }
    this.hoveredTableId = null
    this.activeTableId = null
    this.selection = { kind: 'none' }
    this.renderer.invalidateTableCache()
    this.renderer.invalidateEdgeCache()

    this.rebuildIndexes()
    this.fitView(0)
    this.emitSnapshot()
  }

  /**
   * Updates table coordinates in-place (e.g. after ELK Worker Tidy Up) while
   * preserving active table, diff mode, show mode, focus state, and visibility.
   */
  applyTablePositions(
    positions: Readonly<Record<string, Point2D>>,
    options: { readonly fit?: boolean; readonly durationMs?: number } = {},
  ): void {
    let changed = false
    const nextTables = this.document.tables.map((table) => {
      const next = positions[table.id]
      if (!next) return table
      if (table.x === next.x && table.y === next.y) return table
      changed = true
      return { ...table, x: next.x, y: next.y }
    })

    if (!changed) return

    this.document = { ...this.document, tables: nextTables }
    this.renderer.invalidateEdgeCache()
    this.rebuildIndexes()
    if (options.fit !== false) {
      this.fitView(options.durationMs ?? 260)
    } else {
      this.markAllDirty()
    }
    this.emitSnapshot()
  }

  setDiffMode(mode: DiffDisplayMode): void {
    if (this.diffMode === mode) return
    this.diffMode = mode
    this.renderer.invalidateTableCache()
    this.rebuildIndexes()
    this.markAllDirty()
    this.emitSnapshot()
  }

  getDiffMode(): DiffDisplayMode {
    return this.diffMode
  }

  setShowMode(mode: ShowMode): void {
    if (this.showMode === mode) return
    this.showMode = mode
    this.renderer.invalidateTableCache()
    this.renderer.invalidateEdgeCache()
    this.rebuildIndexes()
    this.markAllDirty()
    this.emitSnapshot()
  }

  setShowGroups(show: boolean): void {
    if (this.showGroups === show) return
    this.showGroups = show
    this.markAllDirty()
    this.emitSnapshot()
  }

  selectTable(
    tableId: string | null,
    options: { readonly reveal?: boolean; readonly durationMs?: number } = {},
  ): void {
    this.setActiveTable(tableId)
    if (tableId && options.reveal) {
      this.fitView(options.durationMs ?? 260, [tableId])
    }
  }

  focusTable(tableId: string | null, depth: FocusDepth = 1): void {
    if (tableId === null) {
      if (this.focusState === null) return
      this.focusState = null
    } else {
      const exists = this.document.tables.some((t) => t.id === tableId)
      if (!exists) return
      this.focusState = { tableId, depth }
    }
    this.rebuildIndexes()
    this.fitView(260)
    this.emitSnapshot()
  }

  toggleTableVisibility(tableId: string): void {
    if (this.hiddenTableIds.has(tableId)) {
      this.hiddenTableIds.delete(tableId)
    } else {
      this.hiddenTableIds.add(tableId)
    }
    this.rebuildIndexes()
    this.markAllDirty()
    this.emitSnapshot()
  }

  setHiddenTableIds(ids: readonly string[]): void {
    this.hiddenTableIds = new Set(ids)
    this.rebuildIndexes()
    this.markAllDirty()
    this.emitSnapshot()
  }

  showAllTables(): void {
    if (this.hiddenTableIds.size === 0 && this.focusState === null) return
    this.hiddenTableIds.clear()
    this.focusState = null
    this.rebuildIndexes()
    this.markAllDirty()
    this.emitSnapshot()
  }

  hideAllTables(): void {
    this.hiddenTableIds = new Set(this.document.tables.map((t) => t.id))
    this.rebuildIndexes()
    this.markAllDirty()
    this.emitSnapshot()
  }

  getCamera(): ErdCamera {
    return this.camera
  }

  setCamera(next: ErdCamera): void {
    this.tween = null
    this.camera = next
    this.preferVectorTables = false
    this.scheduleZoomSettle()
    this.markAllDirty()
    this.emitSnapshot()
  }

  fitView(durationMs = 260, targetTableIds?: readonly string[]): void {
    const boxes: Box2D[] = []
    if (targetTableIds && targetTableIds.length > 0) {
      for (const id of targetTableIds) {
        const m = this.tableMetricsById.get(id)
        if (m) boxes.push(m.box)
      }
    } else {
      for (const m of this.tableMetricsById.values()) {
        boxes.push(m.box)
      }
      if (this.focusState === null) {
        for (const memo of this.document.memos) {
          boxes.push({
            x: memo.x,
            y: memo.y,
            width: memo.width,
            height: memo.height,
          })
        }
      }
    }

    const bounds = unionBoxes(boxes)
    if (!bounds) return

    const target = computeFitCamera(bounds, this.width, this.height, 56, 1)
    if (durationMs <= 0) {
      this.tween = null
      this.camera = target
      this.markAllDirty()
      this.emitSnapshot()
      return
    }

    this.tween = {
      from: this.camera,
      to: target,
      startMs: performance.now(),
      durationMs,
    }
    this.markAllDirty()
  }

  zoomIn(): void {
    this.zoomBy(ZOOM_STEP_FACTOR)
  }

  zoomOut(): void {
    this.zoomBy(1 / ZOOM_STEP_FACTOR)
  }

  zoomBy(factor: number): void {
    const center: Point2D = { x: this.width * 0.5, y: this.height * 0.5 }
    this.setCamera(zoomCameraAt(this.camera, this.camera.zoom * factor, center))
  }

  hoverTable(tableId: string | null): void {
    if (this.hoveredTableId === tableId) return
    this.hoveredTableId = tableId
    this.overlayDirty = true
    this.scheduleFrame()
    this.emitSnapshot()
  }

  setActiveTable(tableId: string | null): void {
    if (this.activeTableId === tableId) return
    this.activeTableId = tableId
    this.onActiveTableChange?.(tableId)
    this.overlayDirty = true
    this.scheduleFrame()
    this.emitSnapshot()
  }

  getTableScreenRect(tableId: string): Box2D | null {
    const m = this.tableMetricsById.get(tableId)
    if (!m) return null
    const tl = worldToScreen({ x: m.box.x, y: m.box.y }, this.camera)
    const br = worldToScreen(
      { x: m.box.x + m.box.width, y: m.box.y + m.box.height },
      this.camera,
    )
    return {
      x: tl.x,
      y: tl.y,
      width: br.x - tl.x,
      height: br.y - tl.y,
    }
  }

  private effectiveLodTier(): LodTier {
    const zoomTier = resolveLodTier(this.camera.zoom, this.lodThresholds)
    if (zoomTier === 'group-only') {
      return this.showGroups ? 'group-only' : 'table-name'
    }
    if (this.showMode === 'TABLE_NAME') return 'table-name'
    return zoomTier
  }

  getStats(): EngineStats {
    const avgFrameMs =
      this.frameSamples.length === 0
        ? 0
        : this.frameSamples.reduce((acc, v) => acc + v, 0) /
          this.frameSamples.length

    return {
      fps: this.fps,
      lastFrameMs: this.lastFrameMs,
      avgFrameMs,
      visibleTables: this.lastVisibleTables,
      totalTables: this.tablesById.size,
      visibleRelations: this.lastVisibleRelations,
      totalRelations: this.relationsById.size,
      lodTier: this.effectiveLodTier(),
      zoom: this.camera.zoom,
      hoveredTableId: this.hoveredTableId,
      activeTableId: this.activeTableId,
    }
  }

  /** Forces an immediate synchronous render pass (useful for deterministic benchmarks). */
  renderNow(): number {
    const start = performance.now()
    this.sceneDirty = true
    this.overlayDirty = true
    this.renderFrame(start)
    return performance.now() - start
  }

  async exportPng(options: ExportPngOptions): Promise<Blob> {
    const allBoxes: Box2D[] = []
    for (const m of this.tableMetricsById.values()) allBoxes.push(m.box)
    if (this.showGroups) {
      for (const gm of this.groupMetricsById.values()) {
        allBoxes.push(gm.box, gm.headerBox)
      }
    }
    for (const memo of this.document.memos) {
      allBoxes.push({ x: memo.x, y: memo.y, width: memo.width, height: memo.height })
    }

    const allTableIds = new Set(this.tablesById.keys())
    const allRelations = Array.from(this.relationsById.values())

    return exportSceneToPng(
      this.renderer,
      {
        diffMode: this.diffMode,
        tables: Array.from(this.tablesById.values()),
        visibleTableIds: allTableIds,
        visibleRelations: allRelations,
        groups: this.showGroups ? this.document.groups : [],
        groupMetricsById: this.showGroups ? this.groupMetricsById : new Map(),
        tableMetricsById: this.tableMetricsById,
        tablesById: this.tablesById,
        groupedTableIds: this.showGroups ? this.groupedTableIds : new Set(),
        memos: this.document.memos,
        highlightedTableIds: new Set(),
        highlightedRelationIds: new Set(),
        hoveredTableId: null,
        activeTableId: null,
        selection: { kind: 'none' },
        marqueeWorld: null,
        animationTimeMs: 0,
        viewportWidth: this.width,
        viewportHeight: this.height,
        currentCamera: this.camera,
        lodThresholds: this.lodThresholds,
        allBoxes,
      },
      options,
    )
  }

  destroy(): void {
    this.destroyed = true
    this.listeners.clear()
    if (this.rafId !== null) cancelAnimationFrame(this.rafId)
    if (this.zoomSettleTimer !== null) clearTimeout(this.zoomSettleTimer)
    this.resizeObserver.disconnect()
    this.unbindEvents()
    this.sceneCanvas.remove()
    this.overlayCanvas.remove()
  }

  private shapeTableForShowMode(table: ErdTable): ErdTable {
    if (this.showMode !== 'KEY_ONLY') return table
    return {
      ...table,
      columns: table.columns.filter(
        (c) => c.isPrimaryKey || c.isForeignKey || (this.diffMode !== 'off' && c.diff !== undefined),
      ),
    }
  }

  private computeVisibleSubset(): {
    readonly activeTables: readonly ErdTable[]
    readonly activeRelations: readonly ErdRelation[]
  } {
    let focusSet: Set<string> | null = null
    if (this.focusState) {
      focusSet = computeFocusTableIds(
        this.document.relations,
        this.focusState.tableId,
        this.focusState.depth,
      )
    }

    let diffKeepSet: Set<string> | null = null
    if (this.diffMode === 'only') {
      const changedIds = new Set<string>()
      for (const t of this.document.tables) {
        if (t.diff) changedIds.add(t.id)
      }
      for (const r of this.document.relations) {
        if (r.diff) {
          changedIds.add(r.sourceTable)
          changedIds.add(r.targetTable)
        }
      }
      diffKeepSet = new Set<string>(changedIds)
      for (const r of this.document.relations) {
        if (changedIds.has(r.sourceTable)) diffKeepSet.add(r.targetTable)
        if (changedIds.has(r.targetTable)) diffKeepSet.add(r.sourceTable)
      }
    }

    const activeTables: ErdTable[] = []
    const visibleSet = new Set<string>()
    for (const table of this.document.tables) {
      if (this.hiddenTableIds.has(table.id)) continue
      if (this.diffMode === 'off' && table.diff?.kind === 'removed') continue
      if (focusSet && !focusSet.has(table.id)) continue
      if (diffKeepSet && !diffKeepSet.has(table.id)) continue
      activeTables.push(this.shapeTableForShowMode(table))
      visibleSet.add(table.id)
    }

    const activeRelations = this.document.relations.filter(
      (r) =>
        visibleSet.has(r.sourceTable) &&
        visibleSet.has(r.targetTable) &&
        !(this.diffMode === 'off' && r.diff?.kind === 'removed'),
    )
    return { activeTables, activeRelations }
  }

  private rebuildIndexes(): void {
    this.tablesById.clear()
    this.tableMetricsById.clear()
    this.groupMetricsById.clear()
    this.groupedTableIds.clear()
    this.adjacencyByTable.clear()
    this.relationsById.clear()

    const fonts = {
      header: `600 13px ${this.renderer.theme.fontSans}`,
      column: `400 12px ${this.renderer.theme.fontSans}`,
      type: `400 11px ${this.renderer.theme.fontMono}`,
    }

    const { activeTables, activeRelations } = this.computeVisibleSubset()

    const tableEntries: { id: string; box: Box2D; payload: string }[] = []
    for (const table of activeTables) {
      this.tablesById.set(table.id, table)
      const metrics = computeTableMetrics(table, this.measureText, fonts)
      this.tableMetricsById.set(table.id, metrics)
      tableEntries.push({ id: table.id, box: metrics.box, payload: table.id })
    }
    this.tableIndex.bulkLoad(tableEntries)

    const relationEntries: { id: string; box: Box2D; payload: string }[] = []
    for (const rel of activeRelations) {
      const sm = this.tableMetricsById.get(rel.sourceTable)
      const tm = this.tableMetricsById.get(rel.targetTable)
      if (!sm || !tm) continue

      this.relationsById.set(rel.id, rel)
      const endpoints = resolveRelationEndpoints(rel, sm, tm, false)
      relationEntries.push({
        id: rel.id,
        box: computeRelationBounds(endpoints),
        payload: rel.id,
      })

      this.linkAdjacency(rel.sourceTable, rel.targetTable, rel.id)
      this.linkAdjacency(rel.targetTable, rel.sourceTable, rel.id)
    }
    this.relationIndex.bulkLoad(relationEntries)

    const groupHeaderFont = `600 13px ${this.renderer.theme.fontSans}`
    for (const group of this.document.groups) {
      for (const name of group.tableNames) {
        if (this.tablesById.has(name)) {
          this.groupedTableIds.add(name)
        }
      }
      const gm = computeGroupMetrics(
        group,
        this.tableMetricsById,
        this.tablesById,
        this.measureText,
        groupHeaderFont,
      )
      if (gm) {
        this.groupMetricsById.set(group.id, gm)
      }
    }

    this.memoIndex.bulkLoad(
      this.document.memos.map((m) => ({
        id: m.id,
        box: { x: m.x, y: m.y, width: m.width, height: m.height },
        payload: m.id,
      })),
    )
  }

  private linkAdjacency(from: string, to: string, relId: string): void {
    let entry = this.adjacencyByTable.get(from)
    if (!entry) {
      entry = { tables: new Set(), relations: new Set() }
      this.adjacencyByTable.set(from, entry)
    }
    entry.tables.add(to)
    entry.relations.add(relId)
  }

  private hitTest(world: Point2D): HitTarget {
    if (this.showGroups) {
      for (const group of this.document.groups) {
        const gm = this.groupMetricsById.get(group.id)
        if (gm && pointInBox(world, gm.headerBox)) {
          return { kind: 'group-header', groupId: group.id }
        }
      }
    }

    const memoHits = this.memoIndex.queryPoint(world)
    const topMemoId = memoHits[memoHits.length - 1]
    if (topMemoId) {
      return { kind: 'memo', memoId: topMemoId }
    }

    const tableHits = this.tableIndex.queryPoint(world)
    const topTableId = tableHits[tableHits.length - 1]
    if (topTableId) {
      const table = this.tablesById.get(topTableId)
      const metrics = this.tableMetricsById.get(topTableId)
      if (table && metrics) {
        const localY = world.y - metrics.box.y - metrics.headerHeight
        const rowIdx = Math.floor(localY / metrics.rowHeight)
        const col =
          localY >= 0 && rowIdx >= 0 && rowIdx < table.columns.length
            ? (table.columns[rowIdx]?.name ?? null)
            : null
        return { kind: 'table', tableId: topTableId, columnName: col }
      }
    }

    return { kind: 'none' }
  }

  private collectHighlights(): {
    readonly tables: Set<string>
    readonly relations: Set<string>
  } {
    const tables = new Set<string>()
    const relations = new Set<string>()

    for (const focal of [this.activeTableId, this.hoveredTableId]) {
      if (!focal) continue
      tables.add(focal)
      const adj = this.adjacencyByTable.get(focal)
      if (!adj) continue
      for (const t of adj.tables) tables.add(t)
      for (const r of adj.relations) relations.add(r)
    }

    return { tables, relations }
  }

  private markAllDirty(): void {
    this.sceneDirty = true
    this.overlayDirty = true
    this.scheduleFrame()
  }

  private scheduleZoomSettle(): void {
    if (this.zoomSettleTimer !== null) clearTimeout(this.zoomSettleTimer)
    this.zoomSettleTimer = setTimeout(() => {
      this.zoomSettleTimer = null
      if (!this.destroyed && this.camera.zoom >= CAMERA_LIMITS.DEFAULT_TABLE_NAME_ZOOM) {
        this.preferVectorTables = true
        this.sceneDirty = true
        this.scheduleFrame()
      }
    }, 110)
  }

  private scheduleFrame(): void {
    if (this.destroyed || this.rafId !== null) return
    this.rafId = requestAnimationFrame((now) => {
      this.rafId = null
      this.renderFrame(now)
    })
  }

  private renderFrame(now: number): void {
    const frameStart = performance.now()

    if (this.tween) {
      const elapsed = now - this.tween.startMs
      const progress = this.tween.durationMs <= 0 ? 1 : elapsed / this.tween.durationMs
      this.camera = lerpCamera(this.tween.from, this.tween.to, progress)
      this.sceneDirty = true
      this.overlayDirty = true
      if (progress >= 1) {
        this.camera = this.tween.to
        this.tween = null
        this.emitSnapshot()
      }
    }

    const lodTier = this.effectiveLodTier()
    const viewWorld = getViewportWorldBounds(this.width, this.height, this.camera, 120)

    const visibleTableList = this.tableIndex.queryRect(viewWorld)
    const visibleTableIds = new Set<string>(visibleTableList)

    const visibleRelationIds =
      lodTier === 'group-only' ? [] : this.relationIndex.queryRect(viewWorld)
    const visibleRelations: ErdRelation[] = []
    for (const relId of visibleRelationIds) {
      const rel = this.relationsById.get(relId)
      if (rel) visibleRelations.push(rel)
    }

    this.lastVisibleTables = visibleTableIds.size
    this.lastVisibleRelations = visibleRelations.length

    const highlights = this.collectHighlights()
    const marqueeWorld =
      this.drag?.kind === 'marquee'
        ? {
            x: Math.min(this.drag.startWorld.x, this.drag.currentWorld.x),
            y: Math.min(this.drag.startWorld.y, this.drag.currentWorld.y),
            width: Math.abs(this.drag.currentWorld.x - this.drag.startWorld.x),
            height: Math.abs(this.drag.currentWorld.y - this.drag.startWorld.y),
          }
        : null

    const input: RenderSceneInput = {
      width: this.width,
      height: this.height,
      dpr: this.dpr,
      camera: this.camera,
      lodTier,
      diffMode: this.diffMode,
      tables: Array.from(this.tablesById.values()),
      visibleTableIds,
      visibleRelations,
      groups: this.showGroups ? this.document.groups : [],
      groupMetricsById: this.showGroups ? this.groupMetricsById : new Map(),
      tableMetricsById: this.tableMetricsById,
      tablesById: this.tablesById,
      groupedTableIds: this.showGroups ? this.groupedTableIds : new Set(),
      memos: this.document.memos,
      highlightedTableIds: highlights.tables,
      highlightedRelationIds: highlights.relations,
      hoveredTableId: this.hoveredTableId,
      activeTableId: this.activeTableId,
      selection: this.selection,
      marqueeWorld,
      preferVectorTables: this.preferVectorTables,
      animationTimeMs: now,
    }

    if (this.sceneDirty) {
      this.renderer.renderScene(this.sceneCtx, input)
      this.sceneDirty = false
    }

    if (this.overlayDirty || (highlights.relations.size > 0 && lodTier !== 'group-only')) {
      this.renderer.renderOverlay(this.overlayCtx, input)
      this.overlayDirty = false
    }

    const elapsedMs = performance.now() - frameStart
    this.lastFrameMs = elapsedMs
    this.frameSamples.push(elapsedMs)
    if (this.frameSamples.length > 60) this.frameSamples.shift()

    this.fpsFrames += 1
    if (this.fpsWindowStart === 0) this.fpsWindowStart = now
    if (now - this.fpsWindowStart >= 400) {
      this.fps = Math.round((this.fpsFrames * 1000) / (now - this.fpsWindowStart))
      this.fpsFrames = 0
      this.fpsWindowStart = now
      this.onStats?.(this.getStats())
    } else if (this.tween === null && highlights.relations.size === 0) {
      this.onStats?.(this.getStats())
    }

    if (this.tween !== null || (highlights.relations.size > 0 && lodTier !== 'group-only')) {
      this.scheduleFrame()
    }
  }

  private getLocalScreenPoint(event: MouseEvent | PointerEvent | WheelEvent): Point2D {
    const rect = this.sceneCanvas.getBoundingClientRect()
    return {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
    }
  }

  private readonly handlePointerDown = (event: PointerEvent): void => {
    this.sceneCanvas.setPointerCapture(event.pointerId)
    const screen = this.getLocalScreenPoint(event)
    const world = screenToWorld(screen, this.camera)

    if (event.button === 1 || event.button === 2) {
      this.drag = { kind: 'pan', lastScreen: screen }
      return
    }

    const hit = this.hitTest(world)
    if (event.shiftKey && hit.kind === 'none') {
      this.drag = { kind: 'marquee', startWorld: world, currentWorld: world }
      this.overlayDirty = true
      this.scheduleFrame()
      return
    }

    if (hit.kind === 'table') {
      this.setActiveTable(hit.tableId)

      const alreadySelected =
        this.selection.kind === 'nodes' && this.selection.ids.has(hit.tableId)
      if (event.metaKey || event.ctrlKey || event.shiftKey) {
        const nextIds = new Set(
          this.selection.kind === 'nodes' ? this.selection.ids : [],
        )
        if (nextIds.has(hit.tableId)) nextIds.delete(hit.tableId)
        else nextIds.add(hit.tableId)
        this.selection =
          nextIds.size > 0 ? { kind: 'nodes', ids: nextIds } : { kind: 'none' }
      } else if (!alreadySelected) {
        this.selection = { kind: 'nodes', ids: new Set([hit.tableId]) }
      }
      this.onSelectionChange?.(this.selection)
      this.emitSnapshot()

      const dragIds =
        this.selection.kind === 'nodes' ? this.selection.ids : new Set([hit.tableId])
      const starts = new Map<string, Point2D>()
      for (const id of dragIds) {
        const t = this.tablesById.get(id)
        if (t) starts.set(id, { x: t.x, y: t.y })
      }
      this.drag = { kind: 'tables', originWorld: world, starts }
      this.overlayDirty = true
      this.scheduleFrame()
      return
    }

    if (hit.kind === 'group-header') {
      this.selection = { kind: 'group', groupId: hit.groupId }
      this.onSelectionChange?.(this.selection)
      this.markAllDirty()
      this.emitSnapshot()
      return
    }

    this.setActiveTable(null)
    this.selection = { kind: 'none' }
    this.onSelectionChange?.(this.selection)
    this.drag = { kind: 'pan', lastScreen: screen }
    this.overlayDirty = true
    this.scheduleFrame()
    this.emitSnapshot()
  }

  private readonly handlePointerMove = (event: PointerEvent): void => {
    const screen = this.getLocalScreenPoint(event)
    const world = screenToWorld(screen, this.camera)

    if (!this.drag) {
      const hit = this.hitTest(world)
      const nextHover = hit.kind === 'table' ? hit.tableId : null
      this.sceneCanvas.style.cursor =
        hit.kind === 'table' || hit.kind === 'group-header' ? 'pointer' : 'grab'
      if (nextHover !== this.hoveredTableId) {
        this.hoveredTableId = nextHover
        this.overlayDirty = true
        this.scheduleFrame()
        this.emitSnapshot()
      }
      return
    }

    if (this.drag.kind === 'pan') {
      const dx = screen.x - this.drag.lastScreen.x
      const dy = screen.y - this.drag.lastScreen.y
      this.drag = { kind: 'pan', lastScreen: screen }
      this.camera = panCamera(this.camera, dx, dy)
      this.tween = null
      this.preferVectorTables = false
      this.markAllDirty()
      return
    }

    if (this.drag.kind === 'marquee') {
      this.drag.currentWorld = world
      const box: Box2D = {
        x: Math.min(this.drag.startWorld.x, world.x),
        y: Math.min(this.drag.startWorld.y, world.y),
        width: Math.abs(world.x - this.drag.startWorld.x),
        height: Math.abs(world.y - this.drag.startWorld.y),
      }
      const caught = this.tableIndex.queryRect(box)
      this.selection =
        caught.length > 0 ? { kind: 'nodes', ids: new Set(caught) } : { kind: 'none' }
      this.onSelectionChange?.(this.selection)
      this.overlayDirty = true
      this.scheduleFrame()
      this.emitSnapshot()
      return
    }

    if (this.drag.kind === 'tables') {
      const dx = world.x - this.drag.originWorld.x
      const dy = world.y - this.drag.originWorld.y
      if (dx === 0 && dy === 0) return

      const movedIds = new Set<string>()
      const nextTables: ErdTable[] = this.document.tables.map((t) => {
        const start = this.drag?.kind === 'tables' ? this.drag.starts.get(t.id) : undefined
        if (!start) return t
        movedIds.add(t.id)
        return { ...t, x: start.x + dx, y: start.y + dy }
      })

      this.document = { ...this.document, tables: nextTables }
      for (const id of movedIds) {
        const adj = this.adjacencyByTable.get(id)
        if (adj) {
          for (const relId of adj.relations) {
            this.renderer.invalidateEdgeCache(relId)
          }
        }
      }
      this.rebuildIndexes()
      this.markAllDirty()
    }
  }

  private readonly handlePointerUp = (event: PointerEvent): void => {
    if (this.sceneCanvas.hasPointerCapture(event.pointerId)) {
      this.sceneCanvas.releasePointerCapture(event.pointerId)
    }
    if (this.drag) {
      const wasPan = this.drag.kind === 'pan'
      this.drag = null
      this.overlayDirty = true
      this.scheduleFrame()
      if (wasPan) this.emitSnapshot()
    }
  }

  private readonly handleWheel = (event: WheelEvent): void => {
    event.preventDefault()
    const screen = this.getLocalScreenPoint(event)
    const isPinch = event.ctrlKey || event.metaKey
    const intensity = isPinch ? 0.01 : 0.0018
    const zoomFactor = Math.exp(-event.deltaY * intensity)
    this.setCamera(zoomCameraAt(this.camera, this.camera.zoom * zoomFactor, screen))
  }

  private readonly handleContextMenu = (event: MouseEvent): void => {
    event.preventDefault()
  }

  private bindEvents(): void {
    this.sceneCanvas.addEventListener('pointerdown', this.handlePointerDown)
    this.sceneCanvas.addEventListener('pointermove', this.handlePointerMove)
    this.sceneCanvas.addEventListener('pointerup', this.handlePointerUp)
    this.sceneCanvas.addEventListener('pointercancel', this.handlePointerUp)
    this.sceneCanvas.addEventListener('wheel', this.handleWheel, { passive: false })
    this.sceneCanvas.addEventListener('contextmenu', this.handleContextMenu)
  }

  private unbindEvents(): void {
    this.sceneCanvas.removeEventListener('pointerdown', this.handlePointerDown)
    this.sceneCanvas.removeEventListener('pointermove', this.handlePointerMove)
    this.sceneCanvas.removeEventListener('pointerup', this.handlePointerUp)
    this.sceneCanvas.removeEventListener('pointercancel', this.handlePointerUp)
    this.sceneCanvas.removeEventListener('wheel', this.handleWheel)
    this.sceneCanvas.removeEventListener('contextmenu', this.handleContextMenu)
  }
}
