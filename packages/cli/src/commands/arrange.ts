import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  buildTableRects,
  findTableOverlaps,
  type OverlapPair,
} from '../arrange/geometry.ts'
import { computeArrangedLayout } from '../arrange/layoutRunner.ts'
import { loadSchemaInput } from '../io/inputLoader.ts'
import { readOptionalLayout, writeJsonFile } from '../io/sidecars.ts'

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
  readonly unplaced: readonly string[]
  readonly overlaps: readonly OverlapPair[]
  readonly connectedCount?: number
  readonly orphanCount?: number
  readonly elapsedMs: number
  readonly exitCode: number
}

export const runArrangeCommand = async (
  options: ArrangeCommandOptions,
): Promise<ArrangeReport> => {
  const start = performance.now()
  const layoutDir = resolve(options.layoutDir ?? 'dist')
  const loaded = await loadSchemaInput(options.input, options.format)
  const existingLayout = readOptionalLayout(layoutDir) ?? {}
  const tableCount = Object.keys(loaded.schema.tables).length

  if (options.check) {
    const { rects, unplaced } = buildTableRects(loaded.schema, existingLayout)
    const overlaps = findTableOverlaps(rects)
    const exitCode = overlaps.length > 0 || unplaced.length > 0 ? 1 : 0
    return {
      mode: 'check',
      layoutDir,
      tableCount,
      unplaced,
      overlaps,
      elapsedMs: Math.round(performance.now() - start),
      exitCode,
    }
  }

  const arranged = await computeArrangedLayout(loaded.schema, existingLayout)
  mkdirSync(layoutDir, { recursive: true })
  writeJsonFile(join(layoutDir, 'layout.json'), arranged.layout)

  const { rects, unplaced } = buildTableRects(loaded.schema, arranged.layout)
  const overlaps = findTableOverlaps(rects)

  return {
    mode: 'arrange',
    layoutDir,
    tableCount,
    unplaced,
    overlaps,
    connectedCount: arranged.connectedCount,
    orphanCount: arranged.orphanCount,
    elapsedMs: arranged.elapsedMs,
    exitCode: overlaps.length > 0 || unplaced.length > 0 ? 1 : 0,
  }
}

export const formatArrangeReportHuman = (report: ArrangeReport): string => {
  if (report.mode === 'check') {
    if (report.exitCode === 0) {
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
    return lines.join('\n')
  }

  return `Arranged ${report.tableCount} tables (${report.connectedCount ?? 0} connected, ${report.orphanCount ?? 0} orphan) → ${join(report.layoutDir, 'layout.json')} (${report.overlaps.length} overlaps, ${report.elapsedMs}ms)`
}
