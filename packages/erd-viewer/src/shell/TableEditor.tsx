import type {
  Cardinality,
  ErdColumn,
  ErdEngine,
  ErdRelation,
  ErdTable,
} from '@crowfoot/erd-engine'
import {
  Button,
  Checkbox,
  Input,
  SelectField,
  TextareaField,
} from '@junjak-personal/design-system'
import { useEffect, useState } from 'react'
import { useI18n } from '../i18n/index.ts'
import { PlusIcon, TrashIcon } from '../primitives/Icons.tsx'
import styles from './TableEditor.module.css'

export type TableEditorProps = {
  readonly engine: ErdEngine
  readonly table: ErdTable
  readonly allTables: readonly ErdTable[]
  readonly relations: readonly ErdRelation[]
}

const EditableColumnRow = ({
  engine,
  tableId,
  column,
}: {
  readonly engine: ErdEngine
  readonly tableId: string
  readonly column: ErdColumn
}) => {
  const { t } = useI18n()
  const [name, setName] = useState(column.name)
  const [type, setType] = useState(column.type)
  const [notNull, setNotNull] = useState(column.notNull)
  const [isPrimaryKey, setIsPrimaryKey] = useState(column.isPrimaryKey)
  const [defaultVal, setDefaultVal] = useState(
    column.defaultValue === null ? '' : String(column.defaultValue),
  )

  useEffect(() => {
    setName(column.name)
    setType(column.type)
    setNotNull(column.notNull)
    setIsPrimaryKey(column.isPrimaryKey)
    setDefaultVal(
      column.defaultValue === null ? '' : String(column.defaultValue),
    )
  }, [column])

  const commit = (overrides?: {
    readonly notNull?: boolean
    readonly isPrimaryKey?: boolean
  }) => {
    const nextPk = overrides?.isPrimaryKey ?? isPrimaryKey
    const nextNotNull = nextPk ? true : (overrides?.notNull ?? notNull)
    engine.upsertTableColumn(
      tableId,
      {
        name: name.trim() || column.name,
        type: type.trim() || 'text',
        notNull: nextNotNull,
        isPrimaryKey: nextPk,
        defaultValue: defaultVal.trim() === '' ? null : defaultVal.trim(),
        comment: column.comment,
      },
      column.name,
    )
  }

  return (
    <div className={styles.colCard} data-testid={`cf-edit-col-${column.name}`}>
      <div className={styles.grid2}>
        <Input
          type="text"
          className={`${styles.input} ${styles.monoInput}`}
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => commit()}
          aria-label={`${t.editor.columnNameAriaPrefix} ${column.name}`}
        />
        <Input
          type="text"
          className={`${styles.input} ${styles.monoInput}`}
          value={type}
          onChange={(e) => setType(e.target.value)}
          onBlur={() => commit()}
          aria-label={`${t.editor.columnTypeAriaPrefix} ${column.name}`}
        />
      </div>

      <Input
        type="text"
        className={`${styles.input} ${styles.monoInput}`}
        placeholder={t.editor.defaultValueOptionalPlaceholder}
        value={defaultVal}
        onChange={(e) => setDefaultVal(e.target.value)}
        onBlur={() => commit()}
        aria-label={`${t.editor.columnDefaultAriaPrefix} ${column.name}`}
      />

      <div className={styles.flagsRow}>
        <div className={styles.checkboxGroup}>
          <Checkbox
            label="PK"
            className={styles.checkboxControl}
            checked={isPrimaryKey}
            onChange={(e) => {
              const checked = e.target.checked
              setIsPrimaryKey(checked)
              if (checked) setNotNull(true)
              commit({ isPrimaryKey: checked })
            }}
          />
          <Checkbox
            label="NOT NULL"
            className={styles.checkboxControl}
            checked={notNull}
            onChange={(e) => {
              const checked = e.target.checked
              setNotNull(checked)
              commit({ notNull: checked })
            }}
          />
        </div>

        <Button
          variant="ghost"
          tone="danger"
          size="icon-xs"
          className={styles.iconDeleteBtn}
          onClick={() => engine.deleteTableColumn(tableId, column.name)}
          aria-label={`${t.editor.deleteColumnAriaPrefix} ${column.name}`}
          data-testid={`cf-delete-col-${column.name}`}
        >
          <TrashIcon size={12} />
        </Button>
      </div>
    </div>
  )
}

