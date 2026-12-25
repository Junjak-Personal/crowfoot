import type {
  DiffDisplayMode,
  ErdEngine,
  ExportPngScope,
  FocusDepth,
  ShowMode,
} from '@crowfoot/erd-engine'
import { Button, Separator, Spinner } from '@junjak-personal/design-system'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import {
  ChevronDownIcon,
  CloseIcon,
  DownloadIcon,
  EditIcon,
  FitViewIcon,
  FocusIcon,
  LayersIcon,
  MemoIcon,
  RedoIcon,
  SearchIcon,
  ShareIcon,
  SidebarIcon,
  SparklesIcon,
  UndoIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from '../primitives/Icons.tsx'
import { useTooltipTrigger } from '../primitives/RootTooltip.tsx'
import { useEngineSlice } from '../state/useEngineSlice.ts'
import styles from './Toolbar.module.css'

const EMPTY_DIFF_SUMMARY = {
  tablesAdded: 0,
  tablesRemoved: 0,
  tablesModified: 0,
  columnsChanged: 0,
  relationsAdded: 0,
  relationsRemoved: 0,
} as const

const ShowModeControls = ({
  engine,
}: {
  readonly engine: ErdEngine | null
}) => {
  const showMode = useEngineSlice(engine, (s) => s.showMode, 'ALL_FIELDS')
  const showGroups = useEngineSlice(engine, (s) => s.showGroups, true)
  const groupTooltip = useTooltipTrigger('Toggle table group overlays')

  const handleShowMode = (mode: ShowMode) => {
    engine?.setShowMode(mode)
  }

  const handleToggleGroups = () => {
    engine?.setShowGroups(!showGroups)
  }

  return (
    <div className={styles.group}>
      <fieldset className={styles.segmented} aria-label="Show mode">
        <Button
          variant="outline"
          size="xs"
          className={`${styles.segBtn} ${showMode === 'ALL_FIELDS' ? styles.segBtnActive : ''}`}
          aria-pressed={showMode === 'ALL_FIELDS'}
          onClick={() => handleShowMode('ALL_FIELDS')}
          data-testid="cf-show-all"
        >
          All
        </Button>
        <Button
          variant="outline"
          size="xs"
          className={`${styles.segBtn} ${showMode === 'KEY_ONLY' ? styles.segBtnActive : ''}`}
          aria-pressed={showMode === 'KEY_ONLY'}
          onClick={() => handleShowMode('KEY_ONLY')}
          data-testid="cf-show-key"
        >
          Key
        </Button>
        <Button
          variant="outline"
          size="xs"
          className={`${styles.segBtn} ${showMode === 'TABLE_NAME' ? styles.segBtnActive : ''}`}
          aria-pressed={showMode === 'TABLE_NAME'}
          onClick={() => handleShowMode('TABLE_NAME')}
          data-testid="cf-show-table"
        >
          Table
        </Button>
      </fieldset>

      <Button
        variant="outline"
        size="xs"
        className={`${styles.toolBtn} ${showGroups ? styles.toolBtnActive : ''}`}
        aria-pressed={showGroups}
        onClick={handleToggleGroups}
        data-testid="cf-toggle-groups"
        {...groupTooltip}
      >
        <LayersIcon size={13} />
        Groups
      </Button>
    </div>
  )
}

const DiffModeControls = ({
  engine,
}: {
  readonly engine: ErdEngine | null
}) => {
  const hasDiff = useEngineSlice(engine, (s) => s.hasDiff, false)
  const diffMode = useEngineSlice(engine, (s) => s.diffMode, 'off')
  const summary = useEngineSlice(
    engine,
    (s) => s.diffSummary,
    EMPTY_DIFF_SUMMARY,
  )

  if (!hasDiff) return null

  const handleMode = (mode: DiffDisplayMode) => {
    engine?.setDiffMode(mode)
  }

  return (
    <div className={styles.group} data-testid="cf-diff-controls">
      <fieldset
        className={styles.segmented}
        aria-label="Schema diff display mode"
      >
        <Button
          variant="outline"
          size="xs"
          className={`${styles.segBtn} ${diffMode === 'off' ? styles.segBtnActive : ''}`}
          aria-pressed={diffMode === 'off'}
          onClick={() => handleMode('off')}
          data-testid="cf-diff-off"
        >
          Off
        </Button>
        <Button
          variant="outline"
          size="xs"
          className={`${styles.segBtn} ${diffMode === 'overlay' ? styles.segBtnActive : ''}`}
          aria-pressed={diffMode === 'overlay'}
          onClick={() => handleMode('overlay')}
          data-testid="cf-diff-overlay"
        >
          Overlay
        </Button>
        <Button
          variant="outline"
          size="xs"
          className={`${styles.segBtn} ${diffMode === 'only' ? styles.segBtnActive : ''}`}
          aria-pressed={diffMode === 'only'}
          onClick={() => handleMode('only')}
          data-testid="cf-diff-only"
        >
          Changed Only
        </Button>
      </fieldset>

      <div className={styles.diffSummary} data-testid="cf-diff-summary-badge">
        <span className={styles.diffAdded}>+{summary.tablesAdded}</span>
        <span className={styles.diffModified}>~{summary.tablesModified}</span>
        <span className={styles.diffRemoved}>-{summary.tablesRemoved}</span>
      </div>
    </div>
  )
}

const FocusModeChip = ({ engine }: { readonly engine: ErdEngine | null }) => {
  const focusState = useEngineSlice(engine, (s) => s.focusState, null)

  if (!focusState) return null

  const handleDepth = (depth: FocusDepth) => {
    engine?.focusTable(focusState.tableId, depth)
  }

  const handleClear = () => {
    engine?.focusTable(null)
  }

  return (
    <div className={styles.focusChip} data-testid="cf-focus-chip">
      <FocusIcon size={12} />
      <span className={styles.focusLabel}>Focus: {focusState.tableId}</span>
      <Button
        variant="outline"
        size="xs"
        className={`${styles.hopBtn} ${focusState.depth === 1 ? styles.hopBtnActive : ''}`}
        aria-pressed={focusState.depth === 1}
        onClick={() => handleDepth(1)}
        data-testid="cf-focus-depth-1"
      >
        1-hop
      </Button>
      <Button
        variant="outline"
        size="xs"
        className={`${styles.hopBtn} ${focusState.depth === 2 ? styles.hopBtnActive : ''}`}
        aria-pressed={focusState.depth === 2}
        onClick={() => handleDepth(2)}
        data-testid="cf-focus-depth-2"
      >
        2-hop
      </Button>
      <Button
        variant="ghost"
        size="icon-xs"
        className={styles.focusClearBtn}
        onClick={handleClear}
        aria-label="Clear focus mode"
        data-testid="cf-focus-clear"
      >
        <CloseIcon size={11} />
      </Button>
    </div>
  )
}

const EditModeControls = ({
  engine,
}: {
  readonly engine: ErdEngine | null
}) => {
  const editMode = useEngineSlice(engine, (s) => s.editMode, false)
  const canUndo = useEngineSlice(engine, (s) => s.canUndo, false)
  const canRedo = useEngineSlice(engine, (s) => s.canRedo, false)

  const editTip = useTooltipTrigger(
    editMode ? 'Exit edit mode' : 'Enter edit mode',
  )
  const undoTip = useTooltipTrigger('Undo (Cmd+Z)')
  const redoTip = useTooltipTrigger('Redo (Cmd+Shift+Z)')
  const memoTip = useTooltipTrigger('Add sticky memo')

  return (
    <div className={styles.group}>
      <Button
        variant={editMode ? 'solid' : 'outline'}
        tone={editMode ? 'primary' : 'secondary'}
        size="xs"
        className={editMode ? styles.toolBtnSolid : styles.toolBtn}
        aria-pressed={editMode}
        onClick={() => engine?.setEditMode(!editMode)}
        data-testid="cf-toggle-edit-mode"
        {...editTip}
      >
        <EditIcon size={13} />
        {editMode ? 'Editing' : 'Edit'}
      </Button>

      {editMode ? (
        <>
          <Button
            variant="outline"
            size="xs"
            className={styles.toolBtn}
            onClick={() => {
              if (!engine) return
              const memo = engine.addMemo()
              engine.setEditingMemo(memo.id)
            }}
            data-testid="cf-add-memo-btn"
            {...memoTip}
          >
            <MemoIcon size={13} />
            Memo
          </Button>

          <Button
            variant="outline"
            size="icon-xs"
            className={styles.toolIconBtn}
            onClick={() => engine?.undo()}
            disabled={!canUndo}
            data-testid="cf-undo"
            {...undoTip}
          >
            <UndoIcon size={13} />
          </Button>

          <Button
            variant="outline"
            size="icon-xs"
            className={styles.toolIconBtn}
            onClick={() => engine?.redo()}
            disabled={!canRedo}
            data-testid="cf-redo"
            {...redoTip}
          >
            <RedoIcon size={13} />
          </Button>
        </>
      ) : null}
    </div>
  )
}

export type ToolbarProps = {
  readonly engine: ErdEngine | null
  readonly leftPaneOpen: boolean
  readonly isTidying: boolean
  readonly isExporting: boolean
  readonly headerSlot?: ReactNode
  readonly onToggleLeftPane: () => void
  readonly onOpenPalette: () => void
  readonly onTidyUp: () => void
  readonly onExportPng: (scope: ExportPngScope) => void
  readonly onCopyShareLink: () => void
}

export const Toolbar = ({
  engine,
  leftPaneOpen,
  isTidying,
  isExporting,
  headerSlot,
  onToggleLeftPane,
  onOpenPalette,
  onTidyUp,
  onExportPng,
  onCopyShareLink,
}: ToolbarProps) => {
  const [exportOpen, setExportOpen] = useState(false)
  const exportWrapRef = useRef<HTMLDivElement | null>(null)

  const sidebarTip = useTooltipTrigger(
    leftPaneOpen ? 'Collapse table list' : 'Open table list',
  )
  const tidyTip = useTooltipTrigger('Re-layout tables in ELK Web Worker')

  useEffect(() => {
    if (!exportOpen) return
    const handleOutside = (event: MouseEvent) => {
      if (
        exportWrapRef.current &&
        !exportWrapRef.current.contains(event.target as Node)
      ) {
        setExportOpen(false)
      }
    }
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setExportOpen(false)
    }
    window.addEventListener('mousedown', handleOutside)
    window.addEventListener('keydown', handleKey)
    return () => {
      window.removeEventListener('mousedown', handleOutside)
      window.removeEventListener('keydown', handleKey)
    }
  }, [exportOpen])

  const handleChooseExport = (scope: ExportPngScope) => {
    setExportOpen(false)
    onExportPng(scope)
  }

  return (
    <header className={styles.topBar} data-testid="cf-toolbar">
      <div className={styles.group}>
        <Button
          variant="outline"
          size="xs"
          className={`${styles.toolBtn} ${leftPaneOpen ? styles.toolBtnActive : ''}`}
          aria-pressed={leftPaneOpen}
          onClick={onToggleLeftPane}
          data-testid="cf-toggle-left-pane"
          {...sidebarTip}
        >
          <SidebarIcon size={13} />
          Tables
        </Button>

        <Button
          variant="outline"
          size="xs"
          className={styles.toolBtn}
          onClick={onOpenPalette}
          data-testid="cf-open-palette"
        >
          <SearchIcon size={13} />
          Search
          <span className={styles.kbd}>⌘K</span>
        </Button>

        {headerSlot ? (
          <>
            <Separator
              orientation="vertical"
              decorative
              className={styles.divider}
            />
            {headerSlot}
          </>
        ) : null}

        <FocusModeChip engine={engine} />
      </div>

      <div className={styles.group}>
        <DiffModeControls engine={engine} />

        <Separator
          orientation="vertical"
          decorative
          className={styles.divider}
        />

        <ShowModeControls engine={engine} />

        <Separator
          orientation="vertical"
          decorative
          className={styles.divider}
        />

        <EditModeControls engine={engine} />

        <Separator
          orientation="vertical"
          decorative
          className={styles.divider}
        />

        <Button
          variant="outline"
          size="xs"
          className={styles.toolBtn}
          onClick={onTidyUp}
          disabled={isTidying}
          data-testid="cf-tidy-up"
          {...tidyTip}
        >
          {isTidying ? (
            <Spinner className={styles.spinner} />
          ) : (
            <SparklesIcon size={13} />
          )}
          {isTidying ? 'Laying out…' : 'Tidy Up'}
        </Button>

        <Button
          variant="outline"
          size="xs"
          className={styles.toolBtn}
          onClick={onCopyShareLink}
          data-testid="cf-copy-share-link"
        >
          <ShareIcon size={13} />
          Share
        </Button>

        <div ref={exportWrapRef} className={styles.dropdownWrap}>
          <Button
            variant="outline"
            size="xs"
            className={`${styles.toolBtn} ${exportOpen ? styles.toolBtnActive : ''}`}
            onClick={() => setExportOpen((prev) => !prev)}
            disabled={isExporting}
            aria-expanded={exportOpen}
            aria-haspopup="menu"
            data-testid="cf-export-menu-btn"
          >
            {isExporting ? (
              <Spinner className={styles.spinner} />
            ) : (
              <DownloadIcon size={13} />
            )}
            Export PNG
            <ChevronDownIcon size={11} />
          </Button>

          {exportOpen ? (
            <div
              className={styles.dropdownMenu}
              role="menu"
              data-testid="cf-export-menu"
            >
              <Button
                variant="outline"
                size="xs"
                role="menuitem"
                className={styles.dropdownItem}
                onClick={() => handleChooseExport('whole')}
                data-testid="cf-export-whole"
              >
                Whole Diagram (PNG)
              </Button>
              <Button
                variant="outline"
                size="xs"
                role="menuitem"
                className={styles.dropdownItem}
                onClick={() => handleChooseExport('viewport')}
                data-testid="cf-export-viewport"
              >
                Current Viewport (PNG)
              </Button>
            </div>
          ) : null}
        </div>
      </div>
    </header>
  )
}

