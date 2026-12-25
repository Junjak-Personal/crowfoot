import {
  type AutoLayoutResult,
  type ContextMenuEvent,
  computeAutoLayoutWorker,
  type ErdDocument,
  ErdEngine,
  type ExportPngScope,
  type FocusDepth,
  loadErdFromSchema,
} from '@crowfoot/erd-engine'
import type {
  GroupsDocument,
  LayoutDocument,
  MemosDocument,
  Schema,
  SchemaDiffDocument,
} from '@crowfoot/schema'
import {
  Button,
  type DesignBrand,
  DesignTheme,
} from '@junjak-personal/design-system'
import '@junjak-personal/design-system/styles.css'
import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  detectInitialLocale,
  I18nProvider,
  persistLocale,
  useI18n,
  type ViewerLocale,
} from '../i18n/index.ts'
import { MemoEditorOverlay } from '../overlays/MemoEditorOverlay.tsx'
import { RootToastProvider, useToast } from '../primitives/RootToast.tsx'
import { RootTooltipProvider } from '../primitives/RootTooltip.tsx'
import { shallowArrayEqual, useEngineSlice } from '../state/useEngineSlice.ts'
import '../theme/tokens.css'
import {
  applyParsedEditUrlToEngine,
  createDebouncedUrlWriter,
  extractEditUrlDeltas,
  parseViewerUrlState,
  serializeViewerUrlState,
  type ViewerUrlState,
} from '../url-sync/urlSync.ts'
import { CommandPalette } from './CommandPalette.tsx'
import { ContextMenu } from './ContextMenu.tsx'
import styles from './ErdViewer.module.css'
import { LeftPane } from './LeftPane.tsx'
import { SelectionHud } from './SelectionHud.tsx'
import { TableDetailDrawer } from './TableDetailDrawer.tsx'
import { Toolbar, ZoomControls } from './Toolbar.tsx'

export type ErdViewerProps = {
  readonly schema: Schema
  readonly diff?: SchemaDiffDocument
  readonly layout?: LayoutDocument
  readonly groups?: GroupsDocument
  readonly memos?: MemosDocument
  readonly initialLeftPaneOpen?: boolean
  readonly initialLocale?: ViewerLocale
  readonly syncUrl?: boolean
  readonly headerSlot?: ReactNode
  readonly onEngineReady?: (engine: ErdEngine) => void
  readonly onLayoutComplete?: (result: AutoLayoutResult) => void
  readonly onExportComplete?: (info: {
    readonly scope: ExportPngScope
    readonly blob: Blob
    readonly elapsedMs: number
  }) => void
  readonly onShareLinkCopied?: (url: string) => void
  readonly onShellRender?: () => void
}

const EMPTY_IDS: readonly string[] = []

const CROWFOOT_BRAND: DesignBrand = {
  primary: '#2d6a99',
  onPrimary: '#f1f5f9',
  secondary: {
    background: '#1b202d',
    foreground: '#e2e8f0',
  },
  accent: {
    light: '#2d6a99',
    dark: '#5ea9d6',
  },
}

const isTypingElement = (target: EventTarget | null): boolean => {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  return target.isContentEditable
}

