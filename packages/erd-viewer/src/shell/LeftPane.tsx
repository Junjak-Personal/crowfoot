import type {
  DiffKind,
  ErdEngine,
  ErdGroup,
  ErdTable,
} from '@crowfoot/erd-engine'
import {
  Badge,
  type BadgeTone,
  Button,
  Input,
} from '@junjak-personal/design-system'
import { useVirtualizer } from '@tanstack/react-virtual'
import { useMemo, useRef, useState } from 'react'
import {
  ChevronDownIcon,
  ChevronRightIcon,
  CloseIcon,
  EyeIcon,
  EyeOffIcon,
  SearchIcon,
} from '../primitives/Icons.tsx'
import { shallowArrayEqual, useEngineSlice } from '../state/useEngineSlice.ts'
import styles from './LeftPane.module.css'
import { buildLeftPaneRows } from './leftPaneModel.ts'

export type LeftPaneProps = {
  readonly engine: ErdEngine | null
  readonly tables: readonly ErdTable[]
  readonly groups: readonly ErdGroup[]
  readonly hasDiff: boolean
  readonly onClose: () => void
  readonly onSelectTable: (tableId: string) => void
}

const EMPTY_IDS: readonly string[] = []

const DIFF_SYMBOL: Readonly<Record<DiffKind, string>> = {
  added: '+',
  removed: '-',
  modified: '~',
}

const DIFF_TONE: Readonly<Record<DiffKind, BadgeTone>> = {
  added: 'success',
  removed: 'danger',
  modified: 'warning',
}

const GROUP_ROW_HEIGHT = 32
const TABLE_ROW_HEIGHT = 34

