import type {
  ContextMenuEvent,
  ErdEngine,
  TintColorKey,
} from '@crowfoot/erd-engine'
import { TINT_COLOR_KEYS } from '@crowfoot/schema'
import { Button, Separator } from '@junjak-personal/design-system'
import { useEffect, useRef } from 'react'
import {
  CopyIcon,
  EditIcon,
  EyeOffIcon,
  FitViewIcon,
  FocusIcon,
  LinkIcon,
  MemoIcon,
  PlusIcon,
  SparklesIcon,
  TableIcon,
  TrashIcon,
} from '../primitives/Icons.tsx'
import styles from './ContextMenu.module.css'

export type ContextMenuProps = {
  readonly engine: ErdEngine
  readonly event: ContextMenuEvent
  readonly onClose: () => void
  readonly onTidyUp: () => void
  readonly onSelectTable: (tableId: string) => void
}

const ColorRow = ({
  onPick,
  allowClear = true,
}: {
  readonly onPick: (color: TintColorKey | undefined) => void
  readonly allowClear?: boolean
}) => (
  <div className={styles.swatchRow}>
    {TINT_COLOR_KEYS.map((color) => (
      <button
        key={color}
        type="button"
        className={styles.swatch}
        style={{ background: `var(--cf-tint-${color})` }}
        onClick={() => onPick(color)}
        aria-label={`Color ${color}`}
      />
    ))}
    {allowClear ? (
      <button
        type="button"
        className={`${styles.swatch} ${styles.swatchClear}`}
        onClick={() => onPick(undefined)}
        aria-label="Clear color"
      >
        ×
      </button>
    ) : null}
  </div>
)

/**
 * Single root canvas right-click menu, tailored to hit target (`none`, `table`,
 * `group-header`, `memo`).
 */
