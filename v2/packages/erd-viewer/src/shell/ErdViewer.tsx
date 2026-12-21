import {
  type AutoLayoutResult,
  computeAutoLayoutWorker,
  type ErdDocument,
  ErdEngine,
  type ExportPngScope,
  type FocusDepth,
  loadErdFromSchema,
} from '@crowfoot-v2/erd-engine'
import type {
  GroupsDocument,
  LayoutDocument,
  MemosDocument,
  Schema,
  SchemaDiffDocument,
} from '@crowfoot-v2/schema'
import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { RootToastProvider, useToast } from '../primitives/RootToast.tsx'
import { RootTooltipProvider } from '../primitives/RootTooltip.tsx'
import { shallowArrayEqual, useEngineSlice } from '../state/useEngineSlice.ts'
import '../theme/tokens.css'
import {
  createDebouncedUrlWriter,
  parseViewerUrlState,
  type ViewerUrlState,
} from '../url-sync/urlSync.ts'
import { CommandPalette } from './CommandPalette.tsx'
import styles from './ErdViewer.module.css'
import { LeftPane } from './LeftPane.tsx'
import { TableDetailDrawer } from './TableDetailDrawer.tsx'
import { Toolbar, ZoomControls } from './Toolbar.tsx'

export type ErdViewerProps = {
  readonly schema: Schema
  readonly diff?: SchemaDiffDocument
  readonly layout?: LayoutDocument
  readonly groups?: GroupsDocument
  readonly memos?: MemosDocument
  readonly initialLeftPaneOpen?: boolean
  readonly syncUrl?: boolean
  readonly headerSlot?: ReactNode
  readonly onEngineReady?: (engine: ErdEngine) => void
  readonly onLayoutComplete?: (result: AutoLayoutResult) => void
  readonly onExportComplete?: (info: {
    readonly scope: ExportPngScope
    readonly blob: Blob
    readonly elapsedMs: number
  }) => void
  readonly onShellRender?: () => void
}

const EMPTY_IDS: readonly string[] = []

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

const ActiveDrawerSlot = ({
  engine,
  document,
  schema,
  diff,
  onSelectTable,
  onFocusTable,
}: {
  readonly engine: ErdEngine | null
  readonly document: ErdDocument
  readonly schema: Schema
  readonly diff?: SchemaDiffDocument
  readonly onSelectTable: (tableId: string) => void
  readonly onFocusTable: (tableId: string, depth: FocusDepth) => void
}) => {
  const activeTableId = useEngineSlice(engine, (s) => s.activeTableId, null)

  const activeTable = useMemo(() => {
    if (!activeTableId) return null
    return document.tables.find((t) => t.id === activeTableId) ?? null
  }, [activeTableId, document.tables])

  if (!activeTable) return null

  return (
    <TableDetailDrawer
      engine={engine}
      table={activeTable}
      schema={schema}
      diff={diff}
      relations={document.relations}
      onClose={() => engine?.setActiveTable(null)}
      onSelectTable={onSelectTable}
      onFocusTable={onFocusTable}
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

  const writerRef = useRef<ReturnType<typeof createDebouncedUrlWriter> | null>(
    null,
  )
  const mountedRef = useRef(false)

  useEffect(() => {
    if (!enabled) return
    const writer = createDebouncedUrlWriter({ delayMs: 180 })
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
    const state: ViewerUrlState = {
      active,
      show,
      hidden,
      showGroups,
      diff,
      focus,
    }
    writerRef.current?.schedule(state, hasDiff)
  }, [enabled, engine, active, show, hidden, showGroups, diff, hasDiff, focus])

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
  onShellRender,
}: ErdViewerProps) => {
  onShellRender?.()

  const pushToast = useToast()
  const canvasHostRef = useRef<HTMLDivElement | null>(null)
  const [engine, setEngine] = useState<ErdEngine | null>(null)
  const [leftPaneOpen, setLeftPaneOpen] = useState(initialLeftPaneOpen)
  const [paletteOpen, setPaletteOpen] = useState(false)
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

  // Mount canvas engine once
  useEffect(() => {
    const host = canvasHostRef.current
    if (!host) return
    const instance = new ErdEngine(host)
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

  // Global keyboard shortcuts (Cmd/Ctrl+K for CommandPalette)
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setPaletteOpen((prev) => !prev)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [])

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
      })
      onLayoutCompleteRef.current?.(result)
      pushToast(
        `Tidy Up complete (${currentDoc.tables.length} tables in ${Math.round(result.elapsedMs)}ms${result.workerUsed ? ' · Web Worker' : ''})`,
        'success',
      )
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      pushToast(`Tidy Up failed: ${message}`, 'error')
    } finally {
      setIsTidying(false)
    }
  }, [engine, isTidying, pushToast])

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
          `Exported ${scope === 'whole' ? 'Whole Diagram' : 'Current Viewport'} PNG (${Math.round(blob.size / 1024)} KB · ${Math.round(elapsedMs)}ms)`,
          'success',
        )
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        pushToast(`PNG Export failed: ${message}`, 'error')
      } finally {
        setIsExporting(false)
      }
    },
    [engine, isExporting, pushToast],
  )

  return (
    <div className="cf-root" data-testid="cf-erd-viewer">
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
      />

      <div className={styles.workspace}>
        {leftPaneOpen ? (
          <LeftPane
            engine={engine}
            tables={erdDocument.tables}
            groups={erdDocument.groups}
            hasDiff={erdDocument.diff.hasDiff}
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
          <ZoomControls engine={engine} />
          <ActiveDrawerSlot
            engine={engine}
            document={erdDocument}
            schema={schema}
            diff={diff}
            onSelectTable={handleSelectTable}
            onFocusTable={handleFocusTable}
          />
        </main>
      </div>

      {paletteOpen ? (
        <CommandPalette
          tables={erdDocument.tables}
          groups={erdDocument.groups}
          onSelectTable={handleSelectTable}
          onClose={() => setPaletteOpen(false)}
        />
      ) : null}
    </div>
  )
}

export const ErdViewer = (props: ErdViewerProps) => (
  <RootTooltipProvider>
    <RootToastProvider>
      <ErdViewerInner {...props} />
    </RootToastProvider>
  </RootTooltipProvider>
)
