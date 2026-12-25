import type { ErdEngine, TintColorKey } from '@crowfoot/erd-engine'
import { TINT_COLOR_KEYS } from '@crowfoot/schema'
import { Button, Input, Separator } from '@junjak-personal/design-system'
import { useEffect, useState } from 'react'
import { useI18n } from '../i18n/index.ts'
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
  const { locale, t } = useI18n()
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
    const label =
      newGroupName.trim() || `${t.hud.groupPrefix} ${doc.groups.length + 1}`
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
        aria-label={t.hud.groupActionsAria}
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
            aria-label={t.hud.groupNameAria}
            data-testid="cf-hud-group-rename-input"
          />
        ) : (
          <span className={styles.summary} data-testid="cf-hud-summary">
            {t.hud.groupPrefix}: {selectedGroup.name} (
            {selectedGroup.tableNames.length})
          </span>
        )}

        <Separator
          orientation="vertical"
          decorative
          className={styles.divider}
        />

        <fieldset
          className={styles.swatches}
          aria-label={t.hud.groupColorsAria}
        >
          {TINT_COLOR_KEYS.map((color) => (
            <button
              key={color}
              type="button"
              className={styles.swatch}
              style={{ background: `var(--cf-tint-${color})` }}
              onClick={() => handleApplyColor(color)}
              aria-label={`${t.hud.setColorPrefix} ${color}`}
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
          {t.hud.rename}
        </Button>

        <Button
          variant="outline"
          size="xs"
          className={styles.btn}
          onClick={() => engine.selectGroupMembers(selectedGroup.id)}
          data-testid="cf-hud-select-members"
        >
          {t.hud.selectMembers}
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
          {t.hud.ungroup}
        </Button>

        <Button
          variant="ghost"
          size="icon-xs"
          className={styles.closeBtn}
          onClick={() => engine.clearSelection()}
          aria-label={t.hud.clearSelection}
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
      locale === 'ko'
        ? `${t.hud.tableSingular} ${selectedTableIds.length}`
        : `${selectedTableIds.length} ${selectedTableIds.length === 1 ? t.hud.tableSingular : t.hud.tablePlural}`,
    )
  }
  if (selectedMemoIds.length > 0) {
    parts.push(
      locale === 'ko'
        ? `${t.hud.memoSingular} ${selectedMemoIds.length}`
        : `${selectedMemoIds.length} ${selectedMemoIds.length === 1 ? t.hud.memoSingular : t.hud.memoPlural}`,
    )
  }

  return (
    <div
      className={styles.hud}
      data-testid="cf-selection-hud"
      role="toolbar"
      aria-label={t.hud.selectionActionsAria}
    >
      <span className={styles.summary} data-testid="cf-hud-summary">
        {parts.join(' · ')} {t.hud.selectedSuffix}
      </span>

      <Separator orientation="vertical" decorative className={styles.divider} />

      <fieldset className={styles.swatches} aria-label={t.hud.nodeColorsAria}>
        {TINT_COLOR_KEYS.map((color) => (
          <button
            key={color}
            type="button"
            className={styles.swatch}
            style={{ background: `var(--cf-tint-${color})` }}
            onClick={() => handleApplyColor(color)}
            aria-label={`${t.hud.setColorPrefix} ${color}`}
            data-testid={`cf-hud-color-${color}`}
          />
        ))}
        <button
          type="button"
          className={`${styles.swatch} ${styles.swatchClear}`}
          onClick={() => handleApplyColor(undefined)}
          aria-label={t.hud.clearColor}
          title={t.hud.clearColor}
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
                placeholder={t.hud.newGroupPlaceholder}
                value={newGroupName}
                onChange={(e) => setNewGroupName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return
                  if (e.key === 'Enter') handleCreateGroupSubmit()
                  if (e.key === 'Escape') setCreatingGroup(false)
                }}
                aria-label={t.hud.newGroupAria}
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
                {t.hud.create}
              </Button>
            </div>
          ) : (
            <Button
              variant="outline"
              size="xs"
              className={styles.btn}
              onClick={() => {
                setNewGroupName(`${t.hud.groupPrefix} ${doc.groups.length + 1}`)
                setCreatingGroup(true)
              }}
              data-testid="cf-hud-new-group"
            >
              <PlusIcon size={12} />
              {t.hud.newGroup}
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
                {t.hud.addToGroup}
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
              {t.hud.removeFromGroup}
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
            {t.hud.hide}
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
              {t.hud.edit}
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
            {t.hud.duplicate}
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
            {t.hud.delete}
          </Button>
        </>
      ) : null}

      <Button
        variant="ghost"
        size="icon-xs"
        className={styles.closeBtn}
        onClick={() => engine.clearSelection()}
        aria-label={t.hud.clearSelection}
        data-testid="cf-hud-clear"
      >
        <CloseIcon size={13} />
      </Button>
    </div>
  )
}
