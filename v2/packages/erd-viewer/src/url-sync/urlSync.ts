import {
  computeSchemaEditsDiff,
  type DiffDisplayMode,
  type ErdDocument,
  type ErdEngine,
  type FocusDepth,
  type FocusState,
  hasSchemaEdits,
  type Point2D,
  type SchemaEditsState,
  type ShowMode,
  type TintColorKey,
} from '@crowfoot-v2/erd-engine'
import type { GroupsDocument, MemosDocument } from '@crowfoot-v2/schema'

export type ViewerUrlState = {
  readonly active: string | null
  readonly show: ShowMode
  readonly hidden: readonly string[]
  readonly showGroups: boolean
  readonly diff: DiffDisplayMode
  readonly focus: FocusState
  readonly edit?: boolean
  readonly positions?: Readonly<Record<string, Point2D>>
  readonly colors?: Readonly<Record<string, TintColorKey>>
  readonly groups?: GroupsDocument
  readonly memos?: MemosDocument
  readonly schemaEdits?: SchemaEditsState
}

const SHOW_FROM_URL: Readonly<Record<string, ShowMode>> = {
  all: 'ALL_FIELDS',
  table: 'TABLE_NAME',
  key: 'KEY_ONLY',
}

const SHOW_TO_URL: Readonly<Record<ShowMode, string>> = {
  ALL_FIELDS: 'all',
  TABLE_NAME: 'table',
  KEY_ONLY: 'key',
}

const DIFF_FROM_URL: Readonly<Record<string, DiffDisplayMode>> = {
  off: 'off',
  overlay: 'overlay',
  changed: 'only',
  only: 'only',
}

const DIFF_TO_URL: Readonly<Record<DiffDisplayMode, string>> = {
  off: 'off',
  overlay: 'overlay',
  only: 'changed',
}

const MANAGED_KEYS = new Set([
  'active',
  'show',
  'hidden',
  'showgroups',
  'diff',
  'focus',
  'edit',
  'positions',
  'colors',
  'groups',
  'memos',
  'schemaedits',
])

const encodeBase64Url = (text: string): string => {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '')
}

const decodeBase64Url = (encoded: string): string => {
  const padded = encoded.replace(/-/g, '+').replace(/_/g, '/')
  const padLen = (4 - (padded.length % 4)) % 4
  const binary = atob(`${padded}${'='.repeat(padLen)}`)
  const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0))
  return new TextDecoder().decode(bytes)
}

export const encodeUrlJson = (value: unknown): string =>
  encodeBase64Url(JSON.stringify(value))

export const decodeUrlJson = <T>(raw: string): T | null => {
  const trimmed = raw.trim()
  if (!trimmed) return null
  try {
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      return JSON.parse(trimmed) as T
    }
    return JSON.parse(decodeBase64Url(trimmed)) as T
  } catch {
    return null
  }
}

const parseFocusParam = (raw: string): FocusState => {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const lastColon = trimmed.lastIndexOf(':')
  if (lastColon === -1) {
    return { tableId: trimmed, depth: 1 }
  }
  const tableId = trimmed.slice(0, lastColon).trim()
  const depthRaw = Number.parseInt(trimmed.slice(lastColon + 1), 10)
  if (!tableId) return null
  const depth: FocusDepth = depthRaw === 2 ? 2 : depthRaw === 3 ? 3 : 1
  return { tableId, depth }
}

const parseShowGroupsParam = (raw: string): boolean | undefined => {
  const lower = raw.trim().toLowerCase()
  if (lower === 'on' || lower === 'true' || lower === '1') return true
  if (lower === 'off' || lower === 'false' || lower === '0') return false
  return undefined
}

/**
 * Parses lightweight URL query parameters compatible with v1 share links plus
 * v2 Diff, Focus Mode, and Edit Mode deltas (`?active=`, `?show=`, `?hidden=`,
 * `?showgroups=`, `?diff=`, `?focus=`, `?edit=1`, `?positions=`, `?colors=`,
 * `?groups=`, `?memos=`, `?schemaedits=`).
 */
