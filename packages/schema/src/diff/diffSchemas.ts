import {
  type Column,
  type Constraint,
  extractRelationships,
  type Index,
  type Schema,
  type Table,
} from '../ir/types.ts'
import type {
  ColumnDiff,
  ColumnFieldChange,
  ConstraintDiff,
  IndexDiff,
  RelationDiff,
  SchemaDiffDocument,
  TableDiff,
} from './types.ts'

const summarizeConstraint = (c: Constraint): string => {
  switch (c.type) {
    case 'PRIMARY KEY':
      return `PRIMARY KEY (${c.columnNames.join(', ')})`
    case 'UNIQUE':
      return `UNIQUE (${c.columnNames.join(', ')})`
    case 'CHECK':
      return `CHECK (${c.detail})`
    case 'EXCLUDE':
      return `EXCLUDE ${c.detail}`
    case 'FOREIGN KEY':
      return `FOREIGN KEY (${c.columnNames.join(', ')}) REFERENCES ${c.targetTableName}(${c.targetColumnNames.join(', ')}) ON UPDATE ${c.updateConstraint} ON DELETE ${c.deleteConstraint}`
  }
}

const summarizeIndex = (idx: Index): string =>
  `${idx.unique ? 'UNIQUE ' : ''}INDEX (${idx.columns.join(', ')}) USING ${idx.type}${idx.where ? ` WHERE (${idx.where})` : ''}`

const diffColumn = (before: Column, after: Column): ColumnFieldChange[] => {
  const changes: ColumnFieldChange[] = []
  if (before.type !== after.type) {
    changes.push({ field: 'type', before: before.type, after: after.type })
  }
  if (before.notNull !== after.notNull) {
    changes.push({
      field: 'notNull',
      before: before.notNull,
      after: after.notNull,
    })
  }
  if (before.default !== after.default) {
    changes.push({
      field: 'default',
      before: before.default,
      after: after.default,
    })
  }
  if (before.comment !== after.comment) {
    changes.push({
      field: 'comment',
      before: before.comment,
      after: after.comment,
    })
  }
  if (before.check !== after.check) {
    changes.push({ field: 'check', before: before.check, after: after.check })
  }
  const beforeGen = before.generated ?? null
  const afterGen = after.generated ?? null
  if (beforeGen !== afterGen) {
    changes.push({ field: 'generated', before: beforeGen, after: afterGen })
  }
  return changes
}

const diffConstraints = (
  beforeMap: Readonly<Record<string, Constraint>>,
  afterMap: Readonly<Record<string, Constraint>>,
): ConstraintDiff[] => {
  const diffs: ConstraintDiff[] = []
  const names = new Set([...Object.keys(beforeMap), ...Object.keys(afterMap)])

  for (const name of Array.from(names).sort()) {
    const before = beforeMap[name]
    const after = afterMap[name]
    if (!before && after) {
      diffs.push({
        kind: 'added',
        name,
        constraintType: after.type,
        summary: summarizeConstraint(after),
      })
    } else if (before && !after) {
      diffs.push({
        kind: 'removed',
        name,
        constraintType: before.type,
        summary: summarizeConstraint(before),
      })
    } else if (before && after) {
      const beforeSum = summarizeConstraint(before)
      const afterSum = summarizeConstraint(after)
      if (beforeSum !== afterSum) {
        diffs.push({
          kind: 'modified',
          name,
          constraintType: after.type,
          before: beforeSum,
          after: afterSum,
        })
      }
    }
  }

  return diffs
}

const diffIndexes = (
  beforeMap: Readonly<Record<string, Index>>,
  afterMap: Readonly<Record<string, Index>>,
): IndexDiff[] => {
  const diffs: IndexDiff[] = []
  const names = new Set([...Object.keys(beforeMap), ...Object.keys(afterMap)])

  for (const name of Array.from(names).sort()) {
    const before = beforeMap[name]
    const after = afterMap[name]
    if (!before && after) {
      diffs.push({
        kind: 'added',
        name,
        columns: after.columns,
        unique: after.unique,
      })
    } else if (before && !after) {
      diffs.push({
        kind: 'removed',
        name,
        columns: before.columns,
        unique: before.unique,
      })
    } else if (before && after) {
      const beforeSum = summarizeIndex(before)
      const afterSum = summarizeIndex(after)
      if (beforeSum !== afterSum) {
        diffs.push({
          kind: 'modified',
          name,
          before: beforeSum,
          after: afterSum,
        })
      }
    }
  }

  return diffs
}

const buildAddedTableDiff = (table: Table): TableDiff => {
  const columns: Record<string, ColumnDiff> = {}
  for (const col of Object.values(table.columns)) {
    columns[col.name] = { kind: 'added', columnName: col.name, after: col }
  }
  return {
    kind: 'added',
    tableName: table.name,
    columns,
    constraints: Object.values(table.constraints).map((c) => ({
      kind: 'added',
      name: c.name,
      constraintType: c.type,
      summary: summarizeConstraint(c),
    })),
    indexes: Object.values(table.indexes).map((idx) => ({
      kind: 'added',
      name: idx.name,
      columns: idx.columns,
      unique: idx.unique,
    })),
  }
}