export const LeftPane = ({
  engine,
  tables,
  groups,
  hasDiff,
  onClose,
  onSelectTable,
}: LeftPaneProps) => {
  const activeTableId = useEngineSlice(engine, (s) => s.activeTableId, null)
  const hiddenTableIds = useEngineSlice(
    engine,
    (s) => s.hiddenTableIds,
    EMPTY_IDS,
    shallowArrayEqual,
  )

  const [query, setQuery] = useState('')
  const [changedOnly, setChangedOnly] = useState(false)
  const [collapsedGroupIds, setCollapsedGroupIds] = useState<
    ReadonlySet<string>
  >(() => new Set())

  const scrollContainerRef = useRef<HTMLDivElement | null>(null)
  const hiddenSet = useMemo(() => new Set(hiddenTableIds), [hiddenTableIds])

  const model = useMemo(
    () =>
      buildLeftPaneRows({
        tables,
        groups,
        query,
        changedOnly: hasDiff && changedOnly,
        collapsedGroupIds,
      }),
    [tables, groups, query, hasDiff, changedOnly, collapsedGroupIds],
  )

  const virtualizer = useVirtualizer({
    count: model.rows.length,
    getScrollElement: () => scrollContainerRef.current,
    estimateSize: (index) =>
      model.rows[index]?.kind === 'group' ? GROUP_ROW_HEIGHT : TABLE_ROW_HEIGHT,
    overscan: 8,
  })

  const handleToggleGroup = (groupId: string) => {
    setCollapsedGroupIds((prev) => {
      const next = new Set(prev)
      if (next.has(groupId)) next.delete(groupId)
      else next.add(groupId)
      return next
    })
  }

  const handleShowAll = () => {
    engine?.showAllTables()
  }

  const handleHideAll = () => {
    engine?.hideAllTables()
  }

  const handleToggleVisibility = (tableId: string) => {
    engine?.toggleTableVisibility(tableId)
  }

  const virtualItems = virtualizer.getVirtualItems()

  return (
    <aside
      className={styles.pane}
      data-testid="cf-left-pane"
      aria-label="Tables sidebar"
    >
      <div className={styles.header}>
        <div className={styles.headerTop}>
          <div className={styles.titleRow}>
            <span className={styles.title}>Tables</span>
            <span className={styles.count} data-testid="cf-left-pane-count">
              {model.matchedTableCount} / {model.totalTableCount}
            </span>
          </div>
          <Button
            variant="ghost"
            size="icon-xs"
            className={styles.closeBtn}
            onClick={onClose}
            aria-label="Collapse sidebar"
            data-testid="cf-left-pane-close"
          >
            <CloseIcon size={13} />
          </Button>
        </div>

        <div className={styles.searchWrap}>
          <SearchIcon size={13} className={styles.searchIcon} />
          <Input
            type="text"
            className={styles.searchInput}
            placeholder="Filter tables..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Filter tables"
            data-testid="cf-left-pane-search"
          />
          {query ? (
            <Button
              variant="ghost"
              size="icon-xs"
              className={styles.clearBtn}
              onClick={() => setQuery('')}
              aria-label="Clear filter"
            >
              <CloseIcon size={11} />
            </Button>
          ) : null}
        </div>

        <div className={styles.controlsRow}>
          {hasDiff ? (
            <Button
              variant="outline"
              size="xs"
              className={`${styles.pillBtn} ${changedOnly ? styles.pillBtnActive : ''}`}
              aria-pressed={changedOnly}
              onClick={() => setChangedOnly((prev) => !prev)}
              data-testid="cf-left-pane-changed-filter"
            >
              Changed only
            </Button>
          ) : (
            <span />
          )}
          <div className={styles.bulkActions}>
            <Button
              variant="outline"
              size="xs"
              className={styles.pillBtn}
              onClick={handleShowAll}
              data-testid="cf-left-pane-show-all"
            >
              Show all
            </Button>
            <Button
              variant="outline"
              size="xs"
              className={styles.pillBtn}
              onClick={handleHideAll}
              data-testid="cf-left-pane-hide-all"
            >
              Hide all
            </Button>
          </div>
        </div>
      </div>

      <div
        ref={scrollContainerRef}
        className={styles.scrollArea}
        data-testid="cf-left-pane-list"
      >
        {model.rows.length === 0 ? (
          <div className={styles.emptyState}>No matching tables</div>
        ) : (
          <div
            className={styles.virtualInner}
            style={{ height: virtualizer.getTotalSize() }}
          >
            {virtualItems.map((virtualRow) => {
              const row = model.rows[virtualRow.index]
              if (!row) return null

              if (row.kind === 'group') {
                return (
                  <div
                    key={row.key}
                    className={styles.rowSlot}
                    style={{
                      height: virtualRow.size,
                      transform: `translateY(${virtualRow.start}px)`,
                    }}
                  >
                    <button
                      type="button"
                      className={styles.groupRow}
                      onClick={() => handleToggleGroup(row.groupId)}
                      aria-expanded={!row.collapsed}
                      data-testid={`cf-group-row-${row.groupId}`}
                    >
                      {row.collapsed ? (
                        <ChevronRightIcon size={12} />
                      ) : (
                        <ChevronDownIcon size={12} />
                      )}
                      {row.color ? (
                        <span
                          className={styles.groupDot}
                          style={{ background: `var(--cf-tint-${row.color})` }}
                        />
                      ) : null}
                      <span className={styles.groupName}>{row.name}</span>
                      {row.changedCount > 0 ? (
                        <Badge tone="warning" className={styles.groupDelta}>
                          Δ {row.changedCount}
                        </Badge>
                      ) : null}
                      <span className={styles.groupCount}>
                        {row.totalCount}
                      </span>
                    </button>
                  </div>
                )
              }

              const isHidden = hiddenSet.has(row.table.id)
              const isActive = activeTableId === row.table.id
              const diffKind = row.table.diff?.kind

              return (
                <div
                  key={row.key}
                  className={styles.rowSlot}
                  style={{
                    height: virtualRow.size,
                    transform: `translateY(${virtualRow.start}px)`,
                  }}
                >
                  <div
                    className={`${styles.tableRow} ${isActive ? styles.tableRowActive : ''} ${isHidden ? styles.tableRowHidden : ''}`}
                    data-testid={`cf-table-row-${row.table.id}`}
                    data-table-id={row.table.id}
                  >
                    <button
                      type="button"
                      className={styles.tableSelectBtn}
                      onClick={() => onSelectTable(row.table.id)}
                    >
                      <span className={styles.tableName}>{row.table.name}</span>
                      {diffKind ? (
                        <Badge
                          tone={DIFF_TONE[diffKind]}
                          className={styles.diffBadge}
                        >
                          {DIFF_SYMBOL[diffKind]}
                        </Badge>
                      ) : null}
                      <span className={styles.colCount}>
                        {row.table.columns.length}
                      </span>
                    </button>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      className={styles.eyeBtn}
                      onClick={() => handleToggleVisibility(row.table.id)}
                      aria-label={
                        isHidden
                          ? `Show ${row.table.name}`
                          : `Hide ${row.table.name}`
                      }
                      data-testid={`cf-table-eye-${row.table.id}`}
                    >
                      {isHidden ? (
                        <EyeOffIcon size={13} />
                      ) : (
                        <EyeIcon size={13} />
                      )}
                    </Button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </aside>
  )
}
