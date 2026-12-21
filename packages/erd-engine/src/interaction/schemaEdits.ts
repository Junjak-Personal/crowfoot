import type {
  Cardinality,
  ErdColumn,
  ErdDocument,
  ErdRelation,
  ErdTable,
} from '../types.ts'

export type EditableColumnInput = {
  readonly name: string
  readonly type: string
  readonly notNull: boolean
  readonly isPrimaryKey: boolean
  readonly defaultValue: string | number | boolean | null
  readonly comment: string | null
}

export type EditableRelationInput = {
  readonly sourceTable: string
  readonly sourceColumn: string
  readonly targetTable: string
  readonly targetColumn: string
  readonly cardinality: Cardinality
}

export type TableSchemaOverride = {
  readonly comment?: string | null
  readonly columns?: readonly ErdColumn[]
}

export type SchemaEditsState = {
  readonly tables: Readonly<Record<string, TableSchemaOverride>>
  readonly addedRelations: readonly ErdRelation[]
  readonly removedRelationIds: readonly string[]
}

export const EMPTY_SCHEMA_EDITS: SchemaEditsState = {
  tables: {},
  addedRelations: [],
  removedRelationIds: [],
}

const syncForeignKeyFlags = (
  tables: readonly ErdTable[],
  relations: readonly ErdRelation[],
): readonly ErdTable[] => {
  const fkColsByTable = new Map<string, Set<string>>()
  for (const rel of relations) {
    let set = fkColsByTable.get(rel.targetTable)
    if (!set) {
      set = new Set<string>()
      fkColsByTable.set(rel.targetTable, set)
    }
    set.add(rel.targetColumn)
  }

  return tables.map((table) => {
    const fkCols = fkColsByTable.get(table.id)
    let changed = false
    const nextCols = table.columns.map((col) => {
      const nextFk = Boolean(fkCols?.has(col.name))
      if (col.isForeignKey === nextFk) return col
      changed = true
      return { ...col, isForeignKey: nextFk }
    })
    return changed ? { ...table, columns: nextCols } : table
  })
}

export const updateTableCommentInDoc = (
  doc: ErdDocument,
  tableId: string,
  comment: string | null,
): ErdDocument => {
  let changed = false
  const nextTables = doc.tables.map((table) => {
    if (table.id !== tableId || table.comment === comment) return table
    changed = true
    return { ...table, comment }
  })
  return changed ? { ...doc, tables: nextTables } : doc
}

export const upsertColumnInDoc = (
  doc: ErdDocument,
  tableId: string,
  column: EditableColumnInput,
  originalName?: string,
): ErdDocument => {
  const trimmedName = column.name.trim()
  if (!trimmedName) return doc

  const targetTable = doc.tables.find((t) => t.id === tableId)
  if (!targetTable) return doc

  const matchName = originalName ?? trimmedName
  const existingIdx = targetTable.columns.findIndex((c) => c.name === matchName)

  const nextColumn: ErdColumn = {
    name: trimmedName,
    type: column.type.trim() || 'text',
    notNull: column.isPrimaryKey ? true : column.notNull,
    isPrimaryKey: column.isPrimaryKey,
    isForeignKey:
      existingIdx >= 0
        ? (targetTable.columns[existingIdx]?.isForeignKey ?? false)
        : false,
    defaultValue: column.defaultValue,
    comment: column.comment,
  }

  const nextColumns = [...targetTable.columns]
  if (existingIdx >= 0) {
    nextColumns[existingIdx] = nextColumn
  } else {
    nextColumns.push(nextColumn)
  }

  // Update relations if a column was renamed
  let nextRelations = doc.relations
  if (originalName && originalName !== trimmedName) {
    nextRelations = doc.relations.map((rel) => {
      const updateSource =
        rel.sourceTable === tableId && rel.sourceColumn === originalName
      const updateTarget =
        rel.targetTable === tableId && rel.targetColumn === originalName
      if (!updateSource && !updateTarget) return rel
      const sourceColumn = updateSource ? trimmedName : rel.sourceColumn
      const targetColumn = updateTarget ? trimmedName : rel.targetColumn
      return {
        ...rel,
        sourceColumn,
        targetColumn,
      }
    })
  }

  const nextTables = doc.tables.map((t) =>
    t.id === tableId ? { ...t, columns: nextColumns } : t,
  )

  return {
    ...doc,
    tables: syncForeignKeyFlags(nextTables, nextRelations),
    relations: nextRelations,
  }
}

export const deleteColumnInDoc = (
  doc: ErdDocument,
  tableId: string,
  columnName: string,
): ErdDocument => {
  const targetTable = doc.tables.find((t) => t.id === tableId)
  if (!targetTable) return doc

  const filteredCols = targetTable.columns.filter((c) => c.name !== columnName)
  if (filteredCols.length === targetTable.columns.length) return doc

  const nextRelations = doc.relations.filter(
    (rel) =>
      !(rel.sourceTable === tableId && rel.sourceColumn === columnName) &&
      !(rel.targetTable === tableId && rel.targetColumn === columnName),
  )

  const nextTables = doc.tables.map((t) =>
    t.id === tableId ? { ...t, columns: filteredCols } : t,
  )

  return {
    ...doc,
    tables: syncForeignKeyFlags(nextTables, nextRelations),
    relations: nextRelations,
  }
}