/**
 * Isolated zoom controls subscribing only to rounded zoom percentage so canvas
 * zoom never triggers re-renders on LeftPane, Drawer, or top Toolbar controls.
 */
export const ZoomControls = ({
  engine,
}: {
  readonly engine: ErdEngine | null
}) => {
  const zoomPct = useEngineSlice(engine, (s) => Math.round(s.zoom * 100), 100)
  const zoomOutTip = useTooltipTrigger('Zoom out')
  const zoomInTip = useTooltipTrigger('Zoom in')
  const fitTip = useTooltipTrigger('Fit to view')

  return (
    <div className={styles.zoomPill} data-testid="cf-zoom-controls">
      <Button
        variant="ghost"
        size="icon-xs"
        className={styles.zoomBtn}
        onClick={() => engine?.zoomOut()}
        data-testid="cf-zoom-out"
        {...zoomOutTip}
      >
        <ZoomOutIcon size={14} />
      </Button>
      <span className={styles.zoomPct} data-testid="cf-zoom-pct">
        {zoomPct}%
      </span>
      <Button
        variant="ghost"
        size="icon-xs"
        className={styles.zoomBtn}
        onClick={() => engine?.zoomIn()}
        data-testid="cf-zoom-in"
        {...zoomInTip}
      >
        <ZoomInIcon size={14} />
      </Button>
      <Button
        variant="ghost"
        size="icon-xs"
        className={styles.zoomBtn}
        onClick={() => engine?.fitView(260)}
        data-testid="cf-fit-view"
        {...fitTip}
      >
        <FitViewIcon size={14} />
      </Button>
    </div>
  )
}
