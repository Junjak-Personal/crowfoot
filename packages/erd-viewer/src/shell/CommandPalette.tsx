import type { DiffKind, ErdGroup, ErdTable } from '@crowfoot/erd-engine'
import { Input } from '@junjak-personal/design-system'
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react'
import { useI18n } from '../i18n/index.ts'
import { SearchIcon } from '../primitives/Icons.tsx'
import styles from './CommandPalette.module.css'
import {
  type PaletteResult,
  searchPaletteItems,
} from './commandPaletteSearch.ts'

export type CommandPaletteProps = {
  readonly tables: readonly ErdTable[]
  readonly groups: readonly ErdGroup[]
  readonly onSelectTable: (tableId: string) => void
  readonly onClose: () => void
}

const DIFF_SYMBOL: Readonly<Record<DiffKind, string>> = {
  added: '+',
  removed: '−',
  modified: '~',
}

const DIFF_CLASS: Readonly<Record<DiffKind, string>> = {
  added: styles.diffAdded ?? '',
  removed: styles.diffRemoved ?? '',
  modified: styles.diffModified ?? '',
}

export const CommandPalette = ({
  tables,
  groups,
  onSelectTable,
  onClose,
}: CommandPaletteProps) => {
  const { locale, t } = useI18n()
  const [query, setQuery] = useState('')
  const [selectedIndex, setSelectedIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)

  const results = useMemo(
    () => searchPaletteItems(tables, groups, query, 45),
    [tables, groups, query],
  )

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  useEffect(() => {
    void query
    setSelectedIndex(0)
  }, [query])

  useEffect(() => {
    const activeEl = listRef.current?.querySelector<HTMLElement>(
      `[data-palette-index="${selectedIndex}"]`,
    )
    activeEl?.scrollIntoView({ block: 'nearest' })
  }, [selectedIndex])

  const handleChoose = (item: PaletteResult | undefined) => {
    if (!item) return
    onSelectTable(item.tableId)
    onClose()
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape') {
      event.preventDefault()
      onClose()
      return
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      if (results.length > 0) {
        setSelectedIndex((prev) => (prev + 1) % results.length)
      }
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      if (results.length > 0) {
        setSelectedIndex((prev) => (prev - 1 + results.length) % results.length)
      }
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      handleChoose(results[selectedIndex])
    }
  }

  return (
    <div
      className={styles.backdrop}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
      data-testid="cf-command-palette-backdrop"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t.palette.ariaLabel}
        className={styles.dialog}
        data-testid="cf-command-palette"
      >
        <div className={styles.inputRow}>
          <SearchIcon size={15} className={styles.inputIcon} />
          <Input
            ref={inputRef}
            type="text"
            data-ds-custom=""
            className={styles.input}
            placeholder={t.palette.placeholder}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            aria-label={t.palette.ariaLabel}
            data-testid="cf-command-palette-input"
          />
          <span className={styles.escHint}>ESC</span>
        </div>

        <div
          ref={listRef}
          className={styles.results}
          role="listbox"
          data-testid="cf-command-palette-results"
        >
          {results.length === 0 ? (
            <div className={styles.empty}>{t.palette.empty}</div>
          ) : (
            results.map((item, idx) => {
              const isSelected = idx === selectedIndex
              return (
                <button
                  key={item.key}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  data-palette-index={idx}
                  data-testid={`cf-palette-item-${idx}`}
                  className={`${styles.item} ${isSelected ? styles.itemActive : ''}`}
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onClick={() => handleChoose(item)}
                >
                  <span className={styles.itemMain}>
                    <span
                      className={`${styles.kindTag} ${item.kind === 'column' ? styles.kindTagColumn : ''}`}
                    >
                      {item.kind === 'table' ? 'TBL' : 'COL'}
                    </span>
                    <span className={styles.itemTitle}>
                      {item.tableName}
                      {item.kind === 'column' ? (
                        <span className={styles.colSuffix}>
                          .{item.columnName}
                        </span>
                      ) : null}
                    </span>
                  </span>
                  <span className={styles.itemMeta}>
                    {item.kind === 'column' ? (
                      <span className={styles.typePill}>{item.columnType}</span>
                    ) : (
                      <span className={styles.countMeta}>
                        {locale === 'ko'
                          ? `${item.columnCount}${t.palette.colsUnit}`
                          : `${item.columnCount} ${t.palette.colsUnit}`}
                      </span>
                    )}
                    {item.groupName ? (
                      <span className={styles.groupLabel}>
                        {item.groupName}
                      </span>
                    ) : null}
                    {item.diffKind ? (
                      <span
                        className={`${styles.diffMark} ${DIFF_CLASS[item.diffKind]}`}
                      >
                        {DIFF_SYMBOL[item.diffKind]}
                      </span>
                    ) : null}
                  </span>
                </button>
              )
            })
          )}
        </div>

        <div className={styles.footer}>
          <span>{t.palette.footerHint}</span>
          <span className={styles.footerCount}>
            {locale === 'ko'
              ? `${results.length}${t.palette.resultsUnit}`
              : `${results.length} ${t.palette.resultsUnit}`}
          </span>
        </div>
      </div>
    </div>
  )
}
