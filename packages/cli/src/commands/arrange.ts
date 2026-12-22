import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  buildGroupRects,
  buildTableRects,
  findGroupOverlaps,
  findTableOverlaps,
  findUngroupedIntrusions,
  type GroupOverlapPair,
  type OverlapPair,
  type UngroupedIntrusion,
} from '../arrange/geometry.ts'
import { computeArrangedLayout } from '../arrange/layoutRunner.ts'
import { loadSchemaInput } from '../io/inputLoader.ts'
import {
  readStrictGroups,
  readStrictLayout,
  readStrictMemos,
  writeJsonFile,
} from '../io/sidecars.ts'

export type ArrangeCommandOptions = {
  readonly input: string
  readonly format?: string
  readonly layoutDir?: string
  readonly check?: boolean
  readonly json?: boolean
}

export type ArrangeReport = {
  readonly mode: 'check' | 'arrange'
  readonly layoutDir: string
  readonly tableCount: number
  readonly groupCount: number
  readonly unplaced: readonly string[]
  readonly overlaps: readonly OverlapPair[]
  readonly groupOverlaps: readonly GroupOverlapPair[]
  readonly ungroupedIntrusions: readonly UngroupedIntrusion[]
  readonly warnings: readonly string[]
  readonly connectedCount?: number
  readonly orphanCount?: number
  readonly elapsedMs: number
  readonly exitCode: number
}

const collectUnknownGroupTableWarnings = (
  schemaTables: Readonly<Record<string, unknown>>,
  groups: readonly { readonly tableNames: readonly string[] }[],
): string[] => {
  const unknown = new Set<string>()
  for (const group of groups) {
    for (const name of group.tableNames) {
      if (!(name in schemaTables)) unknown.add(name)
    }
  }
  if (unknown.size === 0) return []
  const sorted = Array.from(unknown).sort()
  return [
    `Warning: groups.json references ${sorted.length} table(s) not found in schema (e.g. ${sorted.slice(0, 3).join(', ')})`,
  ]
}

export const runArrangeCommand = async (
  options: ArrangeCommandOptions,
): Promise<ArrangeReport> => {
  const start = performance.now()
  const layoutDir = resolve(options.layoutDir ?? 'dist')
  const loaded = await loadSchemaInput(options.input, options.format)
  const existingLayout = readStrictLayout(layoutDir) ?? {}
  const groups = readStrictGroups(layoutDir) ?? []
  readStrictMemos(layoutDir)
  const tableCount = Object.keys(loaded.schema.tables).length
  const warnings = collectUnknownGroupTableWarnings(
    loaded.schema.tables,
    groups,
  )

  if (options.check) {
    const { rects, unplaced } = buildTableRects(loaded.schema, existingLayout)
    const overlaps = findTableOverlaps(rects)
    const groupRects = buildGroupRects(rects, groups)
    const groupOverlaps = findGroupOverlaps(groupRects)
    const ungroupedIntrusions = findUngroupedIntrusions(
      rects,
      groups,
      groupRects,
    )
    const exitCode =
      overlaps.length > 0 ||
      unplaced.length > 0 ||
      groupOverlaps.length > 0 ||
      ungroupedIntrusions.length > 0
        ? 1
        : 0
    return {
      mode: 'check',
      layoutDir,
      tableCount,
      groupCount: groupRects.length,
      unplaced,
      overlaps,
      groupOverlaps,
      ungroupedIntrusions,
      warnings,
      elapsedMs: Math.round(performance.now() - start),
      exitCode,
    }
  }

  const arranged = await computeArrangedLayout(
    loaded.schema,
    existingLayout,
    groups,
  )
  mkdirSync(layoutDir, { recursive: true })
  writeJsonFile(join(layoutDir, 'layout.json'), arranged.layout)

  const { rects, unplaced } = buildTableRects(loaded.schema, arranged.layout)
  const overlaps = findTableOverlaps(rects)
  const groupRects = buildGroupRects(rects, groups)
  const groupOverlaps = findGroupOverlaps(groupRects)
  const ungroupedIntrusions = findUngroupedIntrusions(rects, groups, groupRects)
  const exitCode =
    overlaps.length > 0 ||
    unplaced.length > 0 ||
    groupOverlaps.length > 0 ||
    ungroupedIntrusions.length > 0
      ? 1
      : 0

  return {
    mode: 'arrange',
    layoutDir,
    tableCount,
    groupCount: groupRects.length,
    unplaced,
    overlaps,
    groupOverlaps,
    ungroupedIntrusions,
    warnings,
    connectedCount: arranged.connectedCount,
    orphanCount: arranged.orphanCount,
    elapsedMs: arranged.elapsedMs,
    exitCode,
  }
}

export const formatArrangeReportHuman = (report: ArrangeReport): string => {
  if (report.mode === 'check') {
    if (report.exitCode === 0) {
      if (report.groupCount > 0) {
        return `OK: ${report.tableCount} tables and ${report.groupCount} groups checked in ${report.layoutDir} (0 overlaps, 0 group overlaps, 0 intrusions, 0 unplaced, ${report.elapsedMs}ms)`
      }
      return `OK: ${report.tableCount} tables checked in ${report.layoutDir} (0 overlaps, 0 unplaced, ${report.elapsedMs}ms)`
    }
    const lines = [
      `FAIL: layout check found issues in ${report.layoutDir} (${report.elapsedMs}ms)`,
    ]
    if (report.unplaced.length > 0) {
      lines.push(
        `  Unplaced tables (${report.unplaced.length}): ${report.unplaced.slice(0, 10).join(', ')}`,
      )
    }
    if (report.overlaps.length > 0) {
      lines.push(`  Overlapping pairs (${report.overlaps.length}):`)
      for (const pair of report.overlaps.slice(0, 10)) {
        lines.push(
          `    - ${pair.a} × ${pair.b} (${pair.overlapX}×${pair.overlapY}px)`,
        )
      }
    }
    if (report.groupOverlaps.length > 0) {
      lines.push(`  Overlapping group boxes (${report.groupOverlaps.length}):`)
      for (const pair of report.groupOverlaps.slice(0, 10)) {
        lines.push(
          `    - ${pair.a} × ${pair.b} (${pair.overlapX}×${pair.overlapY}px)`,
        )
      }
    }
    if (report.ungroupedIntrusions.length > 0) {
      lines.push(
        `  Ungrouped tables inside group boxes (${report.ungroupedIntrusions.length}):`,
      )
      for (const item of report.ungroupedIntrusions.slice(0, 10)) {
        lines.push(
          `    - ${item.table} inside ${item.group} (${item.overlapX}×${item.overlapY}px)`,
        )
      }
    }
    return lines.join('\n')
  }

  const groupSuffix =
    report.groupCount > 0
      ? `, ${report.groupCount} groups, ${report.groupOverlaps.length} group overlaps`
      : ''
  return `Arranged ${report.tableCount} tables (${report.connectedCount ?? 0} connected, ${report.orphanCount ?? 0} orphan${groupSuffix}) → ${join(report.layoutDir, 'layout.json')} (${report.overlaps.length} overlaps, ${report.elapsedMs}ms)`
}