export const parseViewerUrlState = (
  search: string,
): Partial<ViewerUrlState> => {
  const params = new URLSearchParams(search)
  const parsed: {
    active?: string | null
    show?: ShowMode
    hidden?: readonly string[]
    showGroups?: boolean
    diff?: DiffDisplayMode
    focus?: FocusState
    edit?: boolean
    positions?: Readonly<Record<string, Point2D>>
    colors?: Readonly<Record<string, TintColorKey>>
    groups?: GroupsDocument
    memos?: MemosDocument
    schemaEdits?: SchemaEditsState
  } = {}

  const active = params.get('active')
  if (active !== null) {
    const trimmed = active.trim()
    parsed.active = trimmed.length > 0 ? trimmed : null
  }

  const showRaw = params.get('show')
  if (showRaw !== null) {
    const mapped = SHOW_FROM_URL[showRaw.trim().toLowerCase()]
    if (mapped) parsed.show = mapped
  }

  const hiddenRaw = params.get('hidden')
  if (hiddenRaw !== null) {
    parsed.hidden = Array.from(
      new Set(
        hiddenRaw
          .split(',')
          .map((item) => item.trim())
          .filter((item) => item.length > 0),
      ),
    )
  }

  const showGroupsRaw = params.get('showgroups')
  if (showGroupsRaw !== null) {
    const mapped = parseShowGroupsParam(showGroupsRaw)
    if (mapped !== undefined) parsed.showGroups = mapped
  }

  const diffRaw = params.get('diff')
  if (diffRaw !== null) {
    const mapped = DIFF_FROM_URL[diffRaw.trim().toLowerCase()]
    if (mapped) parsed.diff = mapped
  }

  const focusRaw = params.get('focus')
  if (focusRaw !== null) {
    parsed.focus = parseFocusParam(focusRaw)
  }

  const editRaw = params.get('edit')
  if (editRaw === '1' || editRaw === 'true') {
    parsed.edit = true
  } else if (editRaw === '0' || editRaw === 'false') {
    parsed.edit = false
  }

  const positionsRaw = params.get('positions')
  if (positionsRaw) {
    const decoded = decodeUrlJson<Record<string, Point2D>>(positionsRaw)
    if (decoded && typeof decoded === 'object' && !Array.isArray(decoded)) {
      parsed.positions = decoded
    }
  }

  const colorsRaw = params.get('colors')
  if (colorsRaw) {
    const decoded = decodeUrlJson<Record<string, TintColorKey>>(colorsRaw)
    if (decoded && typeof decoded === 'object' && !Array.isArray(decoded)) {
      parsed.colors = decoded
    }
  }

  const groupsRaw = params.get('groups')
  if (groupsRaw) {
    const decoded = decodeUrlJson<GroupsDocument>(groupsRaw)
    if (Array.isArray(decoded)) {
      parsed.groups = decoded
    }
  }

  const memosRaw = params.get('memos')
  if (memosRaw) {
    const decoded = decodeUrlJson<MemosDocument>(memosRaw)
    if (Array.isArray(decoded)) {
      parsed.memos = decoded
    }
  }

  const schemaEditsRaw = params.get('schemaedits')
  if (schemaEditsRaw) {
    const decoded = decodeUrlJson<SchemaEditsState>(schemaEditsRaw)
    if (decoded && typeof decoded === 'object' && !Array.isArray(decoded)) {
      parsed.schemaEdits = decoded
    }
  }

  return parsed
}

/**
 * Serializes viewer + edit-delta state into a `?query` string while preserving
 * any unrelated query parameters already present in `existingSearch`.
 */
export const serializeViewerUrlState = (
  state: ViewerUrlState,
  options: {
    readonly existingSearch?: string
    readonly hasDiff?: boolean
  } = {},
): string => {
  const params = new URLSearchParams(options.existingSearch ?? '')
  for (const key of MANAGED_KEYS) {
    params.delete(key)
  }

  if (state.active) {
    params.set('active', state.active)
  }

  if (state.show !== 'ALL_FIELDS') {
    params.set('show', SHOW_TO_URL[state.show])
  }

  if (state.hidden.length > 0) {
    const sorted = Array.from(new Set(state.hidden)).sort()
    params.set('hidden', sorted.join(','))
  }

  if (!state.showGroups) {
    params.set('showgroups', 'off')
  }

  if (options.hasDiff !== false) {
    const defaultDiff: DiffDisplayMode = options.hasDiff ? 'overlay' : 'off'
    if (state.diff !== defaultDiff) {
      params.set('diff', DIFF_TO_URL[state.diff])
    }
  }

  if (state.focus) {
    params.set('focus', `${state.focus.tableId}:${state.focus.depth}`)
  }

  if (state.edit) {
    params.set('edit', '1')
  }

  if (state.positions && Object.keys(state.positions).length > 0) {
    params.set('positions', encodeUrlJson(state.positions))
  }

  if (state.colors && Object.keys(state.colors).length > 0) {
    params.set('colors', encodeUrlJson(state.colors))
  }

  if (state.groups) {
    params.set('groups', encodeUrlJson(state.groups))
  }

  if (state.memos) {
    params.set('memos', encodeUrlJson(state.memos))
  }

  if (state.schemaEdits && hasSchemaEdits(state.schemaEdits)) {
    params.set('schemaedits', encodeUrlJson(state.schemaEdits))
  }

  const qs = params.toString()
  return qs.length > 0 ? `?${qs}` : ''
}

const groupsEqual = (
  a: ErdDocument['groups'],
  b: ErdDocument['groups'],
): boolean => JSON.stringify(a) === JSON.stringify(b)

const memosEqual = (
  a: ErdDocument['memos'],
  b: ErdDocument['memos'],
): boolean => JSON.stringify(a) === JSON.stringify(b)

/**
 * Computes only the edit deltas between `baseDoc` and `currentDoc` so untouched
 * items do not bloat shareable URLs.
 */
export const extractEditUrlDeltas = (
  baseDoc: ErdDocument,
  currentDoc: ErdDocument,
): Pick<
  ViewerUrlState,
  'positions' | 'colors' | 'groups' | 'memos' | 'schemaEdits'