export const TableEditor = ({
  engine,
  table,
  allTables,
  relations,
}: TableEditorProps) => {
  const { t } = useI18n()
  const [comment, setComment] = useState(table.comment ?? '')

  // Add column form
  const [newColName, setNewColName] = useState('')
  const [newColType, setNewColType] = useState('varchar(120)')
  const [newColNotNull, setNewColNotNull] = useState(false)
  const [newColPk, setNewColPk] = useState(false)
  const [newColDefault, setNewColDefault] = useState('')

  // Add FK relation form
  const candidateTargets = allTables.filter((t) => t.id !== table.id)
  const [fkSourceTable, setFkSourceTable] = useState(
    candidateTargets[0]?.id ?? '',
  )
  const [fkTargetCol, setFkTargetCol] = useState(table.columns[0]?.name ?? 'id')
  const [fkCardinality, setFkCardinality] = useState<Cardinality>('ONE_TO_MANY')

  useEffect(() => {
    void table.id
    setComment(table.comment ?? '')
    setFkTargetCol(table.columns[0]?.name ?? 'id')
  }, [table.id, table.comment, table.columns])

  const tableRelations = relations.filter(
    (r) => r.sourceTable === table.id || r.targetTable === table.id,
  )

  const handleSaveComment = () => {
    const normalized = comment.trim()
    engine.updateTableComment(
      table.id,
      normalized.length > 0 ? normalized : null,
    )
  }

  const handleAddColumn = () => {
    const trimmed = newColName.trim()
    if (!trimmed) return
    engine.upsertTableColumn(table.id, {
      name: trimmed,
      type: newColType.trim() || 'text',
      notNull: newColPk ? true : newColNotNull,
      isPrimaryKey: newColPk,
      defaultValue: newColDefault.trim() === '' ? null : newColDefault.trim(),
      comment: null,
    })
    setNewColName('')
    setNewColDefault('')
    setNewColNotNull(false)
    setNewColPk(false)
  }

  const handleAddRelation = () => {
    if (!fkSourceTable || !fkTargetCol) return
    const sourceTableObj = allTables.find((t) => t.id === fkSourceTable)
    const sourcePk =
      sourceTableObj?.columns.find((c) => c.isPrimaryKey)?.name ??
      sourceTableObj?.columns[0]?.name ??
      'id'
    engine.addRelation({
      sourceTable: fkSourceTable,
      sourceColumn: sourcePk,
      targetTable: table.id,
      targetColumn: fkTargetCol,
      cardinality: fkCardinality,
    })
  }

  return (
    <div className={styles.editor} data-testid="cf-table-editor">
      <section className={`${styles.section} ${styles.compactField}`}>
        <TextareaField
          label={t.editor.tableComment}
          rows={2}
          className={styles.textarea}
          placeholder={t.editor.tableCommentPlaceholder}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          onBlur={handleSaveComment}
          aria-label={t.editor.tableCommentAria}
          data-testid="cf-edit-table-comment"
        />
      </section>

      <section className={styles.section}>
        <span className={styles.sectionTitle}>{t.editor.addColumn}</span>
        <div className={styles.addForm}>
          <div className={styles.grid2}>
            <Input
              type="text"
              className={`${styles.input} ${styles.monoInput}`}
              placeholder={t.editor.columnNamePlaceholder}
              value={newColName}
              onChange={(e) => setNewColName(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return
                if (e.key === 'Enter') handleAddColumn()
              }}
              aria-label={t.editor.newColumnNameAria}
              data-testid="cf-add-col-name"
            />
            <Input
              type="text"
              className={`${styles.input} ${styles.monoInput}`}
              placeholder={t.editor.columnTypePlaceholder}
              value={newColType}
              onChange={(e) => setNewColType(e.target.value)}
              aria-label={t.editor.newColumnTypeAria}
              data-testid="cf-add-col-type"
            />
          </div>
          <Input
            type="text"
            className={`${styles.input} ${styles.monoInput}`}
            placeholder={t.editor.defaultOptionalPlaceholder}
            value={newColDefault}
            onChange={(e) => setNewColDefault(e.target.value)}
            aria-label={t.editor.newColumnDefaultAria}
            data-testid="cf-add-col-default"
          />
          <div className={styles.flagsRow}>
            <div className={styles.checkboxGroup}>
              <Checkbox
                label="PK"
                className={styles.checkboxControl}
                checked={newColPk}
                onChange={(e) => {
                  setNewColPk(e.target.checked)
                  if (e.target.checked) setNewColNotNull(true)
                }}
              />
              <Checkbox
                label="NOT NULL"
                className={styles.checkboxControl}
                checked={newColNotNull}
                onChange={(e) => setNewColNotNull(e.target.checked)}
              />
            </div>
            <Button
              variant="solid"
              tone="primary"
              size="xs"
              className={styles.actionSubmitBtn}
              onClick={handleAddColumn}
              disabled={!newColName.trim()}
              data-testid="cf-add-col-submit"
            >
              <PlusIcon size={12} />
              {t.editor.addColumn}
            </Button>
          </div>
        </div>
      </section>

      <section className={styles.section}>
        <span className={styles.sectionTitle}>
          {t.editor.columnsSection} ({table.columns.length})
        </span>
        <div className={styles.rowList}>
          {table.columns.map((col) => (
            <EditableColumnRow
              key={col.name}
              engine={engine}
              tableId={table.id}
              column={col}
            />
          ))}
        </div>
      </section>

      <section className={styles.section}>
        <span className={styles.sectionTitle}>
          {t.editor.fkRelationsSection} ({tableRelations.length})
        </span>
        <div className={styles.addForm}>
          <div className={styles.compactSelectField}>
            <SelectField
              label={t.editor.referencedTable}
              className={styles.select}
              value={fkSourceTable}
              onChange={(e) => setFkSourceTable(e.target.value)}
              aria-label={t.editor.referencedTableAria}
              data-testid="cf-add-fk-source"
            >
              {candidateTargets.slice(0, 100).map((tTarget) => (
                <option key={tTarget.id} value={tTarget.id}>
                  {t.editor.referencesPrefix} {tTarget.name}
                </option>
              ))}
            </SelectField>
          </div>
          <div className={styles.grid2}>
            <div className={styles.compactSelectField}>
              <SelectField
                label={t.editor.localColumn}
                className={`${styles.select} ${styles.monoInput}`}
                value={fkTargetCol}
                onChange={(e) => setFkTargetCol(e.target.value)}
                aria-label={t.editor.localColumnAria}
                data-testid="cf-add-fk-col"
              >
                {table.columns.map((col) => (
                  <option key={col.name} value={col.name}>
                    {col.name}
                  </option>
                ))}
              </SelectField>
            </div>
            <div className={styles.compactSelectField}>
              <SelectField
                label={t.editor.cardinality}
                className={styles.select}
                value={fkCardinality}
                onChange={(e) =>
                  setFkCardinality(e.target.value as Cardinality)
                }
                aria-label={t.editor.cardinalityAria}
              >
                <option value="ONE_TO_MANY">1 : N</option>
                <option value="ONE_TO_ONE">1 : 1</option>
              </SelectField>
            </div>
          </div>
          <Button
            variant="solid"
            tone="primary"
            size="xs"
            className={`${styles.actionSubmitBtn} ${styles.fullWidthBtn}`}
            onClick={handleAddRelation}
            disabled={!fkSourceTable || !fkTargetCol}
            data-testid="cf-add-fk-submit"
          >
            <PlusIcon size={12} />
            {t.editor.addFkRelation}
          </Button>
        </div>

        <div className={styles.rowList}>
          {tableRelations.map((rel) => (
            <div key={rel.id} className={styles.relRow}>
              <span className={styles.relLabel}>
                {rel.sourceTable}.{rel.sourceColumn} → {rel.targetTable}.
                {rel.targetColumn}
              </span>
              <Button
                variant="ghost"
                tone="danger"
                size="icon-xs"
                className={styles.iconDeleteBtn}
                onClick={() => engine.deleteRelation(rel.id)}
                aria-label={`${t.editor.deleteRelationAriaPrefix} ${rel.id}`}
                data-testid={`cf-delete-fk-${rel.id}`}
              >
                <TrashIcon size={12} />
              </Button>
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}
