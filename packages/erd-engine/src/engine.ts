import {
  type GroupsDocument,
  LAYOUT_METRICS,
  type LayoutDocument,
  type MemosDocument,
} from '@crowfoot/schema'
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
  boxesIntersect,
  computeGroupMetrics,
  computeRelationBounds,
  computeTableMetrics,
  createCanvasTextMeasurer,
  pointInBox,
  resolveRelationEndpoints,
  type TextMeasurer,
  unionBoxes,
} from './geometry.ts'
import {
  addRelationInDoc,
  applyMemoResize,
  applySchemaEditsToDoc,
  attachCrowfootConsoleHelpers,
  CommandHistory,
  cursorForResizeHandle,
  deleteColumnInDoc,
  deleteRelationInDoc,
  type EditableColumnInput,
  type EditableRelationInput,
  hitTestMemoHandle,
  type SchemaEditsState,
  updateTableCommentInDoc,
  upsertColumnInDoc,
} from './interaction/index.ts'
import { settleOverlaps } from './layout/settleOverlaps.ts'
import {
  Canvas2DRenderer,
  getCollapsedTableBox,
  type RenderSceneInput,
} from './renderer.ts'
import { SpatialIndex } from './spatial.ts'
import { DEFAULT_THEME, type ErdTheme } from './theme.ts'
import type {
  Box2D,
  ConnectingState,
  ConnectionCompleteEvent,
  ContextMenuEvent,
  DiffDisplayMode,
  EngineSnapshot,
  EngineStats,
  ErdCamera,
  ErdDocument,
  ErdGroup,
  ErdMemo,
  ErdRelation,
  ErdTable,
  FocusDepth,
  FocusState,
  GroupMetrics,
  GroupPreviewState,
  HitTarget,
  LodThresholds,
  LodTier,
  Point2D,
  ResizeHandle,
  SelectionState,
  ShowMode,
  TableMetrics,
  TintColorKey,
} from './types.ts'

export type ErdEngineOptions = {
  readonly theme?: ErdTheme
  readonly lodThresholds?: LodThresholds
  readonly onStats?: (stats: EngineStats) => void
  readonly onSelectionChange?: (selection: SelectionState) => void
  readonly onActiveTableChange?: (tableId: string | null) => void
  readonly onContextMenu?: (event: ContextMenuEvent) => void
  readonly onConnectionComplete?: (event: ConnectionCompleteEvent) => void
  readonly attachConsoleHelpers?: boolean
}

type EditableSlice = {
  readonly tables: readonly ErdTable[]
  readonly relations: readonly ErdRelation[]
  readonly groups: readonly ErdGroup[]
  readonly memos: readonly ErdMemo[]
}

type CameraTween = {
  readonly from: ErdCamera
  readonly to: ErdCamera
  readonly startMs: number
  readonly durationMs: number
}

type DragInteraction =
  | { readonly kind: 'pan'; readonly lastScreen: Point2D }
  | {
      readonly kind: 'marquee'
      readonly startWorld: Point2D
      currentWorld: Point2D
    }
  | {
      readonly kind: 'nodes'
      readonly originWorld: Point2D
      readonly tableStarts: ReadonlyMap<string, Point2D>
      readonly memoStarts: ReadonlyMap<string, Point2D>
      readonly beforeSlice: EditableSlice
      hasMoved: boolean
    }
  | {
      readonly kind: 'group'
      readonly groupId: string
      readonly originWorld: Point2D
      readonly tableStarts: ReadonlyMap<string, Point2D>
      readonly beforeSlice: EditableSlice
      hasMoved: boolean
    }
  | {
      readonly kind: 'memo-resize'
      readonly memoId: string
      readonly handle: ResizeHandle
      readonly originWorld: Point2D
      readonly startBox: Box2D
      readonly beforeSlice: EditableSlice
      hasMoved: boolean
    }

const ZOOM_STEP_FACTOR = 1.25