export const ContextMenu = ({
  engine,
  event,
  onClose,
  onTidyUp,
  onSelectTable,
}: ContextMenuProps) => {
  const menuRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose()
      }
    }
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('mousedown', handleOutside)
    window.addEventListener('keydown', handleKey)
    return () => {
      window.removeEventListener('mousedown', handleOutside)
      window.removeEventListener('keydown', handleKey)
    }
  }, [onClose])

  const clampedX = Math.min(
    event.screen.x,
    (typeof window !== 'undefined' ? window.innerWidth : 1200) - 230,
  )
  const clampedY = Math.min(
    event.screen.y,
    (typeof window !== 'undefined' ? window.innerHeight : 800) - 280,
  )

  const doc = engine.getDocument()
  const { target } = event

  const run = (fn: () => void) => {
    fn()
    onClose()
  }

  return (
    <div
      ref={menuRef}
      role="menu"
      className={styles.menu}
      style={{ left: Math.max(8, clampedX), top: Math.max(8, clampedY) }}
      data-testid="cf-context-menu"
    >
      {target.kind === 'none' ? (
        <>
          <div className={styles.sectionLabel}>Canvas</div>
          <Button
            variant="outline"
            size="xs"
            role="menuitem"
            className={styles.item}
            onClick={() =>
              run(() => {
                if (!engine.isEditMode()) engine.setEditMode(true)
                const memo = engine.addMemo({
                  x: event.world.x,
                  y: event.world.y,
                })
                engine.setEditingMemo(memo.id)
              })
            }
            data-testid="cf-ctx-add-memo"
          >
            <MemoIcon size={13} />
            Add Memo here
          </Button>
          <Button
            variant="outline"
            size="xs"
            role="menuitem"
            className={styles.item}
            onClick={() => run(() => engine.fitView(260))}
            data-testid="cf-ctx-fit-view"
          >
            <FitViewIcon size={13} />
            Fit to View
          </Button>
          <Button
            variant="outline"
            size="xs"
            role="menuitem"
            className={styles.item}
            onClick={() => run(onTidyUp)}
            data-testid="cf-ctx-tidy-up"
          >
            <SparklesIcon size={13} />
            Tidy Up (ELK)
          </Button>
        </>
      ) : null}

      {target.kind === 'table' ? (
        <>
          <div className={styles.sectionLabel}>{target.tableId}</div>
          <Button
            variant="outline"
            size="xs"
            role="menuitem"
            className={styles.item}
            onClick={() => run(() => onSelectTable(target.tableId))}
            data-testid="cf-ctx-open-details"
          >
            <TableIcon size={13} />
            Open Details
          </Button>
          <Button
            variant="outline"
            size="xs"
            role="menuitem"
            className={styles.item}
            onClick={() => run(() => engine.focusTable(target.tableId, 1))}
            data-testid="cf-ctx-focus-1"
          >
            <FocusIcon size={13} />
            Focus 1-hop
          </Button>
          <Button
            variant="outline"
            size="xs"
            role="menuitem"
            className={styles.item}
            onClick={() => run(() => engine.focusTable(target.tableId, 2))}
            data-testid="cf-ctx-focus-2"
          >
            <FocusIcon size={13} />
            Focus 2-hop
          </Button>
          <Separator className={styles.separator} />
          <div className={styles.sectionLabel}>Color</div>
          <ColorRow
            onPick={(color) =>
              run(() => engine.setTablesColor([target.tableId], color))
            }
          />
          <Separator className={styles.separator} />
          {doc.groups.some((g) => g.tableNames.includes(target.tableId)) ? (
            <Button
              variant="outline"
              size="xs"
              role="menuitem"
              className={styles.item}
              onClick={() =>
                run(() => engine.removeTablesFromGroup([target.tableId]))
              }
              data-testid="cf-ctx-remove-from-group"
            >
              <TrashIcon size={13} />
              Remove from group
            </Button>
          ) : (
            <Button
              variant="outline"
              size="xs"
              role="menuitem"
              className={styles.item}
              onClick={() =>
                run(() =>
                  engine.createGroup(
                    `Group ${doc.groups.length + 1}`,
                    [target.tableId],
                    'sky',
                  ),
                )
              }
              data-testid="cf-ctx-create-group"
            >
              <PlusIcon size={13} />
              New group from table
            </Button>
          )}
          <Button
            variant="outline"
            size="xs"
            role="menuitem"
            className={styles.item}
            onClick={() =>
              run(() => {
                if (!engine.isEditMode()) engine.setEditMode(true)
                engine.startConnection(target.tableId, target.columnName)
              })
            }
            data-testid="cf-ctx-start-connection"
          >
            <LinkIcon size={13} />
            Connect relation (FK)
          </Button>
          <Button
            variant="outline"
            size="xs"
            role="menuitem"
            className={styles.item}
            onClick={() =>
              run(() => engine.toggleTableVisibility(target.tableId))
            }
            data-testid="cf-ctx-hide-table"
          >
            <EyeOffIcon size={13} />
            Hide table
          </Button>
        </>
      ) : null}

      {target.kind === 'group-header' ? (
        <>
          <div className={styles.sectionLabel}>
            {doc.groups.find((g) => g.id === target.groupId)?.name ?? 'Group'}
          </div>
          <Button
            variant="outline"
            size="xs"
            role="menuitem"
            className={styles.item}
            onClick={() => run(() => engine.selectGroupMembers(target.groupId))}
            data-testid="cf-ctx-select-group-members"
          >
            <TableIcon size={13} />
            Select all members
          </Button>
          <Separator className={styles.separator} />
          <div className={styles.sectionLabel}>Group color</div>
          <ColorRow
            allowClear={false}
            onPick={(color) =>
              run(() => engine.updateGroup(target.groupId, { color }))
            }
          />
          <Separator className={styles.separator} />
          <Button
            variant="outline"
            tone="danger"
            size="xs"
            role="menuitem"
            className={`${styles.item} ${styles.itemDanger}`}
            onClick={() => run(() => engine.deleteGroup(target.groupId))}
            data-testid="cf-ctx-ungroup"
          >
            <TrashIcon size={13} />
            Ungroup
          </Button>
        </>
      ) : null}

      {target.kind === 'memo' || target.kind === 'memo-handle' ? (
        <>
          <div className={styles.sectionLabel}>Memo</div>
          <Button
            variant="outline"
            size="xs"
            role="menuitem"
            className={styles.item}
            onClick={() =>
              run(() => {
                if (!engine.isEditMode()) engine.setEditMode(true)
                engine.setEditingMemo(target.memoId)
              })
            }
            data-testid="cf-ctx-edit-memo"
          >
            <EditIcon size={13} />
            Edit text
          </Button>
          <Button
            variant="outline"
            size="xs"
            role="menuitem"
            className={styles.item}
            onClick={() => run(() => engine.duplicateMemos([target.memoId]))}
            data-testid="cf-ctx-duplicate-memo"
          >
            <CopyIcon size={13} />
            Duplicate
          </Button>
          <Separator className={styles.separator} />
          <div className={styles.sectionLabel}>Memo color</div>
          <ColorRow
            onPick={(color) =>
              run(() => engine.setMemosColor([target.memoId], color))
            }
          />
          <Separator className={styles.separator} />
          <Button
            variant="outline"
            tone="danger"
            size="xs"
            role="menuitem"
            className={`${styles.item} ${styles.itemDanger}`}
            onClick={() => run(() => engine.deleteMemos([target.memoId]))}
            data-testid="cf-ctx-delete-memo"
          >
            <TrashIcon size={13} />
            Delete memo
          </Button>
        </>
      ) : null}
    </div>
  )
}
