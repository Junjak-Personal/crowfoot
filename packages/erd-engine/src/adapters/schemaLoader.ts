import {
  extractRelationships,
  type GroupsDocument,
  type LayoutDocument,
  type MemosDocument,
  type Schema,
  type SchemaDiffDocument,
  type Table,
} from '@crowfoot/schema'
import type {
  ErdColumn,
  ErdColumnDiff,
  ErdDiffState,
  ErdDocument,
  ErdGroup,
  ErdMemo,
  ErdRelation,
  ErdTable,
  FocusDepth,
} from '../types.ts'

export type LoadSchemaInput = {
  readonly schema: Schema
  readonly layout?: LayoutDocument
  readonly groups?: GroupsDocument
  readonly memos?: MemosDocument
  readonly diff?: SchemaDiffDocument
}

const collectKeys = (table: Table): { pk: Set<string>; fk: Set<string> } => {
  const pk = new Set<string>()
  const fk = new Set<string>()
  for (const c of Object.values(table.constraints)) {
    if (c.type === 'PRIMARY KEY') {
      for (const col of c.columnNames) pk.add(col)
    } else if (c.type === 'FOREIGN KEY') {
      for (const col of c.columnNames) fk.add(col)
    }
  }
  return { pk, fk }
}

const toErdColumnDiff = (
  diff: SchemaDiffDocument['tables'][string]['columns'][string] | undefined,
): ErdColumnDiff | undefined => {
  if (!diff) return undefined
  if (diff.kind === 'added') return { kind: 'added' }
  if (diff.kind === 'removed') return { kind: 'removed' }
  return { kind: 'modified', changes: diff.changes }
}

