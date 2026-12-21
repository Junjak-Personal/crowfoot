import type {
  DiffDisplayMode,
  FocusDepth,
  FocusState,
  ShowMode,
} from '@crowfoot-v2/erd-engine'

export type ViewerUrlState = {
  readonly active: string | null
  readonly show: ShowMode
  readonly hidden: readonly string[]
  readonly showGroups: boolean
  readonly diff: DiffDisplayMode
  readonly focus: FocusState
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
])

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
 * v2 Diff and Focus Mode parameters (`?active=`, `?show=`, `?hidden=`,
 * `?showgroups=`, `?diff=`, `?focus=`).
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
    const items = Array.from(
      new Set(
        hiddenRaw
          .split(',')
          .map((item) => item.trim())
          .filter((item) => item.length > 0),
      ),
    )
    parsed.hidden = items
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

  return parsed
}

/**
 * Serializes viewer state into a `?query` string while preserving any unrelated
 * parameters already present in `existingSearch`.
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

  const qs = params.toString()
  return qs.length > 0 ? `?${qs}` : ''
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
  const delayMs = options.delayMs ?? 180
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
