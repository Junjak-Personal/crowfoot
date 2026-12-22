import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  extractRelationships,
  type GroupEntry,
  type LayoutEntry,
} from '@crowfoot/schema'
import { loadSchemaInput } from '../io/inputLoader.ts'
import {
  readOptionalSchema,
  readStrictGroups,
  readStrictLayout,
  readStrictMemos,
  writeJsonFile,
} from '../io/sidecars.ts'

export type PlanCommandOptions = {
  readonly input: string
  readonly format?: string
  readonly layoutDir?: string
  readonly check?: boolean
  readonly update?: boolean
  readonly json?: boolean
}

export type DuplicateGroupTable = {
  readonly tableName: string
  readonly groupIds: readonly string[]
}

export type PlanReport = {
  readonly layoutDir: string
  readonly totalTables: number
  readonly addedTables: readonly string[]
  readonly removedTables: readonly string[]
  readonly orphanTables: readonly string[]
  readonly unplacedInLayout: readonly string[]
  readonly staleLayoutKeys: readonly string[]
  readonly staleGroupTables: readonly {
    readonly groupId: string
    readonly tableName: string
  }[]
  readonly ungroupedTables: readonly string[]
  readonly duplicateGroupTables: readonly DuplicateGroupTable[]
  readonly memoCount: number
  readonly updatedFiles: readonly string[]
  readonly errors: readonly string[]
  readonly exitCode: number
}

export const runPlanCommand = async (
  options: PlanCommandOptions,
): Promise<PlanReport> => {
  if (options.check && options.update) {
    throw new Error('Cannot combine --check and --update')
  }

  const layoutDir = resolve(options.layoutDir ?? 'dist')
  const loaded = await loadSchemaInput(options.input, options.format)
  const currentSchema = loaded.schema
  const sortedCurrentNames = Object.keys(currentSchema.tables).sort()
  const currentNames = new Set(sortedCurrentNames)

  const prevSchema = readOptionalSchema(layoutDir)
  const existingLayout = readStrictLayout(layoutDir)
  const existingGroups = readStrictGroups(layoutDir)
  const existingMemos = readStrictMemos(layoutDir)

  const prevNames = new Set(Object.keys(prevSchema?.tables ?? {}))
  const addedTables = sortedCurrentNames.filter((n) => !prevNames.has(n))
  const removedTables = Array.from(prevNames)
    .filter((n) => !currentNames.has(n))
    .sort()

  const connected = new Set<string>()
  for (const rel of extractRelationships(currentSchema)) {
    if (
      currentNames.has(rel.sourceTable) &&
      currentNames.has(rel.targetTable)
    ) {
      connected.add(rel.sourceTable)
      connected.add(rel.targetTable)
    }
  }
  const orphanTables = sortedCurrentNames.filter((n) => !connected.has(n))

  const layoutKeyList = Object.keys(existingLayout ?? {})
  const layoutKeys = new Set(layoutKeyList)
  const unplacedInLayout = sortedCurrentNames.filter((n) => !layoutKeys.has(n))
  const staleLayoutKeys = layoutKeyList
    .filter((n) => !currentNames.has(n))
    .sort()

  const staleGroupTables: { groupId: string; tableName: string }[] = []
  const groupIdsByTable = new Map<string, string[]>()
  const referencedGroupTables: string[] = []
  const groupedTableSet = new Set<string>()

  for (const group of existingGroups ?? []) {
    const seenInGroup = new Set<string>()
    for (const tableName of group.tableNames) {
      referencedGroupTables.push(tableName)
      groupedTableSet.add(tableName)
      if (!currentNames.has(tableName)) {
        staleGroupTables.push({ groupId: group.id, tableName })
      }
      if (!seenInGroup.has(tableName)) {
        seenInGroup.add(tableName)
        const ids = groupIdsByTable.get(tableName)
        if (ids) ids.push(group.id)
        else groupIdsByTable.set(tableName, [group.id])
      }
    }
  }

  const hasGroups = Boolean(existingGroups && existingGroups.length > 0)
  const ungroupedTables = hasGroups
    ? sortedCurrentNames.filter((n) => !groupedTableSet.has(n))
    : []

  const duplicateGroupTables: DuplicateGroupTable[] = Array.from(
    groupIdsByTable.entries(),
  )
    .filter(([, ids]) => ids.length >= 2)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([tableName, groupIds]) => ({ tableName, groupIds }))

  const updatedFiles: string[] = []
  const errors: string[] = []
  let exitCode = 0

  if (options.check) {
    const hasIssues =
      staleGroupTables.length > 0 ||
      ungroupedTables.length > 0 ||
      duplicateGroupTables.length > 0
    exitCode = hasIssues ? 1 : 0
  } else if (options.update) {
    const schemaExample = sortedCurrentNames[0] ?? '(empty)'

    // Validate all sidecars before writing any file (including schema.json)
    if (
      existingGroups &&
      referencedGroupTables.length > 0 &&
      !referencedGroupTables.some((t) => currentNames.has(t))
    ) {
      errors.push(
        `Refusing to update: none of the ${referencedGroupTables.length} table name(s) in groups.json match the schema (e.g. groups.json has "${referencedGroupTables[0]}", schema has "${schemaExample}"). No files were modified.`,
      )
    }

    if (
      existingLayout &&
      layoutKeyList.length > 0 &&
      !layoutKeyList.some((k) => currentNames.has(k))
    ) {
      errors.push(
        `Refusing to update: none of the ${layoutKeyList.length} table name(s) in layout.json match the schema (e.g. layout.json has "${layoutKeyList[0]}", schema has "${schemaExample}"). No files were modified.`,
      )
    }

    if (errors.length > 0) {
      exitCode = 1
    } else {
      mkdirSync(layoutDir, { recursive: true })
      writeJsonFile(join(layoutDir, 'schema.json'), currentSchema)
      updatedFiles.push('schema.json')

      if (existingLayout && staleLayoutKeys.length > 0) {
        const cleaned: Record<string, LayoutEntry> = {}
        for (const [k, entry] of Object.entries(existingLayout)) {
          if (currentNames.has(k)) cleaned[k] = entry
        }
        writeJsonFile(join(layoutDir, 'layout.json'), cleaned)
        updatedFiles.push('layout.json')
      }

      if (existingGroups && staleGroupTables.length > 0) {
        const cleanedGroups: GroupEntry[] = []
        for (const g of existingGroups) {
          const remaining = g.tableNames.filter((t) => currentNames.has(t))
          if (remaining.length > 0) {
            cleanedGroups.push({ ...g, tableNames: remaining })
          }
        }
        writeJsonFile(join(layoutDir, 'groups.json'), cleanedGroups)
        updatedFiles.push('groups.json')
      }
    }
  }

  return {
    layoutDir,
    totalTables: currentNames.size,
    addedTables,
    removedTables,
    orphanTables,
    unplacedInLayout,
    staleLayoutKeys,
    staleGroupTables,
    ungroupedTables,
    duplicateGroupTables,
    memoCount: existingMemos?.length ?? 0,
    updatedFiles,
    errors,
    exitCode,
  }
}