export const addRelationInDoc = (
  doc: ErdDocument,
  input: EditableRelationInput,
): { readonly doc: ErdDocument; readonly relation: ErdRelation | null } => {
  if (input.sourceTable === input.targetTable) return { doc, relation: null }

  const src = doc.tables.find((t) => t.id === input.sourceTable)
  const tgt = doc.tables.find((t) => t.id === input.targetTable)
  if (!src || !tgt) return { doc, relation: null }

  const id = `${input.sourceTable}.${input.sourceColumn}->${input.targetTable}.${input.targetColumn}`
  if (doc.relations.some((r) => r.id === id)) {
    return { doc, relation: null }
  }

  const relation: ErdRelation = {
    id,
    sourceTable: input.sourceTable,
    sourceColumn: input.sourceColumn,
    targetTable: input.targetTable,
    targetColumn: input.targetColumn,
    cardinality: input.cardinality,
  }

  const nextRelations = [...doc.relations, relation]
  return {
    doc: {
      ...doc,
      tables: syncForeignKeyFlags(doc.tables, nextRelations),
      relations: nextRelations,
    },
    relation,
  }
}

export const deleteRelationInDoc = (
  doc: ErdDocument,
  relationId: string,
): ErdDocument => {
  const nextRelations = doc.relations.filter((r) => r.id !== relationId)
  if (nextRelations.length === doc.relations.length) return doc
  return {
    ...doc,
    tables: syncForeignKeyFlags(doc.tables, nextRelations),
    relations: nextRelations,
  }
}

const columnsEqual = (
  a: readonly ErdColumn[],
  b: readonly ErdColumn[],
): boolean => {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    const ca = a[i]
    const cb = b[i]
    if (!ca || !cb) return false
    if (
      ca.name !== cb.name ||
      ca.type !== cb.type ||
      ca.notNull !== cb.notNull ||
      ca.isPrimaryKey !== cb.isPrimaryKey ||
      ca.defaultValue !== cb.defaultValue ||
      ca.comment !== cb.comment
    ) {
      return false
    }
  }
  return true
}

/**
 * Extracts minimal schema-edit delta between `baseDoc` and `currentDoc` for
 * `?schemaedits=` share link serialization.
 */
export const computeSchemaEditsDiff = (
  baseDoc: ErdDocument,
  currentDoc: ErdDocument,
): SchemaEditsState => {
  const baseById = new Map(baseDoc.tables.map((t) => [t.id, t]))
  const tables: Record<string, TableSchemaOverride> = {}

  for (const current of currentDoc.tables) {
    const base = baseById.get(current.id)
    if (!base) continue
    const commentChanged = base.comment !== current.comment
    const colsChanged = !columnsEqual(base.columns, current.columns)
    if (commentChanged || colsChanged) {
      tables[current.id] = {
        ...(commentChanged ? { comment: current.comment } : {}),
        ...(colsChanged ? { columns: current.columns } : {}),
      }
    }
  }

  const baseRelIds = new Set(baseDoc.relations.map((r) => r.id))
  const currentRelIds = new Set(currentDoc.relations.map((r) => r.id))

  const addedRelations = currentDoc.relations.filter(
    (r) => !baseRelIds.has(r.id),
  )
  const removedRelationIds = baseDoc.relations
    .filter((r) => !currentRelIds.has(r.id))
    .map((r) => r.id)

  return {
    tables,
    addedRelations,
    removedRelationIds,
  }
}

export const hasSchemaEdits = (edits: SchemaEditsState): boolean =>
  Object.keys(edits.tables).length > 0 ||
  edits.addedRelations.length > 0 ||
  edits.removedRelationIds.length > 0

/**
 * Applies a decoded `?schemaedits=` patch onto a base `ErdDocument`.
 */
export const applySchemaEditsToDoc = (
  baseDoc: ErdDocument,
  edits: SchemaEditsState,
): ErdDocument => {
  if (!hasSchemaEdits(edits)) return baseDoc

  const removedSet = new Set(edits.removedRelationIds)
  const existingRelIds = new Set<string>()
  const nextRelations: ErdRelation[] = []

  for (const rel of baseDoc.relations) {
    if (removedSet.has(rel.id)) continue
    existingRelIds.add(rel.id)
    nextRelations.push(rel)
  }
  for (const added of edits.addedRelations) {
    if (existingRelIds.has(added.id)) continue
    existingRelIds.add(added.id)
    nextRelations.push(added)
  }

  const nextTables = baseDoc.tables.map((table) => {
    const override = edits.tables[table.id]
    if (!override) return table
    return {
      ...table,
      comment:
        override.comment !== undefined ? override.comment : table.comment,
      columns: override.columns ? [...override.columns] : table.columns,
    }
  })

  return {
    ...baseDoc,
    tables: syncForeignKeyFlags(nextTables, nextRelations),
    relations: nextRelations,
  }
}
