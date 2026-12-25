import type {
  ErdColumn,
  ErdEngine,
  ErdRelation,
  ErdTable,
  FocusDepth,
} from '@crowfoot/erd-engine'
import type {
  Constraint,
  Schema,
  SchemaDiffDocument,
  TableDiff,
} from '@crowfoot/schema'
import { Badge, Button } from '@junjak-personal/design-system'
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react'
import {
  CloseIcon,
  EyeIcon,
  EyeOffIcon,
  FitViewIcon,
  FocusIcon,
} from '../primitives/Icons.tsx'
import { shallowArrayEqual, useEngineSlice } from '../state/useEngineSlice.ts'
import styles from './TableDetailDrawer.module.css'
import { TableEditor } from './TableEditor.tsx'

export type RelatedTableEntry = {
  readonly relationId: string
  readonly direction: 'outbound' | 'inbound'
  readonly otherTableId: string
  readonly sourceTable: string
  readonly sourceColumn: string
  readonly targetTable: string
  readonly targetColumn: string
  readonly cardinality: ErdRelation['cardinality']
  readonly diffKind?: 'added' | 'removed'
}

export const extractRelatedTables = (
  tableId: string,
  relations: readonly ErdRelation[],
): readonly RelatedTableEntry[] => {
  const entries: RelatedTableEntry[] = []
  for (const rel of relations) {
    if (rel.sourceTable === tableId && rel.targetTable !== tableId) {
      entries.push({
        relationId: rel.id,
        direction: 'outbound',
        otherTableId: rel.targetTable,
        sourceTable: rel.sourceTable,
        sourceColumn: rel.sourceColumn,
        targetTable: rel.targetTable,
        targetColumn: rel.targetColumn,
        cardinality: rel.cardinality,
        diffKind: rel.diff?.kind,
      })
    } else if (rel.targetTable === tableId && rel.sourceTable !== tableId) {
      entries.push({
        relationId: rel.id,
        direction: 'inbound',
        otherTableId: rel.sourceTable,
        sourceTable: rel.sourceTable,
        sourceColumn: rel.sourceColumn,
        targetTable: rel.targetTable,
        targetColumn: rel.targetColumn,
        cardinality: rel.cardinality,
        diffKind: rel.diff?.kind,
      })
    }
  }
  entries.sort((a, b) => a.otherTableId.localeCompare(b.otherTableId))
  return entries
}

const formatConstraintDetail = (constraint: Constraint): string => {
  switch (constraint.type) {
    case 'PRIMARY KEY':
      return `(${constraint.columnNames.join(', ')})`
    case 'UNIQUE':
      return `(${constraint.columnNames.join(', ')})`
    case 'CHECK':
      return constraint.detail
    case 'EXCLUDE':
      return constraint.detail
    case 'FOREIGN KEY':
      return `(${constraint.columnNames.join(', ')}) → ${constraint.targetTableName}(${constraint.targetColumnNames.join(', ')}) · ON DELETE ${constraint.deleteConstraint}`
  }
}

const formatCardinality = (c: ErdRelation['cardinality']): string => {
  if (c === 'ONE_TO_ONE') return '1:1'
  if (c === 'MANY_TO_ONE') return 'N:1'
  return '1:N'
}

const formatDiffSummary = (diff: TableDiff): string => {
  const colValues = Object.values(diff.columns)
  const colAdded = colValues.filter((c) => c.kind === 'added').length
  const colMod = colValues.filter((c) => c.kind === 'modified').length
  const colRem = colValues.filter((c) => c.kind === 'removed').length

  if (diff.kind === 'added') return `Added table (+${colAdded} cols)`
  if (diff.kind === 'removed') return `Removed table (-${colRem} cols)`

  const parts: string[] = []
  if (colAdded > 0) parts.push(`+${colAdded} col`)
  if (colMod > 0) parts.push(`~${colMod} col`)
  if (colRem > 0) parts.push(`-${colRem} col`)
  if (diff.indexes.length > 0) parts.push(`${diff.indexes.length} idx`)
  if (diff.constraints.length > 0)
    parts.push(`${diff.constraints.length} constraint`)
  if (diff.commentChange) parts.push('comment')
  return `Modified (${parts.join(', ') || 'metadata'})`
}

const columnDiffClass = (col: ErdColumn): string => {
  if (!col.diff) return ''
  if (col.diff.kind === 'added') return styles.colItemAdded ?? ''
  if (col.diff.kind === 'removed') return styles.colItemRemoved ?? ''
  return styles.colItemModified ?? ''
}

