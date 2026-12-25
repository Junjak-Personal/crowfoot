import type { ErdEngine, TintColorKey } from '@crowfoot/erd-engine'
import { TINT_COLOR_KEYS } from '@crowfoot/schema'
import { Button, Input, Separator } from '@junjak-personal/design-system'
import { useEffect, useState } from 'react'
import {
  ChevronDownIcon,
  CloseIcon,
  CopyIcon,
  EditIcon,
  EyeOffIcon,
  PlusIcon,
  TrashIcon,
} from '../primitives/Icons.tsx'
import { shallowArrayEqual, useEngineSlice } from '../state/useEngineSlice.ts'
import styles from './SelectionHud.module.css'

export type SelectionHudProps = {
  readonly engine: ErdEngine | null
}

const EMPTY_IDS: readonly string[] = []

export const SelectionHud = ({ engine }: SelectionHudProps) => {
  const editMode = useEngineSlice(engine, (s) => s.editMode, false)
  const selectedTableIds = useEngineSlice(
    engine,
    (s) => s.selectedTableIds,
    EMPTY_IDS,
    shallowArrayEqual,
  )
  const selectedMemoIds = useEngineSlice(
    engine,
    (s) => s.selectedMemoIds,
    EMPTY_IDS,
    shallowArrayEqual,
  )
  const selectedGroupId = useEngineSlice(engine, (s) => s.selectedGroupId, null)
  const docVersion = useEngineSlice(engine, (s) => s.documentVersion, 0)

  const [groupMenuOpen, setGroupMenuOpen] = useState(false)
  const [creatingGroup, setCreatingGroup] = useState(false)
  const [newGroupName, setNewGroupName] = useState('')
  const [renamingGroup, setRenamingGroup] = useState(false)
  const [renameDraft, setRenameDraft] = useState('')

  useEffect(() => {
    void selectedGroupId
    void selectedTableIds
    void selectedMemoIds
    setGroupMenuOpen(false)
    setCreatingGroup(false)
    setRenamingGroup(false)
    engine?.setGroupPreview(null)
  }, [engine, selectedGroupId, selectedTableIds, selectedMemoIds])

  if (!engine) return null
  void docVersion

  const totalNodes = selectedTableIds.length + selectedMemoIds.length
  if (!editMode && selectedGroupId === null && totalNodes <= 1) return null
  if (selectedGroupId === null && totalNodes === 0) return null

  const doc = engine.getDocument()
  const selectedGroup = selectedGroupId
    ? (doc.groups.find((g) => g.id === selectedGroupId) ?? null)
    : null

  const handleApplyColor = (color: TintColorKey | undefined) => {
    if (selectedGroup) {
      engine.updateGroup(selectedGroup.id, { color })
      return
    }
    if (selectedTableIds.length > 0) {
      engine.setTablesColor(selectedTableIds, color)
    }
    if (selectedMemoIds.length > 0) {
      engine.setMemosColor(selectedMemoIds, color)
    }
  }

  const handleCreateGroupSubmit = () => {
    const label = newGroupName.trim() || `Group ${doc.groups.length + 1}`
    engine.createGroup(label, selectedTableIds, 'sky')
    setNewGroupName('')
    setCreatingGroup(false)
  }

  const handleRenameSubmit = () => {
    if (selectedGroup && renameDraft.trim()) {
      engine.updateGroup(selectedGroup.id, { name: renameDraft.trim() })
    }
    setRenamingGroup(false)
  }

  if (selectedGroup) {
    return (
      <div
        className={styles.hud}
        data-testid="cf-selection-hud"
        role="toolbar"
        aria-label="Group selection actions"
      >
        {renamingGroup ? (
          <Input
            type="text"
            className={styles.inlineInput}
            value={renameDraft}
            onChange={(e) => setRenameDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return
              if (e.key === 'Enter') handleRenameSubmit()
              if (e.key === 'Escape') setRenamingGroup(false)
            }}
            onBlur={handleRenameSubmit}
            aria-label="Group name"
            data-testid="cf-hud-group-rename-input"
          />
        ) : (
          <span className={styles.summary} data-testid="cf-hud-summary">
            Group: {selectedGroup.name} ({selectedGroup.tableNames.length})
          </span>
        )}

        <Separator
          orientation="vertical"
          decorative
          className={styles.divider}
        />

        <fieldset className={styles.swatches} aria-label="Group colors">
          {TINT_COLOR_KEYS.map((color) => (
            <button
              key={color}
              type="button"
              className={styles.swatch}
              style={{ background: `var(--cf-tint-${color})` }}
              onClick={() => handleApplyColor(color)}
              aria-label={`Set color ${color}`}
              data-testid={`cf-hud-color-${color}`}
            />
          ))}
        </fieldset>

        <Separator
          orientation="vertical"
          decorative
          className={styles.divider}
        />

        <Button
          variant="outline"
          size="xs"
          className={styles.btn}
          onClick={() => {
            setRenameDraft(selectedGroup.name)
            setRenamingGroup(true)
          }}
          data-testid="cf-hud-rename-group"
        >
          <EditIcon size={12} />
          Rename
        </Button>

        <Button
          variant="outline"
          size="xs"
          className={styles.btn}
          onClick={() => engine.selectGroupMembers(selectedGroup.id)}
          data-testid="cf-hud-select-members"
        >
          Select members
        </Button>

        <Button
          variant="outline"
          tone="danger"
          size="xs"
          className={styles.btnDanger}
          onClick={() => engine.deleteGroup(selectedGroup.id)}
          data-testid="cf-hud-ungroup"
        >
          <TrashIcon size={12} />
          Ungroup
        </Button>

        <Button
          variant="ghost"
          size="icon-xs"
          className={styles.closeBtn}
          onClick={() => engine.clearSelection()}
          aria-label="Clear selection"
          data-testid="cf-hud-clear"
        >
          <CloseIcon size={13} />
        </Button>
      </div>
    )
  }

  const anyTableInGroup =
    selectedTableIds.length > 0 &&
    doc.groups.some((g) =>
      g.tableNames.some((name) => selectedTableIds.includes(name)),
    )

  const parts: string[] = []
  if (selectedTableIds.length > 0) {
    parts.push(
      `${selectedTableIds.length} ${selectedTableIds.length === 1 ? 'table' : 'tables'}`,
    )
  }
  if (selectedMemoIds.length > 0) {
    parts.push(
      `${selectedMemoIds.length} ${selectedMemoIds.length === 1 ? 'memo' : 'memos'}`,
    )
  }

  return (
    <div
      className={styles.hud}
      data-testid="cf-selection-hud"
      role="toolbar"
      aria-label="Selection actions"
    >
      <span className={styles.summary} data-testid="cf-hud-summary">
        {parts.join(' · ')} selected
      </span>

      <Separator orientation="vertical" decorative className={styles.divider} />

      <fieldset className={styles.swatches} aria-label="Node colors">
        {TINT_COLOR_KEYS.map((color) => (
          <button
            key={color}
            type="button"
            className={styles.swatch}
            style={{ background: `var(--cf-tint-${color})` }}
            onClick={() => handleApplyColor(color)}
            aria-label={`Set color ${color}`}
            data-testid={`cf-hud-color-${color}`}
          />
        ))}
        <button
          type="button"
          className={`${styles.swatch} ${styles.swatchClear}`}
          onClick={() => handleApplyColor(undefined)}
          aria-label="Clear color"
          title="Clear color"
        >
          ×
        </button>
      </fieldset>

      {selectedTableIds.length > 0 ? (
        <>
          <Separator
            orientation="vertical"
            decorative
            className={styles.divider}
          />

          {creatingGroup ? (
            <div className={styles.inlineGroupForm}>
              <Input
                type="text"
                className={styles.inlineInput}
                placeholder="Group name..."
                value={newGroupName}
                onChange={(e) => setNewGroupName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return
                  if (e.key === 'Enter') handleCreateGroupSubmit()
                  if (e.key === 'Escape') setCreatingGroup(false)
                }}
                aria-label="New group name"
                data-testid="cf-hud-new-group-input"
              />
              <Button
                variant="solid"
                tone="primary"
                size="xs"
                className={styles.confirmBtn}
                onClick={handleCreateGroupSubmit}
                data-testid="cf-hud-new-group-confirm"
              >
                Create
              </Button>
            </div>
          ) : (
            <Button
              variant="outline"
              size="xs"
              className={styles.btn}
              onClick={() => {
                setNewGroupName(`Group ${doc.groups.length + 1}`)
                setCreatingGroup(true)
              }}
              data-testid="cf-hud-new-group"
            >
              <PlusIcon size={12} />
              New group
            </Button>
          )}

          {doc.groups.length > 0 ? (
            <div className={styles.dropdownWrap}>
              <Button
                variant="outline"
                size="xs"
                className={styles.btn}
                onClick={() => setGroupMenuOpen((prev) => !prev)}
                data-testid="cf-hud-add-to-group-btn"
              >
                Add to group
                <ChevronDownIcon size={11} />
              </Button>
              {groupMenuOpen ? (
                <div
                  className={styles.dropdownMenu}
                  data-testid="cf-hud-add-to-group-menu"
                  onMouseLeave={() => engine.setGroupPreview(null)}
                >
                  {doc.groups.map((group) => (
                    <Button
                      key={group.id}
                      variant="outline"
                      size="xs"
                      className={styles.dropdownItem}
                      onMouseEnter={() =>
                        engine.setGroupPreview({
                          tableIds: Array.from(
                            new Set([...group.tableNames, ...selectedTableIds]),
                          ),
                          color: group.color,
                          label: group.name,
                        })
                      }
                      onClick={() => {
                        engine.addTablesToGroup(group.id, selectedTableIds)
                        setGroupMenuOpen(false)
                      }}
                      data-testid={`cf-hud-group-opt-${group.id}`}
                    >
                      <span
                        className={styles.dot}
                        style={{
                          background: group.color
                            ? `var(--cf-tint-${group.color})`
                            : 'var(--cf-border-strong)',
                        }}
                      />
                      <span>{group.name}</span>
                    </Button>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          {anyTableInGroup ? (
            <Button
              variant="outline"
              size="xs"
              className={styles.btn}
              onClick={() => engine.removeTablesFromGroup(selectedTableIds)}
              data-testid="cf-hud-remove-from-group"
            >
              Remove from group
            </Button>
          ) : null}

          <Button
            variant="outline"
            size="xs"
            className={styles.btn}
            onClick={() => {
              engine.hideTables(selectedTableIds)
              engine.clearSelection()
            }}
            data-testid="cf-hud-hide"
          >
            <EyeOffIcon size={12} />
            Hide
          </Button>
        </>
      ) : null}

      {selectedMemoIds.length > 0 ? (
        <>
          <Separator
            orientation="vertical"
            decorative
            className={styles.divider}
          />
          {selectedMemoIds.length === 1 && selectedMemoIds[0] ? (
            <Button
              variant="outline"
              size="xs"
              className={styles.btn}
              onClick={() => {
                const id = selectedMemoIds[0]
                if (id) engine.setEditingMemo(id)
              }}
              data-testid="cf-hud-edit-memo"
            >
              <EditIcon size={12} />
              Edit
            </Button>
          ) : null}
          <Button
            variant="outline"
            size="xs"
            className={styles.btn}
            onClick={() => engine.duplicateMemos(selectedMemoIds)}
            data-testid="cf-hud-duplicate-memo"
          >
            <CopyIcon size={12} />
            Duplicate
          </Button>
          <Button
            variant="outline"
            tone="danger"
            size="xs"
            className={styles.btnDanger}
            onClick={() => engine.deleteMemos(selectedMemoIds)}
            data-testid="cf-hud-delete-memo"
          >
            <TrashIcon size={12} />
            Delete
          </Button>
        </>
      ) : null}

      <Button
        variant="ghost"
        size="icon-xs"
        className={styles.closeBtn}
        onClick={() => engine.clearSelection()}
        aria-label="Clear selection"
        data-testid="cf-hud-clear"
      >
        <CloseIcon size={13} />
      </Button>
    </div>
  )
}
