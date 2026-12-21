import type { DiffKind, ErdGroup, ErdTable } from '@crowfoot-v2/erd-engine'

export type PaletteResult =
  | {
      readonly kind: 'table'
      readonly key: string
      readonly tableId: string
      readonly tableName: string
      readonly columnCount: number
      readonly groupName: string | null
      readonly diffKind?: DiffKind
      readonly score: number
    }
  | {
      readonly kind: 'column'
      readonly key: string
      readonly tableId: string
      readonly tableName: string
      readonly columnName: string
      readonly columnType: string
      readonly isPrimaryKey: boolean
      readonly isForeignKey: boolean
      readonly groupName: string | null
      readonly diffKind?: DiffKind
      readonly score: number
    }

const scoreMatch = (
  targetLower: string,
  queryLower: string,
  baseWeight: number,
): number => {
  if (targetLower === queryLower) return baseWeight + 100
  if (targetLower.startsWith(queryLower))
    return baseWeight + 60 - Math.min(30, targetLower.length)
  const idx = targetLower.indexOf(queryLower)
  if (idx !== -1) return baseWeight + 30 - Math.min(25, idx)
  return -1
}

/**
 * High-speed search across 300+ tables and 3,600+ columns for `CommandPalette`.
 */
export const searchPaletteItems = (
  tables: readonly ErdTable[],
  groups: readonly ErdGroup[],
  query: string,
  limit = 40,
): readonly PaletteResult[] => {
  const groupByTable = new Map<string, string>()
  for (const group of groups) {
    for (const tableName of group.tableNames) {
      if (!groupByTable.has(tableName)) {
        groupByTable.set(tableName, group.name)
      }
    }
  }

  const trimmed = query.trim().toLowerCase()
  if (!trimmed) {
    return tables.slice(0, limit).map((table) => ({
      kind: 'table',
      key: `t:${table.id}`,
      tableId: table.id,
      tableName: table.name,
      columnCount: table.columns.length,
      groupName: groupByTable.get(table.id) ?? null,
      diffKind: table.diff?.kind,
      score: 100,
    }))
  }

  const results: PaletteResult[] = []

  for (const table of tables) {
    const groupName = groupByTable.get(table.id) ?? null
    const tableScore = scoreMatch(table.name.toLowerCase(), trimmed, 200)
    if (tableScore > 0) {
      results.push({
        kind: 'table',
        key: `t:${table.id}`,
        tableId: table.id,
        tableName: table.name,
        columnCount: table.columns.length,
        groupName,
        diffKind: table.diff?.kind,
        score: tableScore,
      })
    }

    for (const col of table.columns) {
      const colScore = scoreMatch(col.name.toLowerCase(), trimmed, 100)
      if (colScore > 0) {
        results.push({
          kind: 'column',
          key: `c:${table.id}.${col.name}`,
          tableId: table.id,
          tableName: table.name,
          columnName: col.name,
          columnType: col.type,
          isPrimaryKey: col.isPrimaryKey,
          isForeignKey: col.isForeignKey,
          groupName,
          diffKind: col.diff?.kind ?? table.diff?.kind,
          score: colScore,
        })
      }
    }
  }

  results.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score
    if (a.kind !== b.kind) return a.kind === 'table' ? -1 : 1
    return a.key.localeCompare(b.key)
  })

  return results.slice(0, limit)
}
