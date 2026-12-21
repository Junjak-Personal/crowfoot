import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { deflateSync, inflateSync } from 'node:zlib'
import {
  type GroupEntry,
  type LayoutEntry,
  type MemoEntry,
  TINT_COLOR_KEYS,
  type TintColorKey,
} from '@crowfoot/schema'
import {
  readOptionalGroups,
  readOptionalLayout,
  readOptionalMemos,
  writeJsonFile,
} from '../io/sidecars.ts'

export type FromLinkOptions = {
  readonly url: string
  readonly outputDir?: string
  readonly json?: boolean
}

export type FromLinkReport = {
  readonly outputDir: string
  readonly writtenFiles: readonly string[]
  readonly positionsUpdated: number
  readonly colorsUpdated: number
  readonly groupsCount: number | null
  readonly memosCount: number | null
  readonly hasSchemaEdits: boolean
}

type RecordDiff<T> = {
  readonly changed: Readonly<Record<string, T>>
  readonly removed?: readonly string[]
}

const VALID_TINTS: ReadonlySet<string> = new Set(TINT_COLOR_KEYS)

const toTint = (value: string | undefined): TintColorKey | undefined =>
  value && VALID_TINTS.has(value) ? (value as TintColorKey) : undefined

/** Encodes a string using deflate + URL-safe base64 (v1/v2 URL query contract). */
export const encodeCompressedQueryParam = (value: string): string =>
  deflateSync(Buffer.from(value, 'utf8'))
    .toString('base64')
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '')

/**
 * Decodes a share-link query parameter supporting both:
 * 1. v2 `erd-viewer` `urlSync.ts` encoding: uncompressed base64url(JSON) or raw JSON
 * 2. v1 legacy share-link encoding: zlib deflate + base64url (CSV or JSON)
 */
export const decodeCompressedQueryParam = (raw: string): string => {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return trimmed
  }
  if (/^[A-Za-z0-9_-]+=*$/.test(trimmed)) {
    let b64 = trimmed.replaceAll('-', '+').replaceAll('_', '/')
    while (b64.length % 4 !== 0) b64 += '='
    const buf = Buffer.from(b64, 'base64')
    try {
      return inflateSync(buf).toString('utf8')
    } catch {
      const utf8 = buf.toString('utf8').trim()
      if (utf8.startsWith('{') || utf8.startsWith('[') || utf8.includes(':')) {
        return utf8
      }
    }
  }
  return trimmed
}

const parsePositionEntries = (
  raw: string,
): Record<string, { readonly x: number; readonly y: number }> => {
  const result: Record<string, { x: number; y: number }> = {}
  const trimmedAll = raw.trim()
  if (trimmedAll.startsWith('{')) {
    const parsed: unknown = JSON.parse(trimmedAll)
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      !Array.isArray(parsed)
    ) {
      for (const [name, val] of Object.entries(
        parsed as Record<string, unknown>,
      )) {
        if (typeof val === 'object' && val !== null) {
          const x = Number((val as { x?: unknown }).x)
          const y = Number((val as { y?: unknown }).y)
          if (Number.isFinite(x) && Number.isFinite(y)) {
            result[name] = { x, y }
          }
        }
      }
    }
    return result
  }

  for (const item of trimmedAll.split(',')) {
    const trimmed = item.trim()
    if (!trimmed) continue
    const ySep = trimmed.lastIndexOf(':')
    if (ySep <= 0) continue
    const xSep = trimmed.lastIndexOf(':', ySep - 1)
    if (xSep <= 0) continue

    const name = trimmed.slice(0, xSep)
    const x = Number(trimmed.slice(xSep + 1, ySep))
    const y = Number(trimmed.slice(ySep + 1))
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue
    result[name] = { x, y }
  }
  return result
}

const parseColorEntries = (raw: string): Record<string, TintColorKey> => {
  const result: Record<string, TintColorKey> = {}
  const trimmedAll = raw.trim()
  if (trimmedAll.startsWith('{')) {
    const parsed: unknown = JSON.parse(trimmedAll)
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      !Array.isArray(parsed)
    ) {
      for (const [name, val] of Object.entries(
        parsed as Record<string, unknown>,
      )) {
        if (typeof val === 'string') {
          const color = toTint(val)
          if (color) result[name] = color
        }
      }
    }
    return result
  }

  for (const item of trimmedAll.split(',')) {
    const trimmed = item.trim()
    if (!trimmed) continue
    const sep = trimmed.lastIndexOf(':')
    if (sep <= 0) continue
    const color = toTint(trimmed.slice(sep + 1))
    if (color) result[trimmed.slice(0, sep)] = color
  }
  return result
}

const isRecordDiff = <T>(value: unknown): value is RecordDiff<T> =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  'changed' in value &&
  typeof (value as { changed: unknown }).changed === 'object' &&
  (value as { changed: unknown }).changed !== null