export const loadErdFromSchema = (input: LoadSchemaInput): ErdDocument => {
  const layout = input.layout ?? {}
  const diff = input.diff
  const tables: ErdTable[] = []

  let fallbackIndex = 0
  const fallbackPos = (): { x: number; y: number } => {
    const col = fallbackIndex % 6
    const row = Math.floor(fallbackIndex / 6)
    fallbackIndex += 1
    return { x: col * 380, y: row * 340 }
  }

  for (const table of Object.values(input.schema.tables)) {
    const { pk, fk } = collectKeys(table)
    const tableDiff = diff?.tables[table.name]
    const saved = layout[table.name] ?? fallbackPos()

    const columns: ErdColumn[] = Object.values(table.columns).map((col) => ({
      name: col.name,
      type: col.type,
      notNull: col.notNull,
      isPrimaryKey: pk.has(col.name),
      isForeignKey: fk.has(col.name),
      defaultValue: col.default,
      ...(col.generated !== undefined ? { generated: col.generated } : {}),
      comment: col.comment,
      diff: toErdColumnDiff(tableDiff?.columns[col.name]),
    }))

    // Append removed columns onto modified tables so strikethrough diff rows render inline
    if (tableDiff?.kind === 'modified') {
      for (const colDiff of Object.values(tableDiff.columns)) {
        if (colDiff.kind !== 'removed') continue
        columns.push({
          name: colDiff.before.name,
          type: colDiff.before.type,
          notNull: colDiff.before.notNull,
          isPrimaryKey: false,
          isForeignKey: false,
          defaultValue: colDiff.before.default,
          ...(colDiff.before.generated !== undefined
            ? { generated: colDiff.before.generated }
            : {}),
          comment: colDiff.before.comment,
          diff: { kind: 'removed' },
        })
      }
    }

    tables.push({
      id: table.name,
      name: table.name,
      x: saved.x,
      y: saved.y,
      columns,
      comment: table.comment,
      color: 'color' in saved ? saved.color : undefined,
      diff: tableDiff ? { kind: tableDiff.kind } : undefined,
    })
  }

  // Inject ghost cards for tables removed compared to baseline
  if (diff) {
    for (const tableDiff of Object.values(diff.tables)) {
      if (tableDiff.kind !== 'removed' || !tableDiff.removedTableSnapshot)
        continue
      if (input.schema.tables[tableDiff.tableName]) continue

      const snap = tableDiff.removedTableSnapshot
      const { pk, fk } = collectKeys(snap)
      const saved = layout[snap.name] ?? fallbackPos()

      tables.push({
        id: snap.name,
        name: snap.name,
        x: saved.x,
        y: saved.y,
        columns: Object.values(snap.columns).map((col) => ({
          name: col.name,
          type: col.type,
          notNull: col.notNull,
          isPrimaryKey: pk.has(col.name),
          isForeignKey: fk.has(col.name),
          defaultValue: col.default,
          ...(col.generated !== undefined ? { generated: col.generated } : {}),
          comment: col.comment,
          diff: { kind: 'removed' },
        })),
        comment: snap.comment,
        color: 'color' in saved ? saved.color : undefined,
        diff: { kind: 'removed' },
      })
    }
  }

  // Current relations + removed relations from diff
  const relMap = new Map<string, ErdRelation>()
  for (const rel of extractRelationships(input.schema)) {
    const relDiff = diff?.relations[rel.id]
    relMap.set(rel.id, {
      id: rel.id,
      sourceTable: rel.sourceTable,
      sourceColumn: rel.sourceColumn,
      targetTable: rel.targetTable,
      targetColumn: rel.targetColumn,
      cardinality: rel.cardinality,
      diff: relDiff ? { kind: relDiff.kind } : undefined,
    })
  }

  if (diff) {
    for (const relDiff of Object.values(diff.relations)) {
      if (relDiff.kind !== 'removed' || relMap.has(relDiff.relationId)) continue
      relMap.set(relDiff.relationId, {
        id: relDiff.relationId,
        sourceTable: relDiff.sourceTable,
        sourceColumn: relDiff.sourceColumn,
        targetTable: relDiff.targetTable,
        targetColumn: relDiff.targetColumn,
        cardinality: relDiff.cardinality,
        diff: { kind: 'removed' },
      })
    }
  }

  const groups: ErdGroup[] = (input.groups ?? []).map((g) => ({
    id: g.id,
    name: g.name,
    tableNames: g.tableNames,
    color: g.color,
  }))

  const memos: ErdMemo[] = (input.memos ?? []).map((m) => ({
    id: m.id,
    text: m.text,
    x: m.x,
    y: m.y,
    width: m.width,
    height: m.height,
    fontSize: m.fontSize,
    color: m.color,
  }))

  const hasDiff =
    diff !== undefined &&
    diff.summary.tablesAdded +
      diff.summary.tablesRemoved +
      diff.summary.tablesModified +
      diff.summary.relationsAdded +
      diff.summary.relationsRemoved >
      0

  const diffState: ErdDiffState = {
    mode: hasDiff ? 'overlay' : 'off',
    hasDiff,
    summary: {
      tablesAdded: diff?.summary.tablesAdded ?? 0,
      tablesRemoved: diff?.summary.tablesRemoved ?? 0,
      tablesModified: diff?.summary.tablesModified ?? 0,
      columnsChanged:
        (diff?.summary.columnsAdded ?? 0) +
        (diff?.summary.columnsRemoved ?? 0) +
        (diff?.summary.columnsModified ?? 0),
      relationsAdded: diff?.summary.relationsAdded ?? 0,
      relationsRemoved: diff?.summary.relationsRemoved ?? 0,
    },
  }

  return {
    tables,
    relations: Array.from(relMap.values()),
    groups,
    memos,
    diff: diffState,
  }
}

/**
 * Undirected N-hop BFS neighborhood for Focus Mode (`?focus=table:depth`).
 */
export const computeFocusTableIds = (
  relations: readonly ErdRelation[],
  rootTableId: string,
  depth: FocusDepth,
): Set<string> => {
  const adjacency = new Map<string, string[]>()
  for (const rel of relations) {
    let a = adjacency.get(rel.sourceTable)
    if (!a) {
      a = []
      adjacency.set(rel.sourceTable, a)
    }
    a.push(rel.targetTable)

    let b = adjacency.get(rel.targetTable)
    if (!b) {
      b = []
      adjacency.set(rel.targetTable, b)
    }
    b.push(rel.sourceTable)
  }

  const visited = new Set<string>([rootTableId])
  let frontier: string[] = [rootTableId]

  for (let hop = 0; hop < depth && frontier.length > 0; hop++) {
    const next: string[] = []
    for (const current of frontier) {
      for (const neighbor of adjacency.get(current) ?? []) {
        if (!visited.has(neighbor)) {
          visited.add(neighbor)
          next.push(neighbor)
        }
      }
    }
    frontier = next
  }

  return visited
}
