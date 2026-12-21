import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  extractRelationships,
  type GroupEntry,
  type LayoutEntry,
} from '@crowfoot/schema'
import { loadSchemaInput } from '../io/inputLoader.ts'
import {
  readOptionalGroups,
  readOptionalLayout,
  readOptionalMemos,
  readOptionalSchema,
  writeJsonFile,
} from '../io/sidecars.ts'

export type PlanCommandOptions = {
  readonly input: string
  readonly format?: string
  readonly layoutDir?: string
  readonly update?: boolean
  readonly json?: boolean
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
  readonly memoCount: number
  readonly updatedFiles: readonly string[]
}

export const runPlanCommand = async (
  options: PlanCommandOptions,
): Promise<PlanReport> => {
  const layoutDir = resolve(options.layoutDir ?? 'dist')
  const loaded = await loadSchemaInput(options.input, options.format)
  const currentSchema = loaded.schema
  const currentNames = new Set(Object.keys(currentSchema.tables))

  const prevSchema = readOptionalSchema(layoutDir)
  const existingLayout = readOptionalLayout(layoutDir)
  const existingGroups = readOptionalGroups(layoutDir)
  const existingMemos = readOptionalMemos(layoutDir)

  const prevNames = new Set(Object.keys(prevSchema?.tables ?? {}))
  const addedTables = Array.from(currentNames)
    .filter((n) => !prevNames.has(n))
    .sort()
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
  const orphanTables = Array.from(currentNames)
    .filter((n) => !connected.has(n))
    .sort()

  const layoutKeys = new Set(Object.keys(existingLayout ?? {}))
  const unplacedInLayout = Array.from(currentNames)
    .filter((n) => !layoutKeys.has(n))
    .sort()
  const staleLayoutKeys = Array.from(layoutKeys)
    .filter((n) => !currentNames.has(n))
    .sort()

  const staleGroupTables: { groupId: string; tableName: string }[] = []
  for (const group of existingGroups ?? []) {
    for (const tableName of group.tableNames) {
      if (!currentNames.has(tableName)) {
        staleGroupTables.push({ groupId: group.id, tableName })
      }
    }
  }

  const updatedFiles: string[] = []

  if (options.update) {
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

  return {
    layoutDir,
    totalTables: currentNames.size,
    addedTables,
    removedTables,
    orphanTables,
    unplacedInLayout,
    staleLayoutKeys,
    staleGroupTables,
    memoCount: existingMemos?.length ?? 0,
    updatedFiles,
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
  ]
  if (report.updatedFiles.length > 0) {
    lines.push(`  Updated: ${report.updatedFiles.join(', ')}`)
  }
  return lines.join('\n')
}