export const formatPlanReportHuman = (report: PlanReport): string => {
  const lines = [
    `Plan for ${report.layoutDir} (${report.totalTables} tables, ${report.memoCount} memos)`,
    `  New tables: ${report.addedTables.length}`,
    `  Removed tables: ${report.removedTables.length}`,
    `  Orphan tables (no FK): ${report.orphanTables.length}`,
    `  Unplaced in layout.json: ${report.unplacedInLayout.length}`,
    `  Stale keys in layout.json: ${report.staleLayoutKeys.length}`,
    `  Stale group references: ${report.staleGroupTables.length}`,
    `  Ungrouped tables: ${report.ungroupedTables.length}`,
    `  Duplicate group tables: ${report.duplicateGroupTables.length}`,
  ]
  if (report.staleGroupTables.length > 0) {
    lines.push(
      `    Stale: ${report.staleGroupTables
        .map((s) => `${s.tableName} (${s.groupId})`)
        .join(', ')}`,
    )
  }
  if (report.ungroupedTables.length > 0) {
    lines.push(`    Ungrouped: ${report.ungroupedTables.join(', ')}`)
  }
  if (report.duplicateGroupTables.length > 0) {
    lines.push(
      `    Duplicates: ${report.duplicateGroupTables
        .map((d) => `${d.tableName} (${d.groupIds.join(', ')})`)
        .join(', ')}`,
    )
  }
  if (report.updatedFiles.length > 0) {
    lines.push(`  Updated: ${report.updatedFiles.join(', ')}`)
  }
  for (const err of report.errors) {
    lines.push(`  ERROR: ${err}`)
  }
  return lines.join('\n')
}