const triggerBlobDownload = (blob: Blob, filename: string): void => {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const buildCurrentViewerUrlState = (engine: ErdEngine): ViewerUrlState => {
  const snap = engine.getSnapshot()
  const deltas = extractEditUrlDeltas(
    engine.getBaseDocument(),
    engine.getDocument(),
  )
  return {
    active: snap.activeTableId,
    show: snap.showMode,
    hidden: snap.hiddenTableIds,
    showGroups: snap.showGroups,
    diff: snap.diffMode,
    focus: snap.focusState,
    edit: snap.editMode,
    ...deltas,
  }
}

const ConnectingBanner = ({
  engine,
}: {
  readonly engine: ErdEngine | null
}) => {
  const { t } = useI18n()
  const connectingFrom = useEngineSlice(engine, (s) => s.connectingFrom, null)
  if (!engine || !connectingFrom) return null

  return (
    <div className={styles.connectingBanner} data-testid="cf-connecting-banner">
      <span>
        {t.connecting.promptPrefix}{' '}
        <strong>{connectingFrom.sourceTableId}</strong>
      </span>
      <Button
        variant="outline"
        size="xs"
        className={styles.connectingCancel}
        onClick={() => engine.cancelConnection()}
      >
        {t.connecting.cancel}
      </Button>
    </div>
  )
}

const ActiveDrawerSlot = ({
  engine,
  fallbackDocument,
  schema,
  diff,
  onSelectTable,
  onFocusTable,
}: {
  readonly engine: ErdEngine | null
  readonly fallbackDocument: ErdDocument
  readonly schema: Schema
  readonly diff?: SchemaDiffDocument
  readonly onSelectTable: (tableId: string) => void
  readonly onFocusTable: (tableId: string, depth: FocusDepth) => void
}) => {
  const activeTableId = useEngineSlice(engine, (s) => s.activeTableId, null)
  const docVersion = useEngineSlice(engine, (s) => s.documentVersion, 0)

  const liveDoc = useMemo(() => {
    void docVersion
    return engine ? engine.getDocument() : fallbackDocument
  }, [engine, docVersion, fallbackDocument])

  const activeTable = useMemo(() => {
    if (!activeTableId) return null
    return liveDoc.tables.find((t) => t.id === activeTableId) ?? null
  }, [activeTableId, liveDoc.tables])

  if (!activeTable) return null

  return (
    <TableDetailDrawer
      engine={engine}
      table={activeTable}
      allTables={liveDoc.tables}
      schema={schema}
      diff={diff}
      relations={liveDoc.relations}
      onClose={() => engine?.setActiveTable(null)}
      onSelectTable={onSelectTable}
      onFocusTable={onFocusTable}
    />
  )
}

const LiveLeftPaneSlot = ({
  engine,
  fallbackDocument,
  onClose,
  onSelectTable,
}: {
  readonly engine: ErdEngine | null
  readonly fallbackDocument: ErdDocument
  readonly onClose: () => void
  readonly onSelectTable: (tableId: string) => void
}) => {
  const docVersion = useEngineSlice(engine, (s) => s.documentVersion, 0)
  const liveDoc = useMemo(() => {
    void docVersion
    return engine ? engine.getDocument() : fallbackDocument
  }, [engine, docVersion, fallbackDocument])

  return (
    <LeftPane
      engine={engine}
      tables={liveDoc.tables}
      groups={liveDoc.groups}
      hasDiff={liveDoc.diff.hasDiff}
      onClose={onClose}
      onSelectTable={onSelectTable}
    />
  )
}

/**
 * Isolated URL synchronizer subscribing only to URL-relevant engine slices so
 * pan/zoom never triggers URL writes or parent re-renders.
 */
const UrlSyncEffect = ({
  engine,
  enabled,
}: {
  readonly engine: ErdEngine | null
  readonly enabled: boolean
}) => {
  const active = useEngineSlice(engine, (s) => s.activeTableId, null)
  const show = useEngineSlice(engine, (s) => s.showMode, 'ALL_FIELDS')
  const hidden = useEngineSlice(
    engine,
    (s) => s.hiddenTableIds,
    EMPTY_IDS,
    shallowArrayEqual,
  )
  const showGroups = useEngineSlice(engine, (s) => s.showGroups, true)
  const diff = useEngineSlice(engine, (s) => s.diffMode, 'off')
  const hasDiff = useEngineSlice(engine, (s) => s.hasDiff, false)
  const focus = useEngineSlice(engine, (s) => s.focusState, null)
  const editMode = useEngineSlice(engine, (s) => s.editMode, false)
  const docVersion = useEngineSlice(engine, (s) => s.documentVersion, 0)

  const writerRef = useRef<ReturnType<typeof createDebouncedUrlWriter> | null>(
    null,
  )
  const mountedRef = useRef(false)

  useEffect(() => {
    if (!enabled) return
    const writer = createDebouncedUrlWriter({ delayMs: 300 })
    writerRef.current = writer
    return () => {
      writer.cancel()
      writerRef.current = null
    }
  }, [enabled])

  useEffect(() => {
    if (!enabled || !engine) return
    if (!mountedRef.current) {
      mountedRef.current = true
      return
    }
    void active
    void show
    void hidden
    void showGroups
    void diff
    void focus
    void editMode
    void docVersion
    writerRef.current?.schedule(buildCurrentViewerUrlState(engine), hasDiff)
  }, [
    enabled,
    engine,
    active,
    show,
    hidden,
    showGroups,
    diff,
    hasDiff,
    focus,
    editMode,
    docVersion,
  ])

  return null
}

const ErdViewerInner = ({
  schema,
  diff,
  layout,
  groups,
  memos,
  initialLeftPaneOpen = false,
  syncUrl = true,
  headerSlot,
  onEngineReady,
  onLayoutComplete,
  onExportComplete,
  onShareLinkCopied,
  onShellRender,
}: ErdViewerProps) => {
  onShellRender?.()

  const { t } = useI18n()
  const tRef = useRef(t)
  tRef.current = t
  const pushToast = useToast()
  const canvasHostRef = useRef<HTMLDivElement | null>(null)
  const [engine, setEngine] = useState<ErdEngine | null>(null)
  const [leftPaneOpen, setLeftPaneOpen] = useState(initialLeftPaneOpen)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [contextMenu, setContextMenu] = useState<ContextMenuEvent | null>(null)
  const [isTidying, setIsTidying] = useState(false)
  const [isExporting, setIsExporting] = useState(false)

  const erdDocument = useMemo(
    () => loadErdFromSchema({ schema, diff, layout, groups, memos }),
    [schema, diff, layout, groups, memos],
  )

  const onEngineReadyRef = useRef(onEngineReady)
  onEngineReadyRef.current = onEngineReady
  const onLayoutCompleteRef = useRef(onLayoutComplete)
  onLayoutCompleteRef.current = onLayoutComplete
  const onExportCompleteRef = useRef(onExportComplete)
  onExportCompleteRef.current = onExportComplete
  const onShareLinkCopiedRef = useRef(onShareLinkCopied)
  onShareLinkCopiedRef.current = onShareLinkCopied
  const pushToastRef = useRef(pushToast)
  pushToastRef.current = pushToast

  // Mount canvas engine once
  useEffect(() => {
    const host = canvasHostRef.current
    if (!host) return
    const instance = new ErdEngine(host, {
      onContextMenu: (ev) => {
        setContextMenu(ev)
      },
      onConnectionComplete: (ev) => {
        const doc = instance.getDocument()
        const srcTable = doc.tables.find((t) => t.id === ev.sourceTableId)
        const tgtTable = doc.tables.find((t) => t.id === ev.targetTableId)
        if (!srcTable || !tgtTable) return

        const sourceColumn =
          ev.sourceColumnName ??
          srcTable.columns.find((c) => c.isPrimaryKey)?.name ??
          srcTable.columns[0]?.name ??
          'id'
        const targetColumn =
          ev.targetColumnName ??
          tgtTable.columns.find((c) => c.name === `${ev.sourceTableId}_id`)
            ?.name ??
          tgtTable.columns[0]?.name ??
          'id'

        const created = instance.addRelation({
          sourceTable: ev.sourceTableId,
          sourceColumn,
          targetTable: ev.targetTableId,
          targetColumn,
          cardinality: 'ONE_TO_MANY',
        })
        if (created) {
          pushToastRef.current(
            `${tRef.current.toast.linkedPrefix} ${ev.sourceTableId}.${sourceColumn} → ${ev.targetTableId}.${targetColumn}`,
            'success',
          )
        } else {
          pushToastRef.current(tRef.current.toast.relationExists, 'info')
        }
      },
    })
    setEngine(instance)
    onEngineReadyRef.current?.(instance)
    return () => {
      instance.destroy()
      setEngine(null)
    }
  }, [])

  // Load document + initial URL state + pin-skipping ELK auto-layout check
  useEffect(() => {
    if (!engine) return
    let cancelled = false

    engine.setDocument(erdDocument)

    if (syncUrl && typeof window !== 'undefined') {
      const parsed = parseViewerUrlState(window.location.search)
      if (parsed.show) engine.setShowMode(parsed.show)
      if (parsed.showGroups !== undefined)
        engine.setShowGroups(parsed.showGroups)
      if (parsed.diff && erdDocument.diff.hasDiff)
        engine.setDiffMode(parsed.diff)
      if (parsed.hidden && parsed.hidden.length > 0)
        engine.setHiddenTableIds(parsed.hidden)
      applyParsedEditUrlToEngine(engine, parsed)
      if (parsed.focus)
        engine.focusTable(parsed.focus.tableId, parsed.focus.depth)
      if (parsed.active)
        engine.selectTable(parsed.active, { reveal: !parsed.focus })
    }

    const runInitialLayout = async () => {
      const result = await computeAutoLayoutWorker({
        tables: erdDocument.tables,
        relations: erdDocument.relations,
        groups: erdDocument.groups,
        pinnedPositions: layout,
        force: false,
      })
      if (cancelled) return
      onLayoutCompleteRef.current?.(result)
      if (!result.skippedElk) {
        engine.applyTablePositions(result.positions, {
          fit: true,
          durationMs: 0,
        })
      }
    }

    void runInitialLayout()

    return () => {
      cancelled = true
    }
  }, [engine, erdDocument, layout, syncUrl])

  // Global keyboard shortcuts (Cmd/Ctrl+K, Cmd/Ctrl+Z, Cmd/Ctrl+Shift+Z, Escape)
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const mod = event.metaKey || event.ctrlKey
      const lower = event.key.toLowerCase()

      if (mod && lower === 'k') {
        event.preventDefault()
        setPaletteOpen((prev) => !prev)
        return
      }

      if (isTypingElement(event.target)) return

      if (mod && lower === 'z' && !event.shiftKey) {
        if (engine?.undo()) {
          event.preventDefault()
        }
        return
      }

      if ((mod && lower === 'z' && event.shiftKey) || (mod && lower === 'y')) {
        if (engine?.redo()) {
          event.preventDefault()
        }
        return
      }

      if (event.key === 'Escape') {
        if (contextMenu) {
          setContextMenu(null)
          return
        }
        if (engine?.getSnapshot().connectingFrom) {
          engine.cancelConnection()
          return
        }
        if (engine?.getSelection().kind !== 'none') {
          engine?.clearSelection()
        }
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [engine, contextMenu])

  const handleSelectTable = useCallback(
    (tableId: string) => {
      if (!engine) return
      const snap = engine.getSnapshot()
      if (snap.hiddenTableIds.includes(tableId)) {
        engine.toggleTableVisibility(tableId)
      }
      engine.selectTable(tableId, { reveal: true, durationMs: 260 })
    },
    [engine],
  )

  const handleFocusTable = useCallback(
    (tableId: string, depth: FocusDepth) => {
      engine?.focusTable(tableId, depth)
    },
    [engine],
  )

  const handleTidyUp = useCallback(async () => {
    if (!engine || isTidying) return
    setIsTidying(true)
    try {
      const currentDoc = engine.getDocument()
      const result = await computeAutoLayoutWorker({
        tables: currentDoc.tables,
        relations: currentDoc.relations,
        groups: currentDoc.groups,
        force: true,
      })
      engine.applyTablePositions(result.positions, {
        fit: true,
        durationMs: 280,
        recordHistory: true,
      })
      onLayoutCompleteRef.current?.(result)
      pushToast(
        `${t.toast.tidyCompletePrefix} (${currentDoc.tables.length} ${t.toast.tidyTablesUnit} · ${Math.round(result.elapsedMs)}ms${result.workerUsed ? ' · Web Worker' : ''})`,
        'success',
      )
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      pushToast(`${t.toast.tidyFailedPrefix}: ${message}`, 'error')
    } finally {
      setIsTidying(false)
    }
  }, [engine, isTidying, pushToast, t])

  const handleExportPng = useCallback(
    async (scope: ExportPngScope) => {
      if (!engine || isExporting) return
      setIsExporting(true)
      try {
        const start = performance.now()
        const blob = await engine.exportPng({ scope })
        const elapsedMs = performance.now() - start
        onExportCompleteRef.current?.({ scope, blob, elapsedMs })
        triggerBlobDownload(blob, `crowfoot-erd-${scope}.png`)
        pushToast(
          `${t.toast.exportedPrefix} ${scope === 'whole' ? t.toast.exportWholeLabel : t.toast.exportViewportLabel} (${Math.round(blob.size / 1024)} KB · ${Math.round(elapsedMs)}ms)`,
          'success',
        )
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        pushToast(`${t.toast.exportFailedPrefix}: ${message}`, 'error')
      } finally {
        setIsExporting(false)
      }
    },
    [engine, isExporting, pushToast, t],
  )

  const handleCopyShareLink = useCallback(async () => {
    if (!engine || typeof window === 'undefined') return
    const state = buildCurrentViewerUrlState(engine)
    const search = serializeViewerUrlState(state, {
      existingSearch: window.location.search,
      hasDiff: engine.getSnapshot().hasDiff,
    })
    const fullUrl = `${window.location.origin}${window.location.pathname}${search}${window.location.hash}`
    window.history.replaceState(
      window.history.state,
      '',
      `${window.location.pathname}${search}${window.location.hash}`,
    )

    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(fullUrl)
      }
    } catch {
      // Clipboard API may be unavailable in non-HTTPS / headless contexts; URL is still updated
    }

    onShareLinkCopiedRef.current?.(fullUrl)
    pushToast(t.toast.shareLinkCopied, 'success')
  }, [engine, pushToast, t])

  const liveTables = engine ? engine.getDocument().tables : erdDocument.tables
  const liveGroups = engine ? engine.getDocument().groups : erdDocument.groups

  return (
    <>
      <UrlSyncEffect engine={engine} enabled={syncUrl} />

      <Toolbar
        engine={engine}
        leftPaneOpen={leftPaneOpen}
        isTidying={isTidying}
        isExporting={isExporting}
        headerSlot={headerSlot}
        onToggleLeftPane={() => setLeftPaneOpen((prev) => !prev)}
        onOpenPalette={() => setPaletteOpen(true)}
        onTidyUp={() => void handleTidyUp()}
        onExportPng={(scope) => void handleExportPng(scope)}
        onCopyShareLink={() => void handleCopyShareLink()}
      />

      <div className={styles.workspace}>
        {leftPaneOpen ? (
          <LiveLeftPaneSlot
            engine={engine}
            fallbackDocument={erdDocument}
            onClose={() => setLeftPaneOpen(false)}
            onSelectTable={handleSelectTable}
          />
        ) : null}

        <main className={styles.stage}>
          <div
            ref={canvasHostRef}
            className={styles.canvasHost}
            data-testid="cf-canvas-host"
          />
          <ConnectingBanner engine={engine} />
          <MemoEditorOverlay engine={engine} />
          <SelectionHud engine={engine} />
          <ZoomControls engine={engine} />
          <ActiveDrawerSlot
            engine={engine}
            fallbackDocument={erdDocument}
            schema={schema}
            diff={diff}
            onSelectTable={handleSelectTable}
            onFocusTable={handleFocusTable}
          />
        </main>
      </div>

      {contextMenu && engine ? (
        <ContextMenu
          engine={engine}
          event={contextMenu}
          onClose={() => setContextMenu(null)}
          onTidyUp={() => void handleTidyUp()}
          onSelectTable={handleSelectTable}
        />
      ) : null}

      {paletteOpen ? (
        <CommandPalette
          tables={liveTables}
          groups={liveGroups}
          onSelectTable={handleSelectTable}
          onClose={() => setPaletteOpen(false)}
        />
      ) : null}
    </>
  )
}

export const ErdViewer = (props: ErdViewerProps) => {
  const [locale, setLocaleState] = useState<ViewerLocale>(
    () => props.initialLocale ?? detectInitialLocale(),
  )

  const handleSetLocale = useCallback(
    (nextLocale: ViewerLocale) => {
      setLocaleState(nextLocale)
      persistLocale(nextLocale, props.syncUrl !== false)
    },
    [props.syncUrl],
  )

  return (
    <DesignTheme
      appearance="dark"
      radius={6}
      locale={locale}
      brand={CROWFOOT_BRAND}
      className="cf-root"
      data-testid="cf-erd-viewer"
    >
      <I18nProvider locale={locale} setLocale={handleSetLocale}>
        <RootTooltipProvider>
          <RootToastProvider>
            <ErdViewerInner {...props} />
          </RootToastProvider>
        </RootTooltipProvider>
      </I18nProvider>
    </DesignTheme>
  )
}