const applyCollectionPatch = <T extends { readonly id: string }>(
  base: readonly T[],
  decoded: unknown,
): T[] => {
  if (Array.isArray(decoded)) {
    return decoded as T[]
  }
  if (!isRecordDiff<T>(decoded)) {
    throw new Error(
      'Expected either a RecordDiff { changed, removed } or an array',
    )
  }

  const removed = new Set(decoded.removed ?? [])
  const changed = new Map<string, T>(Object.entries(decoded.changed))

  const merged: T[] = []
  const seen = new Set<string>()
  for (const item of base) {
    if (removed.has(item.id)) continue
    seen.add(item.id)
    merged.push(changed.get(item.id) ?? item)
  }
  for (const [id, item] of changed) {
    if (!seen.has(id) && !removed.has(id)) {
      merged.push(item)
    }
  }
  return merged
}

export const runFromLinkCommand = (
  options: FromLinkOptions,
): FromLinkReport => {
  let parsedUrl: URL
  try {
    parsedUrl = new URL(options.url)
  } catch {
    throw new Error(`Invalid URL: "${options.url}"`)
  }

  const params = parsedUrl.searchParams
  const rawPositions = params.get('positions')
  const rawColors = params.get('colors')
  const rawGroups = params.get('groups')
  const rawMemos = params.get('memos')
  const rawSchemaEdits = params.get('schemaedits')

  if (
    !rawPositions &&
    !rawColors &&
    !rawGroups &&
    !rawMemos &&
    !rawSchemaEdits
  ) {
    throw new Error(
      'Link carries none of positions, colors, groups, memos, or schemaedits.',
    )
  }

  const outputDir = resolve(options.outputDir ?? 'dist')
  mkdirSync(outputDir, { recursive: true })

  const writtenFiles: string[] = []
  let positionsUpdated = 0
  let colorsUpdated = 0
  let groupsCount: number | null = null
  let memosCount: number | null = null

  if (rawPositions || rawColors) {
    const baseLayout = readOptionalLayout(outputDir) ?? {}
    const nextLayout: Record<string, LayoutEntry> = { ...baseLayout }

    if (rawPositions) {
      const positions = parsePositionEntries(
        decodeCompressedQueryParam(rawPositions),
      )
      for (const [name, pos] of Object.entries(positions)) {
        const prev = nextLayout[name]
        nextLayout[name] = prev?.color
          ? { x: pos.x, y: pos.y, color: prev.color }
          : { x: pos.x, y: pos.y }
        positionsUpdated += 1
      }
    }

    if (rawColors) {
      const colors = parseColorEntries(decodeCompressedQueryParam(rawColors))
      for (const [name, color] of Object.entries(colors)) {
        const prev = nextLayout[name] ?? { x: 0, y: 0 }
        nextLayout[name] = { x: prev.x, y: prev.y, color }
        colorsUpdated += 1
      }
    }

    writeJsonFile(join(outputDir, 'layout.json'), nextLayout)
    writtenFiles.push('layout.json')
  }

  if (rawGroups) {
    const baseGroups = readOptionalGroups(outputDir) ?? []
    const decoded: unknown = JSON.parse(decodeCompressedQueryParam(rawGroups))
    const nextGroups = applyCollectionPatch<GroupEntry>(baseGroups, decoded)
    writeJsonFile(join(outputDir, 'groups.json'), nextGroups)
    writtenFiles.push('groups.json')
    groupsCount = nextGroups.length
  }

  if (rawMemos) {
    const baseMemos = readOptionalMemos(outputDir) ?? []
    const decoded: unknown = JSON.parse(decodeCompressedQueryParam(rawMemos))
    const nextMemos = applyCollectionPatch<MemoEntry>(baseMemos, decoded)
    writeJsonFile(join(outputDir, 'memos.json'), nextMemos)
    writtenFiles.push('memos.json')
    memosCount = nextMemos.length
  }

  return {
    outputDir,
    writtenFiles,
    positionsUpdated,
    colorsUpdated,
    groupsCount,
    memosCount,
    hasSchemaEdits: Boolean(rawSchemaEdits),
  }
}

export const formatFromLinkReportHuman = (report: FromLinkReport): string => {
  const lines = [
    `Extracted sidecars to ${report.outputDir}: ${report.writtenFiles.join(', ') || '(none)'}`,
  ]
  if (report.positionsUpdated > 0 || report.colorsUpdated > 0) {
    lines.push(
      `  layout.json: ${report.positionsUpdated} positions, ${report.colorsUpdated} colors updated`,
    )
  }
  if (report.groupsCount !== null) {
    lines.push(`  groups.json: ${report.groupsCount} groups`)
  }
  if (report.memosCount !== null) {
    lines.push(`  memos.json: ${report.memosCount} memos`)
  }
  if (report.hasSchemaEdits) {
    lines.push(
      '  Note: link also contains ?schemaedits= (schema.json is kept read-only; apply DDL changes in source SQL).',
    )
  }
  return lines.join('\n')
}
