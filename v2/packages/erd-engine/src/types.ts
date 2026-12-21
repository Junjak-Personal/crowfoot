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

export type DiffKind = 'added' | 'removed' | 'modified'

export type ColumnFieldChange = {
  readonly field: 'type' | 'notNull' | 'default' | 'comment' | 'check'
  readonly before: string | number | boolean | null
  readonly after: string | number | boolean | null
}

export type ErdColumnDiff =
  | { readonly kind: 'added' }
  | { readonly kind: 'removed' }
  | { readonly kind: 'modified'; readonly changes: readonly ColumnFieldChange[] }

export type ErdColumn = {
  readonly name: string
  readonly type: string
  readonly notNull: boolean
  readonly isPrimaryKey: boolean
  readonly isForeignKey: boolean
  readonly defaultValue: string | number | boolean | null
  readonly comment: string | null
  readonly diff?: ErdColumnDiff
}

export type TintColorKey =
  | 'sky'
  | 'teal'
  | 'green'
  | 'gold'
  | 'orange'
  | 'vermilion'
  | 'rose'
  | 'violet'
  | 'indigo'
  | 'steel'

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

export type Cardinality = 'ONE_TO_ONE' | 'ONE_TO_MANY' | 'MANY_TO_ONE'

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

export type HitTarget =
  | { readonly kind: 'group-header'; readonly groupId: string }
  | { readonly kind: 'memo'; readonly memoId: string }
  | { readonly kind: 'table'; readonly tableId: string; readonly columnName: string | null }
  | { readonly kind: 'none' }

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
