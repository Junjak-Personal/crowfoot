import type {
  Cardinality,
  ErdColumn,
  ErdColumnDiff,
  ErdDiffState,
  ErdDocument,
  ErdGroup,
  ErdMemo,
  ErdRelation,
  ErdTable,
  TintColorKey,
} from '../types.ts'

/**
 * Backwards-compatibility adapter for crowfoot v1 sidecar JSON contracts:
 *   - schema.json
 *   - layout.json
 *   - groups.json
 *   - memos.json
 *   - diff.json (v2)
 */
export type V1Constraint =
  | {
      readonly type: 'PRIMARY KEY'
      readonly name: string
      readonly columnNames: readonly string[]
    }
  | {
      readonly type: 'FOREIGN KEY'
      readonly name: string
      readonly columnNames: readonly string[]
      readonly targetTableName: string
      readonly targetColumnNames: readonly string[]
    }
  | {
      readonly type: 'UNIQUE'
      readonly name: string
      readonly columnNames: readonly string[]
    }
  | { readonly type: 'CHECK'; readonly name: string; readonly detail: string }

export type V1Column = {
  readonly name: string
  readonly type: string
  readonly default: string | number | boolean | null
  readonly check: string | null
  readonly notNull: boolean
  readonly comment: string | null
}

export type V1Table = {
  readonly name: string
  readonly columns: Readonly<Record<string, V1Column>>
  readonly comment: string | null
  readonly constraints: Readonly<Record<string, V1Constraint>>
}

export type V1SchemaJson = {
  readonly tables: Readonly<Record<string, V1Table>>
}

export type V1LayoutJson = Readonly<
  Record<
    string,
    { readonly x: number; readonly y: number; readonly color?: string }
  >
>

export type V1GroupJson = {
  readonly id: string
  readonly name: string
  readonly tableNames: readonly string[]
  readonly color?: string
}

export type V1MemoJson = {
  readonly id: string
  readonly text: string
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly fontSize?: number
  readonly color?: string
}

export type V2DiffJson = {
  readonly tables?: Readonly<
    Record<
      string,
      {
        readonly kind: 'added' | 'removed' | 'modified'
        readonly columns?: Readonly<Record<string, ErdColumnDiff>>
      }
    >
  >
  readonly relations?: Readonly<
    Record<string, { readonly kind: 'added' | 'removed' }>
  >
}

const VALID_TINTS: ReadonlySet<string> = new Set<TintColorKey>([
  'sky',
  'teal',
  'green',
  'gold',
  'orange',
  'vermilion',
  'rose',
  'violet',
  'indigo',
  'steel',
])

const parseTint = (raw: string | undefined): TintColorKey | undefined =>
  raw && VALID_TINTS.has(raw) ? (raw as TintColorKey) : undefined

const collectKeySets = (
  table: V1Table,
): {
  readonly pkCols: Set<string>
  readonly fkCols: Set<string>
  readonly uniqueSingleCols: Set<string>
} => {
  const pkCols = new Set<string>()
  const fkCols = new Set<string>()
  const uniqueSingleCols = new Set<string>()

  for (const constraint of Object.values(table.constraints)) {
    if (constraint.type === 'PRIMARY KEY') {
      for (const col of constraint.columnNames) pkCols.add(col)
      if (constraint.columnNames.length === 1 && constraint.columnNames[0]) {
        uniqueSingleCols.add(constraint.columnNames[0])
      }
    } else if (constraint.type === 'FOREIGN KEY') {
      for (const col of constraint.columnNames) fkCols.add(col)
    } else if (constraint.type === 'UNIQUE') {
      if (constraint.columnNames.length === 1 && constraint.columnNames[0]) {
        uniqueSingleCols.add(constraint.columnNames[0])
      }
    }
  }

  return { pkCols, fkCols, uniqueSingleCols }
}