export type TableDetailDrawerProps = {
  readonly engine: ErdEngine | null
  readonly table: ErdTable
  readonly allTables?: readonly ErdTable[]
  readonly schema: Schema
  readonly diff?: SchemaDiffDocument
  readonly relations: readonly ErdRelation[]
  readonly onClose: () => void
  readonly onSelectTable: (tableId: string) => void
  readonly onFocusTable: (tableId: string, depth: FocusDepth) => void
}

const EMPTY_IDS: readonly string[] = []
const DRAWER_TABS = ['inspect', 'edit'] as const

export const TableDetailDrawer = ({
  engine,
  table,
  allTables,
  schema,
  diff,
  relations,
  onClose,
  onSelectTable,
  onFocusTable,
}: TableDetailDrawerProps) => {
  const editMode = useEngineSlice(engine, (s) => s.editMode, false)
  const focusState = useEngineSlice(engine, (s) => s.focusState, null)
  const hiddenTableIds = useEngineSlice(
    engine,
    (s) => s.hiddenTableIds,
    EMPTY_IDS,
    shallowArrayEqual,
  )
  const [activeTab, setActiveTab] = useState<'inspect' | 'edit'>('inspect')
  const tabListRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!editMode) setActiveTab('inspect')
  }, [editMode])

  const isHidden = hiddenTableIds.includes(table.id)
  const tableDiff = diff?.tables[table.id]
  const irTable = schema.tables[table.id] ?? tableDiff?.removedTableSnapshot

  const indexes = useMemo(
    () => (irTable ? Object.values(irTable.indexes) : []),
    [irTable],
  )
  const constraints = useMemo(
    () => (irTable ? Object.values(irTable.constraints) : []),
    [irTable],
  )
  const related = useMemo(
    () => extractRelatedTables(table.id, relations),
    [table.id, relations],
  )

  const isFocus1 = focusState?.tableId === table.id && focusState.depth === 1
  const isFocus2 = focusState?.tableId === table.id && focusState.depth === 2

  const handleCenter = () => {
    engine?.fitView(260, [table.id])
  }

  const handleToggleHidden = () => {
    engine?.toggleTableVisibility(table.id)
  }

  const handleTabKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    current: 'inspect' | 'edit',
  ) => {
    const idx = DRAWER_TABS.indexOf(current)
    let nextIdx: number
    switch (event.key) {
      case 'ArrowLeft':
        nextIdx = (idx - 1 + DRAWER_TABS.length) % DRAWER_TABS.length
        break
      case 'ArrowRight':
        nextIdx = (idx + 1) % DRAWER_TABS.length
        break
      case 'Home':
        nextIdx = 0
        break
      case 'End':
        nextIdx = DRAWER_TABS.length - 1
        break
      default:
        return
    }
    event.preventDefault()
    const nextTab = DRAWER_TABS[nextIdx]
    if (nextTab) {
      setActiveTab(nextTab)
      tabListRef.current
        ?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
        [nextIdx]?.focus()
    }
  }

  const diffBannerClass =
    tableDiff?.kind === 'added'
      ? styles.diffBannerAdded
      : tableDiff?.kind === 'removed'
        ? styles.diffBannerRemoved
        : styles.diffBannerModified

  return (
    <aside
      className={styles.drawer}
      data-testid="cf-table-detail-drawer"
      aria-label={`Table details for ${table.name}`}
    >
      <div className={styles.header}>
        <div className={styles.headerRow}>
          <div className={styles.titleGroup}>
            {table.color ? (
              <span
                className={styles.tintDot}
                style={{ background: `var(--cf-tint-${table.color})` }}
              />
            ) : null}
            <h2 className={styles.tableName} data-testid="cf-drawer-table-name">
              {table.name}
            </h2>
          </div>
          <Button
            variant="ghost"
            size="icon-xs"
            className={styles.closeBtn}
            onClick={onClose}
            aria-label="Close table details"
            data-testid="cf-drawer-close"
          >
            <CloseIcon size={13} />
          </Button>
        </div>

        {table.comment ? (
          <p className={styles.comment}>{table.comment}</p>
        ) : null}

        {tableDiff ? (
          <div
            className={`${styles.diffBanner} ${diffBannerClass ?? ''}`}
            data-testid="cf-drawer-diff-summary"
          >
            {formatDiffSummary(tableDiff)}
          </div>
        ) : null}

        <div className={styles.actionsRow}>
          <Button
            variant="outline"
            size="xs"
            className={`${styles.actionBtn} ${isFocus1 ? styles.actionBtnFocusActive : ''}`}
            aria-pressed={isFocus1}
            onClick={() => onFocusTable(table.id, 1)}
            data-testid="cf-drawer-focus-1"
          >
            <FocusIcon size={12} />
            Focus 1-hop
          </Button>
          <Button
            variant="outline"
            size="xs"
            className={`${styles.actionBtn} ${isFocus2 ? styles.actionBtnFocusActive : ''}`}
            aria-pressed={isFocus2}
            onClick={() => onFocusTable(table.id, 2)}
            data-testid="cf-drawer-focus-2"
          >
            <FocusIcon size={12} />
            Focus 2-hop
          </Button>
          <Button
            variant="outline"
            size="xs"
            className={styles.actionBtn}
            onClick={handleCenter}
            data-testid="cf-drawer-center"
          >
            <FitViewIcon size={12} />
            Center
          </Button>
          <Button
            variant="outline"
            size="xs"
            className={styles.actionBtn}
            onClick={handleToggleHidden}
            data-testid="cf-drawer-toggle-hide"
          >
            {isHidden ? <EyeIcon size={12} /> : <EyeOffIcon size={12} />}
            {isHidden ? 'Show' : 'Hide'}
          </Button>
        </div>
      </div>

      {editMode && engine ? (
        <div
          ref={tabListRef}
          className={styles.tabBar}
          role="tablist"
          aria-label="Drawer mode"
        >
          <Button
            variant="outline"
            size="xs"
            role="tab"
            aria-selected={activeTab === 'inspect'}
            tabIndex={activeTab === 'inspect' ? 0 : -1}
            className={`${styles.tabBtn} ${activeTab === 'inspect' ? styles.tabBtnActive : ''}`}
            onKeyDown={(e) => handleTabKeyDown(e, 'inspect')}
            onClick={() => setActiveTab('inspect')}
            data-testid="cf-drawer-tab-inspect"
          >
            Inspect
          </Button>
          <Button
            variant="outline"
            size="xs"
            role="tab"
            aria-selected={activeTab === 'edit'}
            tabIndex={activeTab === 'edit' ? 0 : -1}
            className={`${styles.tabBtn} ${activeTab === 'edit' ? styles.tabBtnActive : ''}`}
            onKeyDown={(e) => handleTabKeyDown(e, 'edit')}
            onClick={() => setActiveTab('edit')}
            data-testid="cf-drawer-tab-edit"
          >
            Edit Schema
          </Button>
        </div>
      ) : null}

      <div className={styles.body} role="tabpanel">
        {editMode && engine && activeTab === 'edit' ? (
          <TableEditor
            engine={engine}
            table={table}
            allTables={allTables ?? [table]}
            relations={relations}
          />
        ) : (
          <>
            <section className={styles.section}>
              <div className={styles.sectionHeader}>
                <span>Columns</span>
                <span className={styles.sectionCount}>
                  {table.columns.length}
                </span>
              </div>
              <div className={styles.list} data-testid="cf-drawer-columns">
                {table.columns.map((col) => (
                  <div
                    key={`${col.name}:${col.diff?.kind ?? 'same'}`}
                    className={`${styles.colItem} ${columnDiffClass(col)}`}
                  >
                    <div className={styles.colTop}>
                      <div className={styles.colNameGroup}>
                        {col.isPrimaryKey ? (
                          <Badge tone="warning" className={styles.badge}>
                            PK
                          </Badge>
                        ) : null}
                        {col.isForeignKey ? (
                          <Badge tone="info" className={styles.badge}>
                            FK
                          </Badge>
                        ) : null}
                        <span
                          className={`${styles.colName} ${col.diff?.kind === 'removed' ? styles.colNameStrike : ''}`}
                        >
                          {col.name}
                        </span>
                      </div>
                      <span className={styles.colType}>{col.type}</span>
                    </div>

                    {col.notNull ||
                    col.defaultValue !== null ||
                    col.generated !== undefined ||
                    col.diff ? (
                      <div className={styles.colMetaRow}>
                        {col.notNull ? (
                          <Badge
                            tone="neutral"
                            className={`${styles.badge} ${styles.badgeSubtle}`}
                          >
                            NOT NULL
                          </Badge>
                        ) : null}
                        {col.defaultValue !== null ? (
                          <Badge
                            tone="neutral"
                            className={`${styles.badge} ${styles.badgeMuted}`}
                          >
                            DEFAULT {String(col.defaultValue)}
                          </Badge>
                        ) : null}
                        {col.generated !== undefined ? (
                          <Badge
                            tone="neutral"
                            className={`${styles.badge} ${styles.badgeMuted}`}
                          >
                            GENERATED ({col.generated})
                          </Badge>
                        ) : null}
                        {col.diff?.kind === 'added' ? (
                          <Badge tone="success" className={styles.badge}>
                            ADDED
                          </Badge>
                        ) : null}
                        {col.diff?.kind === 'removed' ? (
                          <Badge tone="danger" className={styles.badge}>
                            REMOVED
                          </Badge>
                        ) : null}
                        {col.diff?.kind === 'modified' ? (
                          <Badge tone="warning" className={styles.badge}>
                            MODIFIED
                          </Badge>
                        ) : null}
                      </div>
                    ) : null}

                    {col.diff?.kind === 'modified'
                      ? col.diff.changes.map((chg) => (
                          <div
                            key={chg.field}
                            className={styles.diffChangeLine}
                          >
                            {chg.field}: {String(chg.before)} →{' '}
                            {String(chg.after)}
                          </div>
                        ))
                      : null}

                    {col.comment ? (
                      <div className={styles.colComment}>{col.comment}</div>
                    ) : null}
                  </div>
                ))}
              </div>
            </section>

            <section className={styles.section}>
              <div className={styles.sectionHeader}>
                <span>Indexes</span>
                <span className={styles.sectionCount}>{indexes.length}</span>
              </div>
              {indexes.length === 0 ? (
                <div className={styles.emptyNote}>No indexes defined</div>
              ) : (
                <div className={styles.list} data-testid="cf-drawer-indexes">
                  {indexes.map((idx) => (
                    <div key={idx.name} className={styles.metaCard}>
                      <div className={styles.metaCardTop}>
                        <span className={styles.metaName}>{idx.name}</span>
                        {idx.unique ? (
                          <Badge tone="warning" className={styles.badge}>
                            UNIQUE
                          </Badge>
                        ) : (
                          <Badge
                            tone="neutral"
                            className={`${styles.badge} ${styles.badgeMuted}`}
                          >
                            {idx.type}
                          </Badge>
                        )}
                      </div>
                      <div className={styles.metaDetail}>
                        ({idx.columns.join(', ')})
                        {idx.where ? ` WHERE (${idx.where})` : ''}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className={styles.section}>
              <div className={styles.sectionHeader}>
                <span>Constraints</span>
                <span className={styles.sectionCount}>
                  {constraints.length}
                </span>
              </div>
              {constraints.length === 0 ? (
                <div className={styles.emptyNote}>No constraints defined</div>
              ) : (
                <div
                  className={styles.list}
                  data-testid="cf-drawer-constraints"
                >
                  {constraints.map((c) => (
                    <div key={c.name} className={styles.metaCard}>
                      <div className={styles.metaCardTop}>
                        <span className={styles.metaName}>{c.name}</span>
                        <Badge
                          tone="neutral"
                          className={`${styles.badge} ${styles.badgeMuted}`}
                        >
                          {c.type}
                        </Badge>
                      </div>
                      <div className={styles.metaDetail}>
                        {formatConstraintDetail(c)}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className={styles.section}>
              <div className={styles.sectionHeader}>
                <span>Related Tables</span>
                <span className={styles.sectionCount}>{related.length}</span>
              </div>
              {related.length === 0 ? (
                <div className={styles.emptyNote}>
                  No foreign key relationships
                </div>
              ) : (
                <div className={styles.list} data-testid="cf-drawer-relations">
                  {related.map((entry) => (
                    <div key={entry.relationId} className={styles.relatedItem}>
                      <button
                        type="button"
                        className={styles.relatedJumpBtn}
                        onClick={() => onSelectTable(entry.otherTableId)}
                        data-testid={`cf-related-table-${entry.otherTableId}`}
                      >
                        <span className={styles.relatedTop}>
                          <Badge tone="info" className={styles.badge}>
                            {entry.direction === 'outbound' ? '→' : '←'}{' '}
                            {formatCardinality(entry.cardinality)}
                          </Badge>
                          <span className={styles.relatedName}>
                            {entry.otherTableId}
                          </span>
                          {entry.diffKind === 'added' ? (
                            <Badge tone="success" className={styles.badge}>
                              +
                            </Badge>
                          ) : null}
                          {entry.diffKind === 'removed' ? (
                            <Badge tone="danger" className={styles.badge}>
                              -
                            </Badge>
                          ) : null}
                        </span>
                        <span className={styles.relatedMapping}>
                          {entry.sourceTable}.{entry.sourceColumn} →{' '}
                          {entry.targetTable}.{entry.targetColumn}
                        </span>
                      </button>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        className={styles.relatedFocusBtn}
                        onClick={() => onFocusTable(entry.otherTableId, 1)}
                        aria-label={`Focus 1-hop on ${entry.otherTableId}`}
                      >
                        <FocusIcon size={12} />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </aside>
  )
}