const EMPTY_DOC: ErdDocument = {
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

const generateEntityId = (prefix: string): string =>
  `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`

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
  private onContextMenu?: (event: ContextMenuEvent) => void
  private onConnectionComplete?: (event: ConnectionCompleteEvent) => void
  private readonly detachConsoleHelpers: (() => void) | null = null

  private readonly listeners = new Set<() => void>()
  private readonly cameraListeners = new Set<(camera: ErdCamera) => void>()
  private readonly history = new CommandHistory<EditableSlice>(100)
  private snapshot: EngineSnapshot

  private width = 1
  private height = 1
  private dpr = 1

  private baseDocument: ErdDocument = EMPTY_DOC
  private document: ErdDocument = EMPTY_DOC
  private documentVersion = 0

  private tablesById = new Map<string, ErdTable>()
  private tableMetricsById = new Map<string, TableMetrics>()
  private groupMetricsById = new Map<string, GroupMetrics>()
  private groupedTableIds = new Set<string>()
  private adjacencyByTable = new Map<
    string,
    { tables: Set<string>; relations: Set<string> }
  >()
  private relationsById = new Map<string, ErdRelation>()
  private memosById = new Map<string, ErdMemo>()

  private readonly tableIndex = new SpatialIndex<string>()
  private readonly relationIndex = new SpatialIndex<string>()
  private readonly memoIndex = new SpatialIndex<string>()

  private camera: ErdCamera = { x: 0, y: 0, zoom: 1 }
  private tween: CameraTween | null = null
  private editMode = false
  private diffMode: DiffDisplayMode = 'overlay'
  private showMode: ShowMode = 'ALL_FIELDS'
  private showGroups = true
  private focusState: FocusState = null
  private hiddenTableIds = new Set<string>()
  private hoveredTableId: string | null = null
  private activeTableId: string | null = null
  private selection: SelectionState = { kind: 'none' }
  private editingMemoId: string | null = null
  private groupPreview: GroupPreviewState = null
  private connecting: ConnectingState = null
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
  private readonly detachFontListeners: (() => void) | null = null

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
    this.onContextMenu = options.onContextMenu
    this.onConnectionComplete = options.onConnectionComplete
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

    if (
      options.attachConsoleHelpers !== false &&
      typeof window !== 'undefined'
    ) {
      this.detachConsoleHelpers = attachCrowfootConsoleHelpers(this)
    }

    this.bindEvents()
    this.detachFontListeners = this.bindFontLoadRefresh()
  }

  private bindFontLoadRefresh(): (() => void) | null {
    if (typeof document === 'undefined' || !('fonts' in document)) return null
    const fontSet = document.fonts
    if (!fontSet) return null

    const handleFontsLoaded = () => {
      if (this.destroyed) return
      this.measureText.clear?.()
      this.renderer.invalidateTableCache()
      this.renderer.invalidateEdgeCache()
      this.rebuildIndexes()
      this.markAllDirty()
    }

    void fontSet.ready.then(handleFontsLoaded)

    if (typeof fontSet.addEventListener === 'function') {
      fontSet.addEventListener('loadingdone', handleFontsLoaded)
      return () => {
        fontSet.removeEventListener('loadingdone', handleFontsLoaded)
      }
    }
    return null
  }

  /** React `useSyncExternalStore`-compatible subscription API. */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /** Direct 60fps camera subscription for DOM overlays (zero React shell re-renders). */
  readonly subscribeCamera = (
    listener: (camera: ErdCamera) => void,
  ): (() => void) => {
    this.cameraListeners.add(listener)
    return () => {
      this.cameraListeners.delete(listener)
    }
  }

  /** Returns an immutable snapshot reference for `useSyncExternalStore`. */
  readonly getSnapshot = (): EngineSnapshot => this.snapshot

  setContextMenuHandler(
    handler: ((event: ContextMenuEvent) => void) | undefined,
  ): void {
    this.onContextMenu = handler
  }

  setConnectionCompleteHandler(
    handler: ((event: ConnectionCompleteEvent) => void) | undefined,
  ): void {
    this.onConnectionComplete = handler
  }

  private notifyCameraListeners(): void {
    if (this.cameraListeners.size === 0) return
    for (const listener of this.cameraListeners) {
      listener(this.camera)
    }
  }

  private captureEditableSlice(): EditableSlice {
    return {
      tables: this.document.tables,
      relations: this.document.relations,
      groups: this.document.groups,
      memos: this.document.memos,
    }
  }

  private restoreEditableSlice(slice: EditableSlice): void {
    this.document = {
      ...this.document,
      tables: slice.tables,
      relations: slice.relations,
      groups: slice.groups,
      memos: slice.memos,
    }
    if (
      this.editingMemoId &&
      !slice.memos.some((m) => m.id === this.editingMemoId)
    ) {
      this.editingMemoId = null
    }
    if (this.selection.kind === 'group') {
      const selectedGroupId = this.selection.groupId
      if (!slice.groups.some((g) => g.id === selectedGroupId)) {
        this.selection = { kind: 'none' }
      }
    }
    this.renderer.invalidateTableCache()
    this.renderer.invalidateEdgeCache()
    this.rebuildIndexes()
    this.documentVersion += 1
    this.markAllDirty()
    this.emitSnapshot()
  }

  private commitDocumentMutation(
    nextDoc: ErdDocument,
    options: {
      readonly recordHistory?: boolean
      readonly invalidateTables?: boolean
    } = {},
  ): void {
    if (nextDoc === this.document) return
    if (options.recordHistory !== false) {
      this.history.push(this.captureEditableSlice())
    }
    this.document = nextDoc
    if (options.invalidateTables) {
      this.renderer.invalidateTableCache()
    }
    this.renderer.invalidateEdgeCache()
    this.rebuildIndexes()
    this.documentVersion += 1
    this.markAllDirty()
    this.emitSnapshot()
  }

  private buildSnapshot(): EngineSnapshot {
    const selectedTableIds: string[] = []
    const selectedMemoIds: string[] = []
    if (this.selection.kind === 'nodes') {
      for (const id of this.selection.ids) {
        if (this.memosById.has(id)) selectedMemoIds.push(id)
        else selectedTableIds.push(id)
      }
    }
    const selectedGroupId =
      this.selection.kind === 'group' ? this.selection.groupId : null

    const tableVisibility: Record<string, boolean> = {}
    for (const t of this.document.tables) {
      tableVisibility[t.id] = this.tablesById.has(t.id)
    }

    return {
      zoom: this.camera.zoom,
      lodTier: this.effectiveLodTier(),
      editMode: this.editMode,
      activeTableId: this.activeTableId,
      hoveredTableId: this.hoveredTableId,
      selectedTableIds,
      selectedMemoIds,
      selectedGroupId,
      editingMemoId: this.editingMemoId,
      connectingFrom: this.connecting
        ? {
            sourceTableId: this.connecting.sourceTableId,
            sourceColumnName: this.connecting.sourceColumnName,
          }
        : null,
      canUndo: this.history.canUndo(),
      canRedo: this.history.canRedo(),
      documentVersion: this.documentVersion,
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

  getBaseDocument(): ErdDocument {
    return this.baseDocument
  }

  setDocument(doc: ErdDocument): void {
    this.baseDocument = doc
    this.document = doc
    this.documentVersion += 1
    this.history.clear()
    this.diffMode = doc.diff.mode
    this.focusState = null
    this.hiddenTableIds.clear()
    for (const t of doc.tables) {
      if (t.hidden) this.hiddenTableIds.add(t.id)
    }
    this.hoveredTableId = null
    this.activeTableId = null
    this.editingMemoId = null
    this.groupPreview = null
    this.connecting = null
    this.selection = { kind: 'none' }
    this.renderer.invalidateTableCache()
    this.renderer.invalidateEdgeCache()

    this.rebuildIndexes()
    this.fitView(0)
    this.emitSnapshot()
  }

  // ── Edit Mode & Selection ──────────────────────────────────────────────

  setEditMode(enabled: boolean): void {
    if (this.editMode === enabled) return
    this.editMode = enabled
    if (!enabled) {
      this.editingMemoId = null
      this.groupPreview = null
      this.connecting = null
    }
    this.overlayDirty = true
    this.scheduleFrame()
    this.emitSnapshot()
  }

  isEditMode(): boolean {
    return this.editMode
  }

  getSelection(): SelectionState {
    return this.selection
  }

  setSelection(selection: SelectionState): void {
    this.selection = selection
    this.onSelectionChange?.(selection)
    this.overlayDirty = true
    this.scheduleFrame()
    this.emitSnapshot()
  }

  clearSelection(): void {
    if (this.selection.kind === 'none') return
    this.setSelection({ kind: 'none' })
  }

  // ── Undo / Redo (In-Memory Command History, max 100 steps) ─────────────

  canUndo(): boolean {
    return this.history.canUndo()
  }

  canRedo(): boolean {
    return this.history.canRedo()
  }

  undo(): boolean {
    const previous = this.history.undo(this.captureEditableSlice())
    if (!previous) return false
    this.restoreEditableSlice(previous)
    return true
  }

  redo(): boolean {
    const next = this.history.redo(this.captureEditableSlice())
    if (!next) return false
    this.restoreEditableSlice(next)
    return true
  }

  // ── Positions, Colors, Groups ──────────────────────────────────────────

  /**
   * Updates table coordinates in-place (e.g. after ELK Worker Tidy Up) while
   * preserving active table, diff mode, show mode, focus state, and visibility.
   */
  applyTablePositions(
    positions: Readonly<Record<string, Point2D>>,
    options: {
      readonly fit?: boolean
      readonly durationMs?: number
      readonly recordHistory?: boolean
    } = {},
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

    if (options.recordHistory) {
      this.history.push(this.captureEditableSlice())
    }
    this.document = { ...this.document, tables: nextTables }
    this.documentVersion += 1
    this.renderer.invalidateEdgeCache()
    this.rebuildIndexes()
    if (options.fit !== false) {
      this.fitView(options.durationMs ?? 260)
    } else {
      this.markAllDirty()
    }
    this.emitSnapshot()
  }

  setTablesColor(
    tableIds: readonly string[],
    color: TintColorKey | undefined,
  ): void {
    const idSet = new Set(tableIds)
    if (idSet.size === 0) return

    let changed = false
    const nextTables = this.document.tables.map((table) => {
      if (!idSet.has(table.id) || table.color === color) return table
      changed = true
      return { ...table, color }
    })
    if (!changed) return

    this.commitDocumentMutation(
      { ...this.document, tables: nextTables },
      { invalidateTables: true },
    )
  }

  setGroupPreview(preview: GroupPreviewState): void {
    this.groupPreview = preview
    this.overlayDirty = true
    this.scheduleFrame()
  }

  createGroup(
    name: string,
    tableIds: readonly string[],
    color: TintColorKey = 'sky',
  ): ErdGroup | null {
    const validIds = Array.from(
      new Set(
        tableIds.filter((id) => this.document.tables.some((t) => t.id === id)),
      ),
    )
    if (validIds.length === 0) return null

    const claimed = new Set(validIds)
    const prunedGroups = this.document.groups
      .map((g) => ({
        ...g,
        tableNames: g.tableNames.filter((t) => !claimed.has(t)),
      }))
      .filter((g) => g.tableNames.length > 0)

    const created: ErdGroup = {
      id: generateEntityId('grp'),
      name: name.trim() || 'New Group',
      tableNames: validIds,
      color,
    }

    this.groupPreview = null
    this.commitDocumentMutation({
      ...this.document,
      groups: [...prunedGroups, created],
    })
    this.setSelection({ kind: 'group', groupId: created.id })
    return created
  }

  updateGroup(
    groupId: string,
    patch: Partial<Pick<ErdGroup, 'name' | 'color'>>,
  ): void {
    let changed = false
    const nextGroups = this.document.groups.map((g) => {
      if (g.id !== groupId) return g
      const nextName =
        patch.name !== undefined ? patch.name.trim() || g.name : g.name
      const nextColor = 'color' in patch ? patch.color : g.color
      if (nextName === g.name && nextColor === g.color) return g
      changed = true
      return { ...g, name: nextName, color: nextColor }
    })
    if (!changed) return
    this.commitDocumentMutation({ ...this.document, groups: nextGroups })
  }

  addTablesToGroup(groupId: string, tableIds: readonly string[]): void {
    const target = this.document.groups.find((g) => g.id === groupId)
    if (!target || tableIds.length === 0) return

    const adding = new Set(
      tableIds.filter((id) => this.document.tables.some((t) => t.id === id)),
    )
    if (adding.size === 0) return

    const nextGroups = this.document.groups
      .map((g) => {
        if (g.id === groupId) {
          const merged = Array.from(new Set([...g.tableNames, ...adding]))
          return { ...g, tableNames: merged }
        }
        return {
          ...g,
          tableNames: g.tableNames.filter((t) => !adding.has(t)),
        }
      })
      .filter((g) => g.tableNames.length > 0)

    this.groupPreview = null
    this.commitDocumentMutation({ ...this.document, groups: nextGroups })
  }

  removeTablesFromGroup(tableIds: readonly string[], groupId?: string): void {
    const removing = new Set(tableIds)
    if (removing.size === 0) return

    let changed = false
    const nextGroups = this.document.groups
      .map((g) => {
        if (groupId && g.id !== groupId) return g
        const filtered = g.tableNames.filter((t) => !removing.has(t))
        if (filtered.length !== g.tableNames.length) changed = true
        return { ...g, tableNames: filtered }
      })
      .filter((g) => g.tableNames.length > 0)

    if (!changed) return
    this.commitDocumentMutation({ ...this.document, groups: nextGroups })
  }

  deleteGroup(groupId: string): void {
    const nextGroups = this.document.groups.filter((g) => g.id !== groupId)
    if (nextGroups.length === this.document.groups.length) return
    if (this.selection.kind === 'group' && this.selection.groupId === groupId) {
      this.selection = { kind: 'none' }
      this.onSelectionChange?.(this.selection)
    }
    this.commitDocumentMutation({ ...this.document, groups: nextGroups })
  }

  selectGroupMembers(groupId: string): void {
    const group = this.document.groups.find((g) => g.id === groupId)
    if (!group) return
    const visibleMembers = group.tableNames.filter((id) =>
      this.tablesById.has(id),
    )
    if (visibleMembers.length === 0) return
    this.setSelection({ kind: 'nodes', ids: new Set(visibleMembers) })
  }

  // ── Memo CRUD & Inline Editing ─────────────────────────────────────────

  addMemo(
    input: Partial<
      Pick<
        ErdMemo,
        'x' | 'y' | 'width' | 'height' | 'text' | 'color' | 'fontSize'
      >
    > = {},
  ): ErdMemo {
    const centerWorld = screenToWorld(
      { x: this.width * 0.5, y: this.height * 0.5 },
      this.camera,
    )
    const width = Math.max(LAYOUT_METRICS.MIN_MEMO_WIDTH, input.width ?? 240)
    const height = Math.max(LAYOUT_METRICS.MIN_MEMO_HEIGHT, input.height ?? 140)
    const memo: ErdMemo = {
      id: generateEntityId('memo'),
      text: input.text ?? 'New memo',
      x: Math.round(input.x ?? centerWorld.x - width * 0.5),
      y: Math.round(input.y ?? centerWorld.y - height * 0.5),
      width,
      height,
      fontSize: input.fontSize ?? LAYOUT_METRICS.DEFAULT_MEMO_FONT_SIZE,
      color: input.color ?? 'gold',
    }

    this.commitDocumentMutation({
      ...this.document,
      memos: [...this.document.memos, memo],
    })
    this.setSelection({ kind: 'nodes', ids: new Set([memo.id]) })
    return memo
  }

  updateMemo(
    memoId: string,
    patch: Partial<
      Pick<
        ErdMemo,
        'text' | 'x' | 'y' | 'width' | 'height' | 'color' | 'fontSize'
      >
    >,
    options: { readonly recordHistory?: boolean } = {},
  ): void {
    let changed = false
    const nextMemos = this.document.memos.map((m) => {
      if (m.id !== memoId) return m
      const next: ErdMemo = {
        ...m,
        ...patch,
        width:
          patch.width !== undefined
            ? Math.max(LAYOUT_METRICS.MIN_MEMO_WIDTH, Math.round(patch.width))
            : m.width,
        height:
          patch.height !== undefined
            ? Math.max(LAYOUT_METRICS.MIN_MEMO_HEIGHT, Math.round(patch.height))
            : m.height,
      }
      if (
        next.text === m.text &&
        next.x === m.x &&
        next.y === m.y &&
        next.width === m.width &&
        next.height === m.height &&
        next.color === m.color &&
        next.fontSize === m.fontSize
      ) {
        return m
      }
      changed = true
      return next
    })
    if (!changed) return

    this.commitDocumentMutation(
      { ...this.document, memos: nextMemos },
      { recordHistory: options.recordHistory },
    )
  }

  setMemosColor(
    memoIds: readonly string[],
    color: TintColorKey | undefined,
  ): void {
    const idSet = new Set(memoIds)
    if (idSet.size === 0) return

    let changed = false
    const nextMemos = this.document.memos.map((m) => {
      if (!idSet.has(m.id) || m.color === color) return m
      changed = true
      return { ...m, color }
    })
    if (!changed) return
    this.commitDocumentMutation({ ...this.document, memos: nextMemos })
  }

  deleteMemos(memoIds: readonly string[]): void {
    const idSet = new Set(memoIds)
    if (idSet.size === 0) return
    const nextMemos = this.document.memos.filter((m) => !idSet.has(m.id))
    if (nextMemos.length === this.document.memos.length) return

    if (this.editingMemoId && idSet.has(this.editingMemoId)) {
      this.editingMemoId = null
    }
    if (this.selection.kind === 'nodes') {
      const remaining = new Set(
        Array.from(this.selection.ids).filter((id) => !idSet.has(id)),
      )
      this.selection =
        remaining.size > 0
          ? { kind: 'nodes', ids: remaining }
          : { kind: 'none' }
      this.onSelectionChange?.(this.selection)
    }
    this.commitDocumentMutation({ ...this.document, memos: nextMemos })
  }

  duplicateMemos(memoIds: readonly string[]): readonly ErdMemo[] {
    const originals = this.document.memos.filter((m) => memoIds.includes(m.id))
    if (originals.length === 0) return []

    const copies: ErdMemo[] = originals.map((m) => ({
      ...m,
      id: generateEntityId('memo'),
      x: m.x + 28,
      y: m.y + 28,
    }))

    this.commitDocumentMutation({
      ...this.document,
      memos: [...this.document.memos, ...copies],
    })
    this.setSelection({ kind: 'nodes', ids: new Set(copies.map((c) => c.id)) })
    return copies
  }

  setEditingMemo(memoId: string | null): void {
    if (memoId !== null && !this.memosById.has(memoId)) return
    if (this.editingMemoId === memoId) return
    this.editingMemoId = memoId
    this.markAllDirty()
    this.emitSnapshot()
  }

  getMemoScreenRect(memoId: string): Box2D | null {
    const memo = this.memosById.get(memoId)
    if (!memo) return null
    const tl = worldToScreen({ x: memo.x, y: memo.y }, this.camera)
    const br = worldToScreen(
      { x: memo.x + memo.width, y: memo.y + memo.height },
      this.camera,
    )
    return {
      x: tl.x,
      y: tl.y,
      width: br.x - tl.x,
      height: br.y - tl.y,
    }
  }

  // ── Connection Gesture (Interactive FK Linking) ────────────────────────

  startConnection(
    sourceTableId: string,
    sourceColumnName: string | null = null,
  ): void {
    const metrics = this.tableMetricsById.get(sourceTableId)
    if (!metrics) return
    this.connecting = {
      sourceTableId,
      sourceColumnName,
      cursorWorld: {
        x: metrics.box.x + metrics.box.width + 24,
        y: metrics.box.y + metrics.headerHeight * 0.5,
      },
    }
    this.overlayDirty = true
    this.scheduleFrame()
    this.emitSnapshot()
  }

  cancelConnection(): void {
    if (!this.connecting) return
    this.connecting = null
    this.overlayDirty = true
    this.scheduleFrame()
    this.emitSnapshot()
  }

  // ── In-Place Schema Editing (TableEditor + Auto settleOverlaps) ────────

  private settleAfterTableResize(
    doc: ErdDocument,
    editedTableId: string,
  ): ErdDocument {
    const fonts = {
      header: `600 13px ${this.renderer.theme.fontSans}`,
      column: `400 12px ${this.renderer.theme.fontSans}`,
      type: `400 11px ${this.renderer.theme.fontMono}`,
    }

    const boxes = doc.tables.map((t) => {
      const m = computeTableMetrics(t, this.measureText, fonts)
      return {
        id: t.id,
        x: m.box.x,
        y: m.box.y,
        width: m.box.width,
        height: m.box.height,
      }
    })

    const editedBox = boxes.find((b) => b.id === editedTableId)
    if (!editedBox) return doc

    const hasOverlap = boxes.some(
      (other) => other.id !== editedTableId && boxesIntersect(editedBox, other),
    )
    if (!hasOverlap) return doc

    const settled = settleOverlaps(boxes, {
      gap: LAYOUT_METRICS.STACK_GAP,
      pinnedIds: new Set([editedTableId]),
    })
    if (settled.overlapsResolved === 0) return doc

    return {
      ...doc,
      tables: doc.tables.map((t) => {
        const nextPos = settled.positions[t.id]
        return nextPos ? { ...t, x: nextPos.x, y: nextPos.y } : t
      }),
    }
  }

  updateTableComment(tableId: string, comment: string | null): void {
    const nextDoc = updateTableCommentInDoc(this.document, tableId, comment)
    this.commitDocumentMutation(nextDoc)
  }

  upsertTableColumn(
    tableId: string,
    column: EditableColumnInput,
    originalName?: string,
  ): void {
    const updated = upsertColumnInDoc(
      this.document,
      tableId,
      column,
      originalName,
    )
    if (updated === this.document) return
    const settled = this.settleAfterTableResize(updated, tableId)
    this.commitDocumentMutation(settled, { invalidateTables: true })
  }

  deleteTableColumn(tableId: string, columnName: string): void {
    const updated = deleteColumnInDoc(this.document, tableId, columnName)
    this.commitDocumentMutation(updated, { invalidateTables: true })
  }

  addRelation(input: EditableRelationInput): ErdRelation | null {
    const { doc: updated, relation } = addRelationInDoc(this.document, input)
    if (!relation) return null
    this.commitDocumentMutation(updated, { invalidateTables: true })
    return relation
  }

  deleteRelation(relationId: string): void {
    const updated = deleteRelationInDoc(this.document, relationId)
    this.commitDocumentMutation(updated, { invalidateTables: true })
  }

  applySchemaEdits(
    edits: SchemaEditsState,
    options: { readonly recordHistory?: boolean } = {},
  ): void {
    const updated = applySchemaEditsToDoc(this.document, edits)
    this.commitDocumentMutation(updated, {
      recordHistory: options.recordHistory ?? false,
      invalidateTables: true,
    })
  }

  // ── Export / Import Helpers (URL Sync & window.crowfoot*) ──────────────

  exportLayoutDocument(): LayoutDocument {
    const out: Record<string, { x: number; y: number; color?: TintColorKey }> =
      {}
    for (const table of this.document.tables) {
      out[table.id] = {
        x: Math.round(table.x),
        y: Math.round(table.y),
        ...(table.color ? { color: table.color } : {}),
      }
    }
    return out
  }

  exportGroupsDocument(): GroupsDocument {
    return this.document.groups.map((g) => ({
      id: g.id,
      name: g.name,
      tableNames: [...g.tableNames],
      ...(g.color ? { color: g.color } : {}),
    }))
  }

  exportMemosDocument(): MemosDocument {
    return this.document.memos.map((m) => ({
      id: m.id,
      text: m.text,
      x: Math.round(m.x),
      y: Math.round(m.y),
      width: Math.round(m.width),
      height: Math.round(m.height),
      fontSize: m.fontSize,
      ...(m.color ? { color: m.color } : {}),
    }))
  }

  applyLayoutDocument(
    layout: LayoutDocument,
    options: { readonly recordHistory?: boolean } = {},
  ): void {
    let changed = false
    const nextTables = this.document.tables.map((t) => {
      const entry = layout[t.id]
      if (!entry) return t
      const nextColor = entry.color !== undefined ? entry.color : t.color
      if (t.x === entry.x && t.y === entry.y && t.color === nextColor) return t
      changed = true
      return { ...t, x: entry.x, y: entry.y, color: nextColor }
    })
    if (!changed) return
    this.commitDocumentMutation(
      { ...this.document, tables: nextTables },
      { recordHistory: options.recordHistory ?? true, invalidateTables: true },
    )
  }

  applyGroupsDocument(
    groups: GroupsDocument,
    options: { readonly recordHistory?: boolean } = {},
  ): void {
    const nextGroups: ErdGroup[] = groups.map((g) => ({
      id: g.id,
      name: g.name,
      tableNames: [...g.tableNames],
      color: g.color,
    }))
    this.commitDocumentMutation(
      { ...this.document, groups: nextGroups },
      { recordHistory: options.recordHistory ?? true },
    )
  }

  applyMemosDocument(
    memos: MemosDocument,
    options: { readonly recordHistory?: boolean } = {},
  ): void {
    const nextMemos: ErdMemo[] = memos.map((m) => ({
      id: m.id,
      text: m.text,
      x: m.x,
      y: m.y,
      width: Math.max(LAYOUT_METRICS.MIN_MEMO_WIDTH, m.width),
      height: Math.max(LAYOUT_METRICS.MIN_MEMO_HEIGHT, m.height),
      fontSize: m.fontSize,
      color: m.color,
    }))
    this.commitDocumentMutation(
      { ...this.document, memos: nextMemos },
      { recordHistory: options.recordHistory ?? true },
    )
  }

  // ── Display Mode, Visibility, Focus, Camera ────────────────────────────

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

  hideTables(tableIds: readonly string[]): void {
    let changed = false
    for (const id of tableIds) {
      if (!this.hiddenTableIds.has(id)) {
        this.hiddenTableIds.add(id)
        changed = true
      }
    }
    if (!changed) return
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
    this.notifyCameraListeners()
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
      this.notifyCameraListeners()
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

  resetZoom(): void {
    const center: Point2D = { x: this.width * 0.5, y: this.height * 0.5 }
    this.setCamera(zoomCameraAt(this.camera, 1, center))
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

  getGroupHeaderScreenPoint(groupId: string): Point2D | null {
    const gm = this.groupMetricsById.get(groupId)
    if (!gm) return null
    return worldToScreen(
      {
        x: gm.headerBox.x + gm.headerBox.width * 0.5,
        y: gm.headerBox.y + gm.headerBox.height * 0.5,
      },
      this.camera,
    )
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
      allBoxes.push({
        x: memo.x,
        y: memo.y,
        width: memo.width,
        height: memo.height,
      })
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
    this.cameraListeners.clear()
    this.detachConsoleHelpers?.()
    this.detachFontListeners?.()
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
        (c) =>
          c.isPrimaryKey ||
          c.isForeignKey ||
          (this.diffMode !== 'off' && c.diff !== undefined),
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
    this.memosById.clear()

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

    for (const memo of this.document.memos) {
      this.memosById.set(memo.id, memo)
    }

    this.memoIndex.bulkLoad(
      this.document.memos.map((m) => ({
        id: m.id,
        box: { x: m.x, y: m.y, width: m.width, height: m.height },
        payload: m.id,
      })),
    )
  }

  /**
   * Ultra-fast incremental update during drag (< 1ms on 300 tables):
   * avoids re-measuring text or rebuilding spatial trees until pointerup.
   */
  private applyFastDragTranslation(
    tableStarts: ReadonlyMap<string, Point2D>,
    memoStarts: ReadonlyMap<string, Point2D>,
    dx: number,
    dy: number,
  ): void {
    const movedTableIds = new Set<string>()
    if (tableStarts.size > 0) {
      const nextTables: ErdTable[] = this.document.tables.map((t) => {
        const start = tableStarts.get(t.id)
        if (!start) return t
        movedTableIds.add(t.id)
        const updated: ErdTable = {
          ...t,
          x: Math.round(start.x + dx),
          y: Math.round(start.y + dy),
        }
        const existingVisible = this.tablesById.get(t.id)
        if (existingVisible) {
          this.tablesById.set(t.id, {
            ...existingVisible,
            x: updated.x,
            y: updated.y,
          })
        }
        const metrics = this.tableMetricsById.get(t.id)
        if (metrics) {
          this.tableMetricsById.set(t.id, {
            ...metrics,
            box: { ...metrics.box, x: updated.x, y: updated.y },
          })
        }
        return updated
      })
      this.document = { ...this.document, tables: nextTables }

      for (const id of movedTableIds) {
        const adj = this.adjacencyByTable.get(id)
        if (adj) {
          for (const relId of adj.relations) {
            this.renderer.invalidateEdgeCache(relId)
          }
        }
      }

      const groupHeaderFont = `600 13px ${this.renderer.theme.fontSans}`
      for (const group of this.document.groups) {
        if (!group.tableNames.some((name) => movedTableIds.has(name))) continue
        const gm = computeGroupMetrics(
          group,
          this.tableMetricsById,
          this.tablesById,
          this.measureText,
          groupHeaderFont,
        )
        if (gm) this.groupMetricsById.set(group.id, gm)
      }
    }

    if (memoStarts.size > 0) {
      const nextMemos = this.document.memos.map((m) => {
        const start = memoStarts.get(m.id)
        if (!start) return m
        const updated: ErdMemo = {
          ...m,
          x: Math.round(start.x + dx),
          y: Math.round(start.y + dy),
        }
        this.memosById.set(m.id, updated)
        return updated
      })
      this.document = { ...this.document, memos: nextMemos }
    }

    this.markAllDirty()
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

  hitTestWorld(world: Point2D): HitTarget {
    // 1. Selected memo 8-direction resize handles take priority in edit mode
    if (this.editMode && this.selection.kind === 'nodes') {
      for (let i = this.document.memos.length - 1; i >= 0; i--) {
        const memo = this.document.memos[i]
        if (!memo || !this.selection.ids.has(memo.id)) continue
        const handle = hitTestMemoHandle(world, memo, this.camera.zoom)
        if (handle) {
          return { kind: 'memo-handle', memoId: memo.id, handle }
        }
      }
    }

    // 2. Group headers
    if (this.showGroups) {
      for (const group of this.document.groups) {
        const gm = this.groupMetricsById.get(group.id)
        if (gm && pointInBox(world, gm.headerBox)) {
          return { kind: 'group-header', groupId: group.id }
        }
      }
    }

    // 3. Memos
    const memoHits = this.memoIndex.queryPoint(world)
    const topMemoId = memoHits[memoHits.length - 1]
    if (topMemoId) {
      return { kind: 'memo', memoId: topMemoId }
    }

    // 4. Tables & columns
    const lodTier = this.effectiveLodTier()
    const tableHits = this.tableIndex.queryPoint(world)
    for (let i = tableHits.length - 1; i >= 0; i--) {
      const topTableId = tableHits[i]
      if (!topTableId) continue
      if (lodTier === 'group-only' && this.groupedTableIds.has(topTableId)) {
        continue
      }
      const table = this.tablesById.get(topTableId)
      const metrics = this.tableMetricsById.get(topTableId)
      if (!table || !metrics) continue

      if (lodTier !== 'full') {
        const chipBox = getCollapsedTableBox(metrics, this.camera.zoom)
        if (!pointInBox(world, chipBox)) continue
        return { kind: 'table', tableId: topTableId, columnName: null }
      }

      const localY = world.y - metrics.box.y - metrics.headerHeight
      const rowIdx = Math.floor(localY / metrics.rowHeight)
      const col =
        localY >= 0 && rowIdx >= 0 && rowIdx < table.columns.length
          ? (table.columns[rowIdx]?.name ?? null)
          : null
      return { kind: 'table', tableId: topTableId, columnName: col }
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
      if (
        !this.destroyed &&
        this.camera.zoom >= CAMERA_LIMITS.DEFAULT_TABLE_NAME_ZOOM
      ) {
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
      const progress =
        this.tween.durationMs <= 0 ? 1 : elapsed / this.tween.durationMs
      this.camera = lerpCamera(this.tween.from, this.tween.to, progress)
      this.notifyCameraListeners()
      this.sceneDirty = true
      this.overlayDirty = true
      if (progress >= 1) {
        this.camera = this.tween.to
        this.tween = null
        this.notifyCameraListeners()
        this.emitSnapshot()
      }
    }

    const lodTier = this.effectiveLodTier()
    const viewWorld = getViewportWorldBounds(
      this.width,
      this.height,
      this.camera,
      120,
    )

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
      editMode: this.editMode,
      editingMemoId: this.editingMemoId,
      groupPreview: this.groupPreview,
      connecting: this.connecting,
      preferVectorTables: this.preferVectorTables,
      animationTimeMs: now,
    }

    if (this.sceneDirty) {
      this.renderer.renderScene(this.sceneCtx, input)
      this.sceneDirty = false
    }

    if (
      this.overlayDirty ||
      (highlights.relations.size > 0 && lodTier !== 'group-only')
    ) {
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
      this.fps = Math.round(
        (this.fpsFrames * 1000) / (now - this.fpsWindowStart),
      )
      this.fpsFrames = 0
      this.fpsWindowStart = now
      this.onStats?.(this.getStats())
    } else if (this.tween === null && highlights.relations.size === 0) {
      this.onStats?.(this.getStats())
    }

    if (
      this.tween !== null ||
      (highlights.relations.size > 0 && lodTier !== 'group-only')
    ) {
      this.scheduleFrame()
    }
  }

  private getLocalScreenPoint(
    event: MouseEvent | PointerEvent | WheelEvent,
  ): Point2D {
    const rect = this.sceneCanvas.getBoundingClientRect()
    return {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
    }
  }

  private applyNodeClickSelection(
    nodeId: string,
    event: {
      readonly metaKey: boolean
      readonly ctrlKey: boolean
      readonly shiftKey: boolean
    },
  ): void {
    const alreadySelected =
      this.selection.kind === 'nodes' && this.selection.ids.has(nodeId)
    if (event.metaKey || event.ctrlKey) {
      const nextIds = new Set(
        this.selection.kind === 'nodes' ? this.selection.ids : [],
      )
      if (nextIds.has(nodeId)) nextIds.delete(nodeId)
      else nextIds.add(nodeId)
      this.selection =
        nextIds.size > 0 ? { kind: 'nodes', ids: nextIds } : { kind: 'none' }
    } else if (event.shiftKey) {
      const nextIds = new Set(
        this.selection.kind === 'nodes' ? this.selection.ids : [],
      )
      nextIds.add(nodeId)
      this.selection = { kind: 'nodes', ids: nextIds }
    } else if (!alreadySelected) {
      this.selection = { kind: 'nodes', ids: new Set([nodeId]) }
    }
    this.onSelectionChange?.(this.selection)
  }

  private buildDragStarts(ids: ReadonlySet<string>): {
    readonly tableStarts: Map<string, Point2D>
    readonly memoStarts: Map<string, Point2D>
  } {
    const tableStarts = new Map<string, Point2D>()
    const memoStarts = new Map<string, Point2D>()
    for (const id of ids) {
      const t = this.tablesById.get(id)
      if (t) tableStarts.set(id, { x: t.x, y: t.y })
      const m = this.memosById.get(id)
      if (m) memoStarts.set(id, { x: m.x, y: m.y })
    }
    return { tableStarts, memoStarts }
  }

  private readonly handlePointerDown = (event: PointerEvent): void => {
    if (event.button === 2) return
    if (this.sceneCanvas.setPointerCapture) {
      try {
        this.sceneCanvas.setPointerCapture(event.pointerId)
      } catch {
        // Synthetic PointerEvent in tests may not have an active pointerId
      }
    }
    const screen = this.getLocalScreenPoint(event)
    const world = screenToWorld(screen, this.camera)

    if (event.button === 1) {
      this.drag = { kind: 'pan', lastScreen: screen }
      return
    }

    const hit = this.hitTestWorld(world)

    // Interactive FK connection mode completion or cancellation
    if (this.connecting) {
      if (
        hit.kind === 'table' &&
        hit.tableId !== this.connecting.sourceTableId
      ) {
        const completed: ConnectionCompleteEvent = {
          sourceTableId: this.connecting.sourceTableId,
          sourceColumnName: this.connecting.sourceColumnName,
          targetTableId: hit.tableId,
          targetColumnName: hit.columnName,
        }
        this.connecting = null
        this.overlayDirty = true
        this.scheduleFrame()
        this.emitSnapshot()
        this.onConnectionComplete?.(completed)
      } else {
        this.cancelConnection()
      }
      return
    }

    // 8-direction memo resize handle
    if (hit.kind === 'memo-handle') {
      const memo = this.memosById.get(hit.memoId)
      if (!memo) return
      this.drag = {
        kind: 'memo-resize',
        memoId: memo.id,
        handle: hit.handle,
        originWorld: world,
        startBox: {
          x: memo.x,
          y: memo.y,
          width: memo.width,
          height: memo.height,
        },
        beforeSlice: this.captureEditableSlice(),
        hasMoved: false,
      }
      return
    }

    // Partial marquee selection: left-drag on empty canvas in edit mode OR shift-drag in view mode
    if (hit.kind === 'none' && (this.editMode || event.shiftKey)) {
      this.setActiveTable(null)
      this.selection = { kind: 'none' }
      this.onSelectionChange?.(this.selection)
      this.drag = { kind: 'marquee', startWorld: world, currentWorld: world }
      this.overlayDirty = true
      this.scheduleFrame()
      this.emitSnapshot()
      return
    }

    if (hit.kind === 'table') {
      this.setActiveTable(hit.tableId)
      this.applyNodeClickSelection(hit.tableId, event)
      this.emitSnapshot()

      const dragIds =
        this.selection.kind === 'nodes'
          ? this.selection.ids
          : new Set([hit.tableId])
      const { tableStarts, memoStarts } = this.buildDragStarts(dragIds)
      this.drag = {
        kind: 'nodes',
        originWorld: world,
        tableStarts,
        memoStarts,
        beforeSlice: this.captureEditableSlice(),
        hasMoved: false,
      }
      this.overlayDirty = true
      this.scheduleFrame()
      return
    }

    if (hit.kind === 'memo') {
      this.setActiveTable(null)
      this.applyNodeClickSelection(hit.memoId, event)
      this.emitSnapshot()

      if (this.editMode && event.detail >= 2) {
        this.setEditingMemo(hit.memoId)
        return
      }

      const dragIds =
        this.selection.kind === 'nodes'
          ? this.selection.ids
          : new Set([hit.memoId])
      const { tableStarts, memoStarts } = this.buildDragStarts(dragIds)
      this.drag = {
        kind: 'nodes',
        originWorld: world,
        tableStarts,
        memoStarts,
        beforeSlice: this.captureEditableSlice(),
        hasMoved: false,
      }
      this.overlayDirty = true
      this.scheduleFrame()
      return
    }

    if (hit.kind === 'group-header') {
      this.setActiveTable(null)
      if (event.detail >= 2) {
        this.selectGroupMembers(hit.groupId)
        return
      }

      this.selection = { kind: 'group', groupId: hit.groupId }
      this.onSelectionChange?.(this.selection)
      this.markAllDirty()
      this.emitSnapshot()

      const group = this.document.groups.find((g) => g.id === hit.groupId)
      if (group) {
        const tableStarts = new Map<string, Point2D>()
        for (const name of group.tableNames) {
          const t = this.tablesById.get(name)
          if (t) tableStarts.set(name, { x: t.x, y: t.y })
        }
        if (tableStarts.size > 0) {
          this.drag = {
            kind: 'group',
            groupId: hit.groupId,
            originWorld: world,
            tableStarts,
            beforeSlice: this.captureEditableSlice(),
            hasMoved: false,
          }
        }
      }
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

    if (this.connecting) {
      this.connecting = { ...this.connecting, cursorWorld: world }
      this.sceneCanvas.style.cursor = 'crosshair'
      this.overlayDirty = true
      this.scheduleFrame()
      return
    }

    if (!this.drag) {
      const hit = this.hitTestWorld(world)
      const nextHover = hit.kind === 'table' ? hit.tableId : null
      if (hit.kind === 'memo-handle') {
        this.sceneCanvas.style.cursor = cursorForResizeHandle(hit.handle)
      } else if (
        hit.kind === 'table' ||
        hit.kind === 'group-header' ||
        hit.kind === 'memo'
      ) {
        this.sceneCanvas.style.cursor = 'pointer'
      } else {
        this.sceneCanvas.style.cursor = this.editMode ? 'crosshair' : 'grab'
      }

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
      this.notifyCameraListeners()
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
      const lodTier = this.effectiveLodTier()
      const caughtTables = this.tableIndex.queryRect(box).filter((tableId) => {
        if (lodTier === 'group-only' && this.groupedTableIds.has(tableId)) {
          return false
        }
        if (lodTier !== 'full') {
          const metrics = this.tableMetricsById.get(tableId)
          if (!metrics) return false
          return boxesIntersect(
            box,
            getCollapsedTableBox(metrics, this.camera.zoom),
          )
        }
        return true
      })
      const caughtMemos = this.memoIndex.queryRect(box)
      const combined = new Set([...caughtTables, ...caughtMemos])
      this.selection =
        combined.size > 0 ? { kind: 'nodes', ids: combined } : { kind: 'none' }
      this.onSelectionChange?.(this.selection)
      this.overlayDirty = true
      this.scheduleFrame()
      this.emitSnapshot()
      return
    }

    if (this.drag.kind === 'nodes') {
      const dx = world.x - this.drag.originWorld.x
      const dy = world.y - this.drag.originWorld.y
      if (dx === 0 && dy === 0) return
      this.drag.hasMoved = true
      this.applyFastDragTranslation(
        this.drag.tableStarts,
        this.drag.memoStarts,
        dx,
        dy,
      )
      return
    }

    if (this.drag.kind === 'group') {
      const dx = world.x - this.drag.originWorld.x
      const dy = world.y - this.drag.originWorld.y
      if (dx === 0 && dy === 0) return
      this.drag.hasMoved = true
      this.applyFastDragTranslation(this.drag.tableStarts, new Map(), dx, dy)
      return
    }

    if (this.drag.kind === 'memo-resize') {
      const dx = world.x - this.drag.originWorld.x
      const dy = world.y - this.drag.originWorld.y
      if (dx === 0 && dy === 0) return
      this.drag.hasMoved = true
      const resized = applyMemoResize(
        this.drag.startBox,
        this.drag.handle,
        dx,
        dy,
      )
      const targetId = this.drag.memoId
      const nextMemos = this.document.memos.map((m) => {
        if (m.id !== targetId) return m
        const updated: ErdMemo = { ...m, ...resized }
        this.memosById.set(m.id, updated)
        return updated
      })
      this.document = { ...this.document, memos: nextMemos }
      this.markAllDirty()
    }
  }

  private readonly handlePointerUp = (event: PointerEvent): void => {
    if (this.sceneCanvas.hasPointerCapture?.(event.pointerId)) {
      this.sceneCanvas.releasePointerCapture(event.pointerId)
    }
    if (!this.drag) return

    const finished = this.drag
    this.drag = null

    if (
      (finished.kind === 'nodes' ||
        finished.kind === 'group' ||
        finished.kind === 'memo-resize') &&
      finished.hasMoved
    ) {
      this.history.push(finished.beforeSlice)
      this.documentVersion += 1
      this.rebuildIndexes()
      this.markAllDirty()
      this.emitSnapshot()
      return
    }

    this.overlayDirty = true
    this.scheduleFrame()
    if (finished.kind === 'pan' || finished.kind === 'marquee') {
      this.emitSnapshot()
    }
  }

  private readonly handleWheel = (event: WheelEvent): void => {
    event.preventDefault()
    const screen = this.getLocalScreenPoint(event)
    const isPinch = event.ctrlKey || event.metaKey
    const intensity = isPinch ? 0.01 : 0.0018
    const zoomFactor = Math.exp(-event.deltaY * intensity)
    this.setCamera(
      zoomCameraAt(this.camera, this.camera.zoom * zoomFactor, screen),
    )
  }

  private readonly handleContextMenu = (event: MouseEvent): void => {
    event.preventDefault()
    const screen = this.getLocalScreenPoint(event)
    const world = screenToWorld(screen, this.camera)
    const target = this.hitTestWorld(world)
    this.onContextMenu?.({
      screen: { x: event.clientX, y: event.clientY },
      world,
      target,
    })
  }

  private bindEvents(): void {
    this.sceneCanvas.addEventListener('pointerdown', this.handlePointerDown)
    this.sceneCanvas.addEventListener('pointermove', this.handlePointerMove)
    this.sceneCanvas.addEventListener('pointerup', this.handlePointerUp)
    this.sceneCanvas.addEventListener('pointercancel', this.handlePointerUp)
    this.sceneCanvas.addEventListener('wheel', this.handleWheel, {
      passive: false,
    })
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
