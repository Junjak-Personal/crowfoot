import type { ErdGroup, ErdTable, TintColorKey } from '@crowfoot-v2/erd-engine'

export type LeftPaneRow =
  | {
      readonly kind: 'group'
      readonly key: string
      readonly groupId: string
      readonly name: string
      readonly color?: TintColorKey
      readonly totalCount: number
      readonly changedCount: number
      readonly collapsed: boolean
    }
  | {
      readonly kind: 'table'
      readonly key: string
      readonly table: ErdTable
      readonly groupId: string | null
    }

export type LeftPaneModelInput = {
  readonly tables: readonly ErdTable[]
  readonly groups: readonly ErdGroup[]
  readonly query: string
  readonly changedOnly: boolean
  readonly collapsedGroupIds: ReadonlySet<string>
}

export type LeftPaneModelResult = {
  readonly rows: readonly LeftPaneRow[]
  readonly matchedTableCount: number
  readonly totalTableCount: number
}

const UNGROUPED_ID = '__ungrouped__'

export const buildLeftPaneRows = (
  input: LeftPaneModelInput,
): LeftPaneModelResult => {
  const normalizedQuery = input.query.trim().toLowerCase()
  const tablesById = new Map<string, ErdTable>()

  const matchesFilter = (table: ErdTable): boolean => {
    if (input.changedOnly && !table.diff) return false
    if (!normalizedQuery) return true
    if (table.name.toLowerCase().includes(normalizedQuery)) return true
    if (table.comment?.toLowerCase().includes(normalizedQuery)) return true
    return false
  }

  let matchedTableCount = 0
  for (const table of input.tables) {
    tablesById.set(table.id, table)
    if (matchesFilter(table)) matchedTableCount += 1
  }

  const rows: LeftPaneRow[] = []
  const assignedTableIds = new Set<string>()
  const forceExpand = normalizedQuery.length > 0

  for (const group of input.groups) {
    const memberTables: ErdTable[] = []
    let changedCount = 0

    for (const tableName of group.tableNames) {
      const table = tablesById.get(tableName)
      if (!table) continue
      assignedTableIds.add(table.id)
      if (!matchesFilter(table)) continue
      memberTables.push(table)
      if (table.diff) changedCount += 1
    }

    if (memberTables.length === 0) continue

    const collapsed = !forceExpand && input.collapsedGroupIds.has(group.id)
    rows.push({
      kind: 'group',
      key: `group:${group.id}`,
      groupId: group.id,
      name: group.name,
      color: group.color,
      totalCount: memberTables.length,
      changedCount,
      collapsed,
    })

    if (!collapsed) {
      for (const table of memberTables) {
        rows.push({
          kind: 'table',
          key: `table:${group.id}:${table.id}`,
          table,
          groupId: group.id,
        })
      }
    }
  }

  const ungrouped: ErdTable[] = []
  let ungroupedChanged = 0
  for (const table of input.tables) {
    if (assignedTableIds.has(table.id)) continue
    if (!matchesFilter(table)) continue
    ungrouped.push(table)
    if (table.diff) ungroupedChanged += 1
  }

  if (ungrouped.length > 0) {
    if (input.groups.length > 0) {
      const collapsed =
        !forceExpand && input.collapsedGroupIds.has(UNGROUPED_ID)
      rows.push({
        kind: 'group',
        key: `group:${UNGROUPED_ID}`,
        groupId: UNGROUPED_ID,
        name: 'Ungrouped',
        totalCount: ungrouped.length,
        changedCount: ungroupedChanged,
        collapsed,
      })
      if (!collapsed) {
        for (const table of ungrouped) {
          rows.push({
            kind: 'table',
            key: `table:${UNGROUPED_ID}:${table.id}`,
            table,
            groupId: null,
          })
        }
      }
    } else {
      for (const table of ungrouped) {
        rows.push({
          kind: 'table',
          key: `table:root:${table.id}`,
          table,
          groupId: null,
        })
      }
    }
  }

  return {
    rows,
    matchedTableCount,
    totalTableCount: input.tables.length,
  }
}