export const loadFromV1Sidecars = (input: {
  readonly schema: V1SchemaJson
  readonly layout?: V1LayoutJson
  readonly groups?: readonly V1GroupJson[]
  readonly memos?: readonly V1MemoJson[]
  readonly diff?: V2DiffJson
}): ErdDocument => {
  const layout = input.layout ?? {}
  const diffTables = input.diff?.tables ?? {}
  const diffRelations = input.diff?.relations ?? {}

  const tables: ErdTable[] = []
  const relations: ErdRelation[] = []
  const rawTables = Object.values(input.schema.tables)

  let fallbackIndex = 0
  let tablesAdded = 0
  let tablesRemoved = 0
  let tablesModified = 0
  let columnsChanged = 0

  for (const rawTable of rawTables) {
    const { pkCols, fkCols, uniqueSingleCols } = collectKeySets(rawTable)
    const tableDiff = diffTables[rawTable.name]

    if (tableDiff?.kind === 'added') tablesAdded += 1
    else if (tableDiff?.kind === 'removed') tablesRemoved += 1
    else if (tableDiff?.kind === 'modified') tablesModified += 1

    const columns: ErdColumn[] = Object.values(rawTable.columns).map((col) => {
      const colDiff = tableDiff?.columns?.[col.name]
      if (colDiff) columnsChanged += 1
      return {
        name: col.name,
        type: col.type,
        notNull: col.notNull,
        isPrimaryKey: pkCols.has(col.name),
        isForeignKey: fkCols.has(col.name),
        defaultValue: col.default,
        comment: col.comment,
        diff: colDiff,
      }
    })

    const saved = layout[rawTable.name]
    const colSlot = fallbackIndex % 6
    const rowSlot = Math.floor(fallbackIndex / 6)
    fallbackIndex += 1

    tables.push({
      id: rawTable.name,
      name: rawTable.name,
      x: saved?.x ?? colSlot * 380,
      y: saved?.y ?? rowSlot * 340,
      columns,
      comment: rawTable.comment,
      color: parseTint(saved?.color),
      diff: tableDiff ? { kind: tableDiff.kind } : undefined,
    })

    for (const constraint of Object.values(rawTable.constraints)) {
      if (constraint.type !== 'FOREIGN KEY') continue
      const sourceCol = constraint.targetColumnNames[0]
      const targetCol = constraint.columnNames[0]
      if (!sourceCol || !targetCol) continue

      const relId = `${constraint.targetTableName}.${sourceCol}->${rawTable.name}.${targetCol}:${constraint.name}`
      const cardinality: Cardinality = uniqueSingleCols.has(targetCol)
        ? 'ONE_TO_ONE'
        : 'ONE_TO_MANY'

      relations.push({
        id: relId,
        sourceTable: constraint.targetTableName,
        sourceColumn: sourceCol,
        targetTable: rawTable.name,
        targetColumn: targetCol,
        cardinality,
        diff: diffRelations[relId],
      })
    }
  }

  let relationsAdded = 0
  let relationsRemoved = 0
  for (const rel of relations) {
    if (rel.diff?.kind === 'added') relationsAdded += 1
    else if (rel.diff?.kind === 'removed') relationsRemoved += 1
  }

  const groups: ErdGroup[] = (input.groups ?? []).map((g) => ({
    id: g.id,
    name: g.name,
    tableNames: g.tableNames,
    color: parseTint(g.color),
  }))

  const memos: ErdMemo[] = (input.memos ?? []).map((m) => ({
    id: m.id,
    text: m.text,
    x: m.x,
    y: m.y,
    width: m.width,
    height: m.height,
    fontSize: m.fontSize ?? 14,
    color: parseTint(m.color),
  }))

  const hasDiff =
    tablesAdded +
      tablesRemoved +
      tablesModified +
      relationsAdded +
      relationsRemoved >
    0

  const diff: ErdDiffState = {
    mode: hasDiff ? 'overlay' : 'off',
    hasDiff,
    summary: {
      tablesAdded,
      tablesRemoved,
      tablesModified,
      columnsChanged,
      relationsAdded,
      relationsRemoved,
    },
  }

  return { tables, relations, groups, memos, diff }
}