> => {
  const baseById = new Map(baseDoc.tables.map((t) => [t.id, t]))
  const positions: Record<string, Point2D> = {}
  const colors: Record<string, TintColorKey> = {}

  for (const current of currentDoc.tables) {
    const base = baseById.get(current.id)
    if (!base) continue
    if (
      Math.round(base.x) !== Math.round(current.x) ||
      Math.round(base.y) !== Math.round(current.y)
    ) {
      positions[current.id] = {
        x: Math.round(current.x),
        y: Math.round(current.y),
      }
    }
    if (base.color !== current.color && current.color) {
      colors[current.id] = current.color
    }
  }

  const schemaEdits = computeSchemaEditsDiff(baseDoc, currentDoc)

  return {
    ...(Object.keys(positions).length > 0 ? { positions } : {}),
    ...(Object.keys(colors).length > 0 ? { colors } : {}),
    ...(!groupsEqual(baseDoc.groups, currentDoc.groups)
      ? {
          groups: currentDoc.groups.map((g) => ({
            id: g.id,
            name: g.name,
            tableNames: [...g.tableNames],
            ...(g.color ? { color: g.color } : {}),
          })),
        }
      : {}),
    ...(!memosEqual(baseDoc.memos, currentDoc.memos)
      ? {
          memos: currentDoc.memos.map((m) => ({
            id: m.id,
            text: m.text,
            x: Math.round(m.x),
            y: Math.round(m.y),
            width: Math.round(m.width),
            height: Math.round(m.height),
            fontSize: m.fontSize,
            ...(m.color ? { color: m.color } : {}),
          })),
        }
      : {}),
    ...(hasSchemaEdits(schemaEdits) ? { schemaEdits } : {}),
  }
}

export const applyParsedEditUrlToEngine = (
  engine: ErdEngine,
  parsed: Partial<ViewerUrlState>,
): void => {
  if (parsed.edit !== undefined) engine.setEditMode(parsed.edit)
  if (parsed.positions) {
    engine.applyTablePositions(parsed.positions, {
      fit: false,
      recordHistory: false,
    })
  }
  if (parsed.colors) {
    const layoutEntries: Record<
      string,
      { x: number; y: number; color?: TintColorKey }
    > = {}
    const doc = engine.getDocument()
    for (const [id, color] of Object.entries(parsed.colors)) {
      const t = doc.tables.find((item) => item.id === id)
      if (t) layoutEntries[id] = { x: t.x, y: t.y, color }
    }
    engine.applyLayoutDocument(layoutEntries, { recordHistory: false })
  }
  if (parsed.groups) {
    engine.applyGroupsDocument(parsed.groups, { recordHistory: false })
  }
  if (parsed.memos) {
    engine.applyMemosDocument(parsed.memos, { recordHistory: false })
  }
  if (parsed.schemaEdits) {
    engine.applySchemaEdits(parsed.schemaEdits, { recordHistory: false })
  }
}

export type DebouncedUrlWriter = {
  readonly schedule: (state: ViewerUrlState, hasDiff: boolean) => void
  readonly flush: () => void
  readonly cancel: () => void
}

export type UrlWriterOptions = {
  readonly delayMs?: number
  readonly write?: (url: string) => void
  readonly getLocation?: () => {
    readonly pathname: string
    readonly search: string
    readonly hash: string
  }
}

export const createDebouncedUrlWriter = (
  options: UrlWriterOptions = {},
): DebouncedUrlWriter => {
  const delayMs = options.delayMs ?? 300
  const getLocation =
    options.getLocation ??
    (() => ({
      pathname: window.location.pathname,
      search: window.location.search,
      hash: window.location.hash,
    }))
  const write =
    options.write ??
    ((url: string) => {
      window.history.replaceState(window.history.state, '', url)
    })

  let timer: ReturnType<typeof setTimeout> | null = null
  let pending: {
    readonly state: ViewerUrlState
    readonly hasDiff: boolean
  } | null = null

  const commit = (): void => {
    if (!pending) return
    const current = pending
    pending = null
    const loc = getLocation()
    const nextSearch = serializeViewerUrlState(current.state, {
      existingSearch: loc.search,
      hasDiff: current.hasDiff,
    })
    const nextUrl = `${loc.pathname}${nextSearch}${loc.hash}`
    const currentUrl = `${loc.pathname}${loc.search}${loc.hash}`
    if (nextUrl !== currentUrl) {
      write(nextUrl)
    }
  }

  return {
    schedule: (state, hasDiff) => {
      pending = { state, hasDiff }
      if (timer !== null) clearTimeout(timer)
      timer = setTimeout(() => {
        timer = null
        commit()
      }, delayMs)
    },
    flush: () => {
      if (timer !== null) {
        clearTimeout(timer)
        timer = null
      }
      commit()
    },
    cancel: () => {
      if (timer !== null) {
        clearTimeout(timer)
        timer = null
      }
      pending = null
    },
  }
}
