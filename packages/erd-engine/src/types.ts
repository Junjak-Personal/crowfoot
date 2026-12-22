import type {
  Cardinality,
  ColumnFieldChange,
  DiffKind,
  TintColorKey,
} from '@crowfoot/schema'

export type { Cardinality, ColumnFieldChange, DiffKind, TintColorKey }

export type Point2D = {
  readonly x: number
  readonly y: number
}

export type Box2D = {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export type ErdColumnDiff =
  | { readonly kind: 'added' }
  | { readonly kind: 'removed' }
  | {
      readonly kind: 'modified'
      readonly changes: readonly ColumnFieldChange[]
    }

export type ErdColumn = {
  readonly name: string
  readonly type: string
  readonly notNull: boolean
  readonly isPrimaryKey: boolean
  readonly isForeignKey: boolean
  readonly defaultValue: string | number | boolean | null
  readonly generated?: string
  readonly comment: string | null
  readonly diff?: ErdColumnDiff
}

export type ErdTableDiff = {
  readonly kind: DiffKind
  readonly summary?: string
}

export type ErdTable = {
  readonly id: string
  readonly name: string
  readonly x: number
  readonly y: number
  readonly columns: readonly ErdColumn[]
  readonly comment: string | null
  readonly color?: TintColorKey
  readonly hidden?: boolean
  readonly diff?: ErdTableDiff
}

export type ErdRelationDiff = {
  readonly kind: 'added' | 'removed'
}

export type ErdRelation = {
  readonly id: string
  readonly sourceTable: string
  readonly sourceColumn: string
  readonly targetTable: string
  readonly targetColumn: string
  readonly cardinality: Cardinality
  readonly diff?: ErdRelationDiff
}

export type ErdGroup = {
  readonly id: string
  readonly name: string
  readonly tableNames: readonly string[]
  readonly color?: TintColorKey
}

export type ErdMemo = {
  readonly id: string
  readonly text: string
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly fontSize: number
  readonly color?: TintColorKey
}

export type DiffDisplayMode = 'off' | 'overlay' | 'only'

export type ShowMode = 'ALL_FIELDS' | 'KEY_ONLY' | 'TABLE_NAME'

export type FocusDepth = 1 | 2 | 3

export type FocusState = {
  readonly tableId: string
  readonly depth: FocusDepth
} | null

export type ErdDiffState = {
  readonly mode: DiffDisplayMode
  readonly hasDiff: boolean
  readonly summary: {
    readonly tablesAdded: number
    readonly tablesRemoved: number
    readonly tablesModified: number
    readonly columnsChanged: number
    readonly relationsAdded: number
    readonly relationsRemoved: number
  }
}

export type ErdCamera = {
  readonly x: number
  readonly y: number
  readonly zoom: number
}

export type LodTier = 'full' | 'table-name' | 'group-only'

export type LodThresholds = {
  readonly tableNameZoom: number
  readonly groupOnlyZoom: number
}

export type TableMetrics = {
  readonly tableId: string
  readonly box: Box2D
  readonly headerHeight: number
  readonly rowHeight: number
  readonly columnIndexByName: ReadonlyMap<string, number>
}

export type GroupMetrics = {
  readonly groupId: string
  readonly box: Box2D
  readonly headerBox: Box2D
  readonly changedCount: number
}

export type PortEndpoints = {
  readonly source: Point2D
  readonly target: Point2D
  readonly sourceSide: 'left' | 'right'
  readonly targetSide: 'left' | 'right'
}

export type ErdDocument = {
  readonly tables: readonly ErdTable[]
  readonly relations: readonly ErdRelation[]
  readonly groups: readonly ErdGroup[]
  readonly memos: readonly ErdMemo[]
  readonly diff: ErdDiffState
}

export type SelectionState =
  | { readonly kind: 'none' }
  | { readonly kind: 'nodes'; readonly ids: ReadonlySet<string> }
  | { readonly kind: 'group'; readonly groupId: string }

export type ResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'

export type ConnectingFrom = {
  readonly sourceTableId: string
  readonly sourceColumnName: string | null
}

export type ConnectingState =
  | (ConnectingFrom & {
      readonly cursorWorld: Point2D
    })
  | null

export type GroupPreviewState = {
  readonly tableIds: readonly string[]
  readonly color?: TintColorKey
  readonly label?: string
} | null

export type HitTarget =
  | {
      readonly kind: 'memo-handle'
      readonly memoId: string
      readonly handle: ResizeHandle
    }
  | { readonly kind: 'group-header'; readonly groupId: string }
  | { readonly kind: 'memo'; readonly memoId: string }
  | {
      readonly kind: 'table'
      readonly tableId: string
      readonly columnName: string | null
    }
  | { readonly kind: 'none' }

export type ContextMenuEvent = {
  readonly screen: Point2D
  readonly world: Point2D
  readonly target: HitTarget
}

export type ConnectionCompleteEvent = {
  readonly sourceTableId: string
  readonly sourceColumnName: string | null
  readonly targetTableId: string
  readonly targetColumnName: string | null
}

export type EngineStats = {
  readonly fps: number
  readonly lastFrameMs: number
  readonly avgFrameMs: number
  readonly visibleTables: number
  readonly totalTables: number
  readonly visibleRelations: number
  readonly totalRelations: number
  readonly lodTier: LodTier
  readonly zoom: number
  readonly hoveredTableId: string | null
  readonly activeTableId: string | null
}

export type EngineSnapshot = {
  readonly zoom: number
  readonly lodTier: LodTier
  readonly editMode: boolean
  readonly activeTableId: string | null
  readonly hoveredTableId: string | null
  readonly selectedTableIds: readonly string[]
  readonly selectedMemoIds: readonly string[]
  readonly selectedGroupId: string | null
  readonly editingMemoId: string | null
  readonly connectingFrom: ConnectingFrom | null
  readonly canUndo: boolean
  readonly canRedo: boolean
  readonly documentVersion: number
  readonly diffMode: DiffDisplayMode
  readonly hasDiff: boolean
  readonly diffSummary: ErdDiffState['summary']
  readonly showMode: ShowMode
  readonly showGroups: boolean
  readonly focusState: FocusState
  readonly hiddenTableIds: readonly string[]
  readonly tableVisibility: Readonly<Record<string, boolean>>
  readonly stats: EngineStats
}