const buildRemovedTableDiff = (table: Table): TableDiff => {
  const columns: Record<string, ColumnDiff> = {}
  for (const col of Object.values(table.columns)) {
    columns[col.name] = { kind: 'removed', columnName: col.name, before: col }
  }
  return {
    kind: 'removed',
    tableName: table.name,
    columns,
    constraints: Object.values(table.constraints).map((c) => ({
      kind: 'removed',
      name: c.name,
      constraintType: c.type,
      summary: summarizeConstraint(c),
    })),
    indexes: Object.values(table.indexes).map((idx) => ({
      kind: 'removed',
      name: idx.name,
      columns: idx.columns,
      unique: idx.unique,
    })),
    removedTableSnapshot: table,
  }
}

export const diffSchemas = (
  baseline: Schema,
  current: Schema,
): SchemaDiffDocument => {
  const tables: Record<string, TableDiff> = {}
  const tableNames = new Set([
    ...Object.keys(baseline.tables),
    ...Object.keys(current.tables),
  ])

  let tablesAdded = 0
  let tablesRemoved = 0
  let tablesModified = 0
  let columnsAdded = 0
  let columnsRemoved = 0
  let columnsModified = 0

  for (const tableName of Array.from(tableNames).sort()) {
    const before = baseline.tables[tableName]
    const after = current.tables[tableName]

    if (!before && after) {
      tablesAdded += 1
      columnsAdded += Object.keys(after.columns).length
      tables[tableName] = buildAddedTableDiff(after)
      continue
    }

    if (before && !after) {
      tablesRemoved += 1
      columnsRemoved += Object.keys(before.columns).length
      tables[tableName] = buildRemovedTableDiff(before)
      continue
    }

    if (!before || !after) continue

    const colDiffs: Record<string, ColumnDiff> = {}
    const colNames = new Set([
      ...Object.keys(before.columns),
      ...Object.keys(after.columns),
    ])

    for (const colName of colNames) {
      const colBefore = before.columns[colName]
      const colAfter = after.columns[colName]
      if (!colBefore && colAfter) {
        columnsAdded += 1
        colDiffs[colName] = {
          kind: 'added',
          columnName: colName,
          after: colAfter,
        }
      } else if (colBefore && !colAfter) {
        columnsRemoved += 1
        colDiffs[colName] = {
          kind: 'removed',
          columnName: colName,
          before: colBefore,
        }
      } else if (colBefore && colAfter) {
        const changes = diffColumn(colBefore, colAfter)
        if (changes.length > 0) {
          columnsModified += 1
          colDiffs[colName] = { kind: 'modified', columnName: colName, changes }
        }
      }
    }

    const constraintDiffs = diffConstraints(
      before.constraints,
      after.constraints,
    )
    const indexDiffs = diffIndexes(before.indexes, after.indexes)
    const commentChanged = before.comment !== after.comment

    if (
      commentChanged ||
      Object.keys(colDiffs).length > 0 ||
      constraintDiffs.length > 0 ||
      indexDiffs.length > 0
    ) {
      tablesModified += 1
      tables[tableName] = {
        kind: 'modified',
        tableName,
        ...(commentChanged
          ? { commentChange: { before: before.comment, after: after.comment } }
          : {}),
        columns: colDiffs,
        constraints: constraintDiffs,
        indexes: indexDiffs,
      }
    }
  }

  // Relation-level diff keyed by structural endpoint identity
  const beforeRels = new Map(
    extractRelationships(baseline).map((r) => [r.id, r]),
  )
  const afterRels = new Map(extractRelationships(current).map((r) => [r.id, r]))
  const relations: Record<string, RelationDiff> = {}
  let relationsAdded = 0
  let relationsRemoved = 0

  for (const [id, rel] of afterRels) {
    if (!beforeRels.has(id)) {
      relationsAdded += 1
      relations[id] = {
        kind: 'added',
        relationId: id,
        sourceTable: rel.sourceTable,
        sourceColumn: rel.sourceColumn,
        targetTable: rel.targetTable,
        targetColumn: rel.targetColumn,
        cardinality: rel.cardinality,
      }
    }
  }

  for (const [id, rel] of beforeRels) {
    if (!afterRels.has(id)) {
      relationsRemoved += 1
      relations[id] = {
        kind: 'removed',
        relationId: id,
        sourceTable: rel.sourceTable,
        sourceColumn: rel.sourceColumn,
        targetTable: rel.targetTable,
        targetColumn: rel.targetColumn,
        cardinality: rel.cardinality,
      }
    }
  }

  return {
    version: 2,
    baselineSources: baseline.meta?.sources ?? [],
    currentSources: current.meta?.sources ?? [],
    summary: {
      tablesAdded,
      tablesRemoved,
      tablesModified,
      columnsAdded,
      columnsRemoved,
      columnsModified,
      relationsAdded,
      relationsRemoved,
    },
    tables,
    relations,
  }
}
