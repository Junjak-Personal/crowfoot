/// <reference path="./pg-query-emscripten.d.ts" />
import PgQueryModule, {
  type PgQueryEmscriptenInstance,
} from 'pg-query-emscripten'
import type {
  Column,
  Constraint,
  EnumType,
  Extension,
  ForeignKeyAction,
  Index,
  Schema,
  Table,
  UnparsedStatement,
} from '../../ir/types.ts'
import type {
  FormatParser,
  ParseError,
  ParseOptions,
  ParseResult,
} from '../types.ts'
import type {
  PgAlterEnumStmt,
  PgAlterTableStmt,
  PgColumnDef,
  PgCommentStmt,
  PgConstraint,
  PgCreateEnumStmt,
  PgCreateExtensionStmt,
  PgCreateStmt,
  PgDropStmt,
  PgIndexStmt,
  PgListNode,
  PgParseResponse,
  PgRangeVar,
  PgRawStmt,
  PgRenameStmt,
} from './astTypes.ts'
import {
  extractDefaultExprSlice,
  extractDefaultValueResult,
  extractExcludeClauseSlice,
  extractExprSliceAtMinLocation,
  extractIndexWhereSlice,
  extractParenExprAfterLocation,
  formatPgExprResult,
} from './exprFormatter.ts'
import {
  leadingSqlKeyword,
  lineNumberAtOffset,
  splitSqlStatements,
  stripPsqlMetaCommands,
} from './sqlSplitter.ts'
import {
  extractStringList,
  formatPgTypeName,
  normalizeObjectName,
  quotePgIdentIfNeeded,
} from './typeFormatter.ts'

const createPgQuery = (): Promise<PgQueryEmscriptenInstance> =>
  Promise.resolve(new PgQueryModule())

const MAX_BATCH_STATEMENTS = 12
const MAX_BATCH_CHARS = 8_000
const MAX_SINGLE_STMT_CHARS = 512_000

/**
 * Pure non-DDL statements skipped BEFORE invoking pg-query-emscripten WASM.
 * Prevents Emscripten heap OOM on multi-megabyte data seed migrations (INSERT/UPDATE/COPY)
 * and dramatically speeds up Flyway migration directory replay.
 */
const NON_DDL_LEADING_KEYWORDS = new Set([
  'INSERT',
  'UPDATE',
  'DELETE',
  'TRUNCATE',
  'MERGE',
  'COPY',
  'SELECT',
  'VALUES',
  'WITH',
  'SET',
  'SHOW',
  'RESET',
  'BEGIN',
  'START',
  'COMMIT',
  'END',
  'ROLLBACK',
  'ABORT',
  'SAVEPOINT',
  'RELEASE',
  'GRANT',
  'REVOKE',
  'LOCK',
  'DISCARD',
  'EXPLAIN',
  'VACUUM',
  'ANALYZE',
  'ANALYSE',
  'REINDEX',
  'CLUSTER',
  'PREPARE',
  'EXECUTE',
  'DEALLOCATE',
  'LISTEN',
  'UNLISTEN',
  'NOTIFY',
  'CHECKPOINT',
  'LOAD',
  'CALL',
])

const getPrimaryKeyColumns = (
  schema: MutableSchema,
  tableName: string,
): readonly string[] | null => {
  const target = schema.tables[tableName]
  if (!target) return null
  for (const c of Object.values(target.constraints)) {
    if (c.type === 'PRIMARY KEY' && c.columnNames.length > 0) {
      return c.columnNames
    }
  }
  return null
}

const resolveImplicitFkTargets = (
  schema: MutableSchema,
  implicitFkRefs: ReadonlySet<string>,
): void => {
  for (const key of implicitFkRefs) {
    const sep = key.indexOf('\0')
    if (sep <= 0) continue
    const tableName = key.slice(0, sep)
    const constraintName = key.slice(sep + 1)
    const table = schema.tables[tableName]
    const constraint = table?.constraints[constraintName]
    if (!table || !constraint || constraint.type !== 'FOREIGN KEY') continue
    const pkCols = getPrimaryKeyColumns(schema, constraint.targetTableName)
    if (pkCols && pkCols.length > 0) {
      table.constraints[constraintName] = {
        ...constraint,
        targetColumnNames: pkCols,
      }
    }
  }
}

type MutableTable = {
  name: string
  comment: string | null
  columns: Record<string, Column>
  indexes: Record<string, Index>
  constraints: Record<string, Constraint>
}

type MutableSchema = {
  tables: Record<string, MutableTable>
  enums: Record<string, EnumType>
  extensions: Record<string, Extension>
}

const cloneToMutable = (base?: Schema): MutableSchema => {
  const tables: Record<string, MutableTable> = {}
  if (base) {
    for (const [k, t] of Object.entries(base.tables)) {
      tables[k] = {
        name: t.name,
        comment: t.comment,
        columns: { ...t.columns },
        indexes: { ...t.indexes },
        constraints: { ...t.constraints },
      }
    }
  }
  return {
    tables,
    enums: base ? { ...base.enums } : {},
    extensions: base ? { ...base.extensions } : {},
  }
}

const freezeSchema = (m: MutableSchema): Schema => {
  const tables: Record<string, Table> = {}
  for (const [k, t] of Object.entries(m.tables)) {
    tables[k] = {
      name: t.name,
      comment: t.comment,
      columns: t.columns,
      indexes: t.indexes,
      constraints: t.constraints,
    }
  }
  return {
    tables,
    enums: m.enums,
    extensions: m.extensions,
  }
}

const rangeVarName = (rv: PgRangeVar | undefined): string => {
  if (!rv?.relname) return ''
  if (rv.schemaname && rv.schemaname !== 'public') {
    return `${rv.schemaname}.${rv.relname}`
  }
  return rv.relname
}

const mapFkAction = (code: string | undefined): ForeignKeyAction => {
  switch (code) {
    case 'c':
      return 'CASCADE'
    case 'r':
      return 'RESTRICT'
    case 'n':
      return 'SET_NULL'
    case 'd':
      return 'SET_DEFAULT'
    default:
      return 'NO_ACTION'
  }
}

const SERIAL_TYPES = new Set([
  'serial',
  'bigserial',
  'smallserial',
  'serial2',
  'serial4',
  'serial8',
])

type StmtContext = {
  readonly raw: PgRawStmt
  readonly sql: string
  readonly sourceBuf: Buffer
  readonly stmtStartByte: number
  readonly stmtEndByte: number
  readonly sourcePath: string | undefined
  readonly baseLineOffset: number
  readonly unparsed: UnparsedStatement[]
}

const extractSnippet = (
  sourceBuf: Buffer,
  sql: string,
  raw: PgRawStmt,
  baseOffset: number,
): { readonly snippet: string; readonly line: number } => {
  const loc = raw.stmt_location ?? 0
  const len = raw.stmt_len ?? Math.min(200, sourceBuf.length - loc)
  const slice = sourceBuf
    .subarray(loc, Math.min(sourceBuf.length, loc + len))
    .toString('utf8')
    .trim()
  const snippet = slice.length > 160 ? `${slice.slice(0, 157)}...` : slice
  const charOffset = sourceBuf.subarray(0, loc).toString('utf8').length
  return {
    snippet,
    line: lineNumberAtOffset(sql, charOffset) + baseOffset,
  }
}

const resolveExprOrFallback = (
  node: Parameters<typeof formatPgExprResult>[0],
  fallbackSlice: () => string | null,
  kind: string,
  stmtCtx: StmtContext,
): string | null => {
  const res = formatPgExprResult(node, { sourceBuf: stmtCtx.sourceBuf })
  if (res.ok && res.sql.trim() !== '') return res.sql.trim()
  const slice = fallbackSlice()
  if (slice) return slice
  const reason = res.ok ? 'Formatter returned empty SQL' : res.reason
  const { snippet, line } = extractSnippet(
    stmtCtx.sourceBuf,
    stmtCtx.sql,
    stmtCtx.raw,
    stmtCtx.baseLineOffset,
  )
  stmtCtx.unparsed.push({
    kind,
    impact: 'may-change-schema',
    reason: `Could not format or slice PostgreSQL expression (${reason})`,
    snippet,
    sourcePath: stmtCtx.sourcePath,
    line,
  })
  return null
}

const resolveDefaultOrFallback = (
  node: Parameters<typeof extractDefaultValueResult>[0],
  fallbackSlice: () => string | null,
  stmtCtx: StmtContext,
): string | number | boolean | null => {
  const res = extractDefaultValueResult(node, { sourceBuf: stmtCtx.sourceBuf })
  if (res.kind === 'null') return null
  if (res.kind === 'value') return res.value
  const slice = fallbackSlice()
  if (slice) return slice
  const { snippet, line } = extractSnippet(
    stmtCtx.sourceBuf,
    stmtCtx.sql,
    stmtCtx.raw,
    stmtCtx.baseLineOffset,
  )
  stmtCtx.unparsed.push({
    kind: 'Column:DEFAULT',
    impact: 'may-change-schema',
    reason: `Could not format or slice column DEFAULT expression (${res.reason})`,
    snippet,
    sourcePath: stmtCtx.sourcePath,
    line,
  })
  return null
}

const formatExclusionConstraint = (
  c: PgConstraint,
  stmtCtx: StmtContext,
): string | null => {
  const method = c.access_method || 'btree'
  const elemParts: string[] = []
  let failedReason: string | null = null

  for (const item of c.exclusions ?? []) {
    const pair = item.List?.items
    const idxElem = pair?.[0]?.IndexElem
    const opList = pair?.[1]?.List?.items
    const opParts = opList
      ?.map((n) => n.String?.sval)
      .filter((s): s is string => s !== undefined)
    const op =
      opParts && opParts.length > 1
        ? `OPERATOR(${opParts.slice(0, -1).map(quotePgIdentIfNeeded).join('.')}.${opParts[opParts.length - 1]})`
        : opParts?.[0]
    if (!idxElem || !op) {
      failedReason = 'Malformed EXCLUDE element'
      break
    }
    let targetSql: string
    if (idxElem.name) {
      targetSql = quotePgIdentIfNeeded(idxElem.name)
    } else if (idxElem.expr) {
      const exprRes = formatPgExprResult(idxElem.expr, {
        sourceBuf: stmtCtx.sourceBuf,
      })
      if (!exprRes.ok) {
        failedReason = exprRes.reason
        break
      }
      targetSql = `(${exprRes.sql})`
    } else {
      failedReason = 'Missing target in EXCLUDE element'
      break
    }
    elemParts.push(`${targetSql} WITH ${op}`)
  }

  if (!failedReason && elemParts.length > 0) {
    let whereSql = ''
    if (c.where_clause) {
      const wRes = formatPgExprResult(c.where_clause, {
        sourceBuf: stmtCtx.sourceBuf,
      })
      if (!wRes.ok) {
        failedReason = wRes.reason
      } else {
        whereSql = ` WHERE (${wRes.sql})`
      }
    }
    if (!failedReason) {
      return `USING ${method} (${elemParts.join(', ')})${whereSql}`
    }
  }

  if (c.location !== undefined) {
    const slice = extractExcludeClauseSlice(
      stmtCtx.sourceBuf,
      c.location,
      stmtCtx.stmtEndByte,
    )
    if (slice) return slice
  }

  const { snippet, line } = extractSnippet(
    stmtCtx.sourceBuf,
    stmtCtx.sql,
    stmtCtx.raw,
    stmtCtx.baseLineOffset,
  )
  stmtCtx.unparsed.push({
    kind: 'Constraint:EXCLUDE',
    impact: 'may-change-schema',
    reason: `Could not format or slice EXCLUDE constraint (${failedReason ?? 'unknown reason'})`,
    snippet,
    sourcePath: stmtCtx.sourcePath,
    line,
  })
  return null
}

const applyColumnDef = (
  schema: MutableSchema,
  table: MutableTable,
  colDef: PgColumnDef,
  implicitFkRefs: Set<string>,
  stmtCtx: StmtContext,
): void => {
  const colName = colDef.colname
  if (!colName) return

  const type = formatPgTypeName(colDef.typeName)
  let notNull = SERIAL_TYPES.has(type.toLowerCase())
  let defaultVal: string | number | boolean | null = null
  let checkVal: string | null = null
  let generatedVal: string | undefined

  for (const wrapper of colDef.constraints ?? []) {
    const c = wrapper.Constraint
    if (!c?.contype) continue

    switch (c.contype) {
      case 'CONSTR_NOTNULL':
      case 'CONSTR_IDENTITY':
        notNull = true
        break
      case 'CONSTR_DEFAULT':
        defaultVal = resolveDefaultOrFallback(
          c.raw_expr,
          () =>
            c.location !== undefined
              ? extractDefaultExprSlice(
                  stmtCtx.sourceBuf,
                  c.location,
                  stmtCtx.stmtEndByte,
                  true,
                )
              : null,
          stmtCtx,
        )
        break
      case 'CONSTR_GENERATED': {
        const expr = resolveExprOrFallback(
          c.raw_expr,
          () =>
            c.location !== undefined
              ? extractParenExprAfterLocation(
                  stmtCtx.sourceBuf,
                  c.location,
                  stmtCtx.stmtEndByte,
                )
              : null,
          'Column:GENERATED',
          stmtCtx,
        )
        if (expr) generatedVal = expr
        break
      }
      case 'CONSTR_PRIMARY': {
        notNull = true
        const name = c.conname || `${table.name}_pkey`
        table.constraints[name] = {
          type: 'PRIMARY KEY',
          name,
          columnNames: [colName],
        }
        break
      }
      case 'CONSTR_UNIQUE': {
        const name = c.conname || `${table.name}_${colName}_key`
        table.constraints[name] = {
          type: 'UNIQUE',
          name,
          columnNames: [colName],
        }
        break
      }
      case 'CONSTR_CHECK': {
        const detail = resolveExprOrFallback(
          c.raw_expr,
          () =>
            c.location !== undefined
              ? extractParenExprAfterLocation(
                  stmtCtx.sourceBuf,
                  c.location,
                  stmtCtx.stmtEndByte,
                )
              : null,
          'Constraint:CHECK',
          stmtCtx,
        )
        if (detail) {
          checkVal = detail
          if (c.conname) {
            table.constraints[c.conname] = {
              type: 'CHECK',
              name: c.conname,
              detail,
            }
          }
        }
        break
      }
      case 'CONSTR_FOREIGN': {
        const targetTable = rangeVarName(c.pktable)
        const targetCols = extractStringList(c.pk_attrs)
        if (targetTable) {
          const name = c.conname || `${table.name}_${colName}_fkey`
          const resolvedCols =
            targetCols.length > 0
              ? targetCols
              : (getPrimaryKeyColumns(schema, targetTable) ?? ['id'])
          if (targetCols.length === 0) {
            implicitFkRefs.add(`${table.name}\0${name}`)
          }
          table.constraints[name] = {
            type: 'FOREIGN KEY',
            name,
            columnNames: [colName],
            targetTableName: targetTable,
            targetColumnNames: resolvedCols,
            updateConstraint: mapFkAction(c.fk_upd_action),
            deleteConstraint: mapFkAction(c.fk_del_action),
          }
        }
        break
      }
      default:
        break
    }
  }

  table.columns[colName] = {
    name: colName,
    type,
    default: defaultVal,
    check: checkVal,
    ...(generatedVal !== undefined ? { generated: generatedVal } : {}),
    notNull,
    comment: null,
  }
}

const applyTableConstraint = (
  schema: MutableSchema,
  table: MutableTable,
  c: PgConstraint,
  implicitFkRefs: Set<string>,
  stmtCtx: StmtContext,
): void => {
  if (!c.contype) return

  switch (c.contype) {
    case 'CONSTR_PRIMARY': {
      const cols = extractStringList(c.keys)
      const name = c.conname || `${table.name}_pkey`
      table.constraints[name] = {
        type: 'PRIMARY KEY',
        name,
        columnNames: cols,
      }
      for (const colName of cols) {
        const existing = table.columns[colName]
        if (existing) {
          table.columns[colName] = { ...existing, notNull: true }
        }
      }
      break
    }
    case 'CONSTR_UNIQUE': {
      const cols = extractStringList(c.keys)
      const name = c.conname || `${table.name}_${cols.join('_')}_key`
      table.constraints[name] = {
        type: 'UNIQUE',
        name,
        columnNames: cols,
      }
      break
    }
    case 'CONSTR_CHECK': {
      const detail = resolveExprOrFallback(
        c.raw_expr,
        () =>
          c.location !== undefined
            ? extractParenExprAfterLocation(
                stmtCtx.sourceBuf,
                c.location,
                stmtCtx.stmtEndByte,
              )
            : null,
        'Constraint:CHECK',
        stmtCtx,
      )
      if (detail) {
        const name =
          c.conname ||
          `${table.name}_check_${Object.keys(table.constraints).length + 1}`
        table.constraints[name] = {
          type: 'CHECK',
          name,
          detail,
        }
      }
      break
    }
    case 'CONSTR_EXCLUSION': {
      const detail = formatExclusionConstraint(c, stmtCtx)
      if (detail) {
        const name =
          c.conname ||
          `${table.name}_excl_${Object.keys(table.constraints).length + 1}`
        table.constraints[name] = {
          type: 'EXCLUDE',
          name,
          detail,
        }
      }
      break
    }
    case 'CONSTR_FOREIGN': {
      const cols = extractStringList(c.fk_attrs)
      const targetTable = rangeVarName(c.pktable)
      const targetCols = extractStringList(c.pk_attrs)
      if (targetTable && cols.length > 0) {
        const name = c.conname || `${table.name}_${cols.join('_')}_fkey`
        const resolvedCols =
          targetCols.length > 0
            ? targetCols
            : (getPrimaryKeyColumns(schema, targetTable) ?? ['id'])
        if (targetCols.length === 0) {
          implicitFkRefs.add(`${table.name}\0${name}`)
        }
        table.constraints[name] = {
          type: 'FOREIGN KEY',
          name,
          columnNames: cols,
          targetTableName: targetTable,
          targetColumnNames: resolvedCols,
          updateConstraint: mapFkAction(c.fk_upd_action),
          deleteConstraint: mapFkAction(c.fk_del_action),
        }
      }
      break
    }
    default:
      break
  }
}

const dropColumnFromTable = (table: MutableTable, colName: string): void => {
  delete table.columns[colName]

  for (const [cName, c] of Object.entries(table.constraints)) {
    if (c.type === 'CHECK' || c.type === 'EXCLUDE') {
      const pattern = new RegExp(
        `\\b${colName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`,
      )
      if (pattern.test(c.detail)) {
        delete table.constraints[cName]
      }
    } else if (c.columnNames.includes(colName)) {
      delete table.constraints[cName]
    }
  }

  for (const [idxName, idx] of Object.entries(table.indexes)) {
    if (idx.columns.includes(colName)) {
      delete table.indexes[idxName]
    }
  }
}

const renameColumnInTable = (
  schema: MutableSchema,
  table: MutableTable,
  oldName: string,
  newName: string,
): void => {
  const existing = table.columns[oldName]
  if (!existing) return
  delete table.columns[oldName]
  table.columns[newName] = { ...existing, name: newName }

  for (const [cName, c] of Object.entries(table.constraints)) {
    if (c.type === 'CHECK' || c.type === 'EXCLUDE') continue
    if (c.columnNames.includes(oldName)) {
      table.constraints[cName] = {
        ...c,
        columnNames: c.columnNames.map((n) => (n === oldName ? newName : n)),
      }
    }
  }

  for (const [idxName, idx] of Object.entries(table.indexes)) {
    if (idx.columns.includes(oldName)) {
      table.indexes[idxName] = {
        ...idx,
        columns: idx.columns.map((n) => (n === oldName ? newName : n)),
      }
    }
  }

  // Update incoming foreign keys from other tables targeting this column
  for (const other of Object.values(schema.tables)) {
    for (const [cName, c] of Object.entries(other.constraints)) {
      if (
        c.type === 'FOREIGN KEY' &&
        c.targetTableName === table.name &&
        c.targetColumnNames.includes(oldName)
      ) {
        other.constraints[cName] = {
          ...c,
          targetColumnNames: c.targetColumnNames.map((n) =>
            n === oldName ? newName : n,
          ),
        }
      }
    }
  }
}

const renameTableInSchema = (
  schema: MutableSchema,
  oldName: string,
  newName: string,
): void => {
  const existing = schema.tables[oldName]
  if (!existing) return
  delete schema.tables[oldName]
  existing.name = newName
  schema.tables[newName] = existing

  for (const other of Object.values(schema.tables)) {
    for (const [cName, c] of Object.entries(other.constraints)) {
      if (c.type === 'FOREIGN KEY' && c.targetTableName === oldName) {
        other.constraints[cName] = { ...c, targetTableName: newName }
      }
    }
  }
}

const BENIGN_STATEMENTS = new Set([
  'VariableSetStmt',
  'VariableShowStmt',
  'TransactionStmt',
  'CreateSchemaStmt',
  'SelectStmt',
  'GrantStmt',
  'GrantRoleStmt',
  'AlterOwnerStmt',
  'AlterObjectSchemaStmt',
  'LockStmt',
  'DiscardStmt',
  'CreateSeqStmt',
  'AlterSeqStmt',
  'AlterDefaultPrivilegesStmt',
])

/**
 * PostgreSQL DDL statements that are intentionally outside an ERD's scope
 * (views, functions, triggers, policies, rules, replication, domains, roles).
 * Reported in `unparsed` with `impact: 'not-in-erd'` so `--strict` does not
 * fail on standard `pg_dump --schema-only` output.
 */
const NOT_IN_ERD_STATEMENTS = new Set([
  'ViewStmt',
  'RefreshMatViewStmt',
  'CreateFunctionStmt',
  'AlterFunctionStmt',
  'CreateTrigStmt',
  'CreateEventTrigStmt',
  'AlterEventTrigStmt',
  'CreatePolicyStmt',
  'AlterPolicyStmt',
  'RuleStmt',
  'DefineStmt',
  'CreateOpClassStmt',
  'CreateOpFamilyStmt',
  'AlterOpFamilyStmt',
  'CreatePublicationStmt',
  'AlterPublicationStmt',
  'CreateSubscriptionStmt',
  'AlterSubscriptionStmt',
  'CreateDomainStmt',
  'AlterDomainStmt',
  'CreateCastStmt',
  'CreateConversionStmt',
  'CreateStatsStmt',
  'AlterStatsStmt',
  'CreateRoleStmt',
  'AlterRoleStmt',
  'DropRoleStmt',
  'CreateTableSpaceStmt',
  'AlterTableSpaceOptionsStmt',
  'DropTableSpaceStmt',
  'CreateFdwStmt',
  'AlterFdwStmt',
  'CreateForeignServerStmt',
  'AlterForeignServerStmt',
  'CreateUserMappingStmt',
  'AlterUserMappingStmt',
  'DropUserMappingStmt',
  'CreateTransformStmt',
  'SecLabelStmt',
  'CreatePLangStmt',
  'AlterObjectDependsStmt',
  'CompositeTypeStmt',
  'CreateRangeStmt',
])

const BENIGN_ALTER_TABLE_SUBTYPES = new Set([
  'AT_EnableRowSecurity',
  'AT_DisableRowSecurity',
  'AT_ForceRowSecurity',
  'AT_NoForceRowSecurity',
  'AT_ChangeOwner',
  'AT_ClusterOn',
  'AT_DropCluster',
  'AT_SetStatistics',
  'AT_SetOptions',
  'AT_ResetOptions',
  'AT_SetStorage',
  'AT_SetTableSpace',
  'AT_ReplicaIdentity',
  'AT_ValidateConstraint',
  'AT_AlterConstraint',
  'AT_EnableTrig',
  'AT_DisableTrig',
  'AT_EnableTrigAll',
  'AT_DisableTrigAll',
  'AT_EnableTrigUser',
  'AT_DisableTrigUser',
  'AT_SetLogged',
  'AT_SetUnLogged',
])

const applyStatement = (
  schema: MutableSchema,
  raw: PgRawStmt,
  sql: string,
  sourceBuf: Buffer,
  sourcePath: string | undefined,
  baseLineOffset: number,
  unparsed: UnparsedStatement[],
  implicitFkRefs: Set<string>,
): void => {
  const entries = Object.entries(raw.stmt)
  const first = entries[0]
  if (!first) return
  const [stmtKind, payload] = first

  if (BENIGN_STATEMENTS.has(stmtKind)) return

  const stmtStartByte = raw.stmt_location ?? 0
  const stmtEndByte =
    raw.stmt_len !== undefined
      ? Math.min(sourceBuf.length, stmtStartByte + raw.stmt_len)
      : sourceBuf.length
  const stmtCtx: StmtContext = {
    raw,
    sql,
    sourceBuf,
    stmtStartByte,
    stmtEndByte,
    sourcePath,
    baseLineOffset,
    unparsed,
  }

  switch (stmtKind) {
    case 'CreateStmt': {
      const s = payload as PgCreateStmt
      const tableName = rangeVarName(s.relation)
      if (!tableName) return
      const table: MutableTable = {
        name: tableName,
        comment: null,
        columns: {},
        indexes: {},
        constraints: {},
      }
      for (const elt of s.tableElts ?? []) {
        if (elt.ColumnDef)
          applyColumnDef(schema, table, elt.ColumnDef, implicitFkRefs, stmtCtx)
        else if (elt.Constraint)
          applyTableConstraint(
            schema,
            table,
            elt.Constraint,
            implicitFkRefs,
            stmtCtx,
          )
      }
      schema.tables[tableName] = table
      return
    }

    case 'AlterTableStmt': {
      const s = payload as PgAlterTableStmt
      const tableName = rangeVarName(s.relation)
      const table = schema.tables[tableName]
      if (!table) return

      for (const wrapper of s.cmds ?? []) {
        const cmd = wrapper.AlterTableCmd
        if (!cmd?.subtype) continue
        if (BENIGN_ALTER_TABLE_SUBTYPES.has(cmd.subtype)) continue

        switch (cmd.subtype) {
          case 'AT_AddColumn':
            if (cmd.def?.ColumnDef) {
              applyColumnDef(
                schema,
                table,
                cmd.def.ColumnDef,
                implicitFkRefs,
                stmtCtx,
              )
            }
            break
          case 'AT_DropColumn':
            if (cmd.name) dropColumnFromTable(table, cmd.name)
            break
          case 'AT_SetNotNull': {
            const col = cmd.name ? table.columns[cmd.name] : undefined
            if (col && cmd.name)
              table.columns[cmd.name] = { ...col, notNull: true }
            break
          }
          case 'AT_DropNotNull': {
            const col = cmd.name ? table.columns[cmd.name] : undefined
            if (col && cmd.name)
              table.columns[cmd.name] = { ...col, notNull: false }
            break
          }
          case 'AT_ColumnDefault': {
            const col = cmd.name ? table.columns[cmd.name] : undefined
            if (col && cmd.name) {
              table.columns[cmd.name] = {
                ...col,
                default: resolveDefaultOrFallback(
                  cmd.def,
                  () =>
                    extractExprSliceAtMinLocation(
                      sourceBuf,
                      cmd.def,
                      stmtStartByte,
                      stmtEndByte,
                    ),
                  stmtCtx,
                ),
              }
            }
            break
          }
          case 'AT_DropExpression': {
            const col = cmd.name ? table.columns[cmd.name] : undefined
            if (col && cmd.name) {
              const { generated: _removed, ...rest } = col
              table.columns[cmd.name] = rest
            }
            break
          }
          case 'AT_AlterColumnType': {
            const col = cmd.name ? table.columns[cmd.name] : undefined
            const nextType = cmd.def?.ColumnDef?.typeName
            if (col && cmd.name && nextType) {
              table.columns[cmd.name] = {
                ...col,
                type: formatPgTypeName(nextType),
              }
            }
            break
          }
          case 'AT_AddIdentity': {
            const col = cmd.name ? table.columns[cmd.name] : undefined
            if (col && cmd.name)
              table.columns[cmd.name] = { ...col, notNull: true }
            break
          }
          case 'AT_AddConstraint':
            if (cmd.def?.Constraint) {
              applyTableConstraint(
                schema,
                table,
                cmd.def.Constraint,
                implicitFkRefs,
                stmtCtx,
              )
            }
            break
          case 'AT_DropConstraint':
            if (cmd.name) delete table.constraints[cmd.name]
            break
          default: {
            const { snippet, line } = extractSnippet(
              sourceBuf,
              sql,
              raw,
              baseLineOffset,
            )
            unparsed.push({
              kind: `AlterTableStmt:${cmd.subtype}`,
              impact: 'may-change-schema',
              reason: `Unsupported ALTER TABLE subcommand ${cmd.subtype}; table structure may be incomplete in the diagram`,
              snippet,
              sourcePath,
              line,
            })
          }
        }
      }
      return
    }

    case 'RenameStmt': {
      const s = payload as PgRenameStmt
      const tableName = rangeVarName(s.relation)
      if (
        s.renameType === 'OBJECT_COLUMN' &&
        tableName &&
        s.subname &&
        s.newname
      ) {
        const table = schema.tables[tableName]
        if (table) renameColumnInTable(schema, table, s.subname, s.newname)
      } else if (s.renameType === 'OBJECT_TABLE' && tableName && s.newname) {
        renameTableInSchema(schema, tableName, s.newname)
      }
      return
    }

    case 'IndexStmt': {
      const s = payload as PgIndexStmt
      const tableName = rangeVarName(s.relation)
      const table = schema.tables[tableName]
      if (!table) return
      const cols: string[] = []
      for (const wrapper of s.indexParams ?? []) {
        const el = wrapper.IndexElem
        if (el?.name) cols.push(el.name)
        else if (el?.expr) {
          const exprText = resolveExprOrFallback(
            el.expr,
            () =>
              extractExprSliceAtMinLocation(
                sourceBuf,
                el.expr,
                stmtStartByte,
                stmtEndByte,
              ),
            'Index:Expr',
            stmtCtx,
          )
          if (exprText) cols.push(exprText)
        }
      }
      let whereClause: string | undefined
      if (s.whereClause) {
        const pred = resolveExprOrFallback(
          s.whereClause,
          () => extractIndexWhereSlice(sourceBuf, stmtStartByte, stmtEndByte),
          'Index:WHERE',
          stmtCtx,
        )
        if (pred) whereClause = pred
      }
      const idxName = s.idxname || `${tableName}_${cols.join('_')}_idx`
      table.indexes[idxName] = {
        name: idxName,
        unique: Boolean(s.unique),
        columns: cols,
        type: s.accessMethod || 'btree',
        ...(whereClause !== undefined ? { where: whereClause } : {}),
      }
      return
    }

    case 'DropStmt': {
      const s = payload as PgDropStmt
      for (const obj of s.objects ?? []) {
        const items = (obj as PgListNode).List?.items
        const parts = extractStringList(items)
        const name = normalizeObjectName(parts)
        if (!name) continue

        if (s.removeType === 'OBJECT_TABLE') {
          delete schema.tables[name]
        } else if (s.removeType === 'OBJECT_INDEX') {
          for (const table of Object.values(schema.tables)) {
            delete table.indexes[name]
          }
        } else if (s.removeType === 'OBJECT_TYPE') {
          delete schema.enums[name]
        } else if (s.removeType === 'OBJECT_EXTENSION') {
          delete schema.extensions[name]
        }
      }
      return
    }

    case 'CreateEnumStmt': {
      const s = payload as PgCreateEnumStmt
      const name = normalizeObjectName(extractStringList(s.typeName))
      if (!name) return
      schema.enums[name] = {
        name,
        values: extractStringList(s.vals),
        comment: null,
      }
      return
    }

    case 'AlterEnumStmt': {
      const s = payload as PgAlterEnumStmt
      const name = normalizeObjectName(extractStringList(s.typeName))
      const existing = schema.enums[name]
      if (existing && s.newVal && !existing.values.includes(s.newVal)) {
        schema.enums[name] = {
          ...existing,
          values: [...existing.values, s.newVal],
        }
      }
      return
    }

    case 'CreateExtensionStmt': {
      const s = payload as PgCreateExtensionStmt
      if (s.extname) {
        schema.extensions[s.extname] = { name: s.extname }
      }
      return
    }

    case 'CommentStmt': {
      const s = payload as PgCommentStmt
      const comment = s.comment ?? null
      const items = (s.object as PgListNode | undefined)?.List?.items
      const parts = extractStringList(items)

      if (s.objtype === 'OBJECT_TABLE') {
        const tableName = normalizeObjectName(parts)
        const table = schema.tables[tableName]
        if (table) table.comment = comment
      } else if (s.objtype === 'OBJECT_COLUMN' && parts.length >= 2) {
        const colName = parts[parts.length - 1] ?? ''
        const tableName = normalizeObjectName(parts.slice(0, -1))
        const table = schema.tables[tableName]
        const col = table?.columns[colName]
        if (table && col) {
          table.columns[colName] = { ...col, comment }
        }
      } else if (s.objtype === 'OBJECT_TYPE') {
        const enumName = normalizeObjectName(parts)
        const existing = schema.enums[enumName]
        if (existing) {
          schema.enums[enumName] = { ...existing, comment }
        }
      }
      return
    }

    default: {
      const { snippet, line } = extractSnippet(
        sourceBuf,
        sql,
        raw,
        baseLineOffset,
      )
      if (NOT_IN_ERD_STATEMENTS.has(stmtKind)) {
        unparsed.push({
          kind: stmtKind,
          impact: 'not-in-erd',
          reason: `Statement type ${stmtKind} is not drawn in an ERD`,
          snippet,
          sourcePath,
          line,
        })
      } else if (stmtKind === 'DoStmt') {
        unparsed.push({
          kind: stmtKind,
          impact: 'may-change-schema',
          reason:
            'Anonymous DO block cannot be statically evaluated; tables, columns, or foreign keys may be missing from the diagram',
          snippet,
          sourcePath,
          line,
        })
      } else {
        unparsed.push({
          kind: stmtKind,
          impact: 'may-change-schema',
          reason: `Statement type ${stmtKind} is not followed by the static parser; tables, columns, or foreign keys may be missing from the diagram`,
          snippet,
          sourcePath,
          line,
        })
      }
    }
  }
}

export const parsePostgresSchema: FormatParser = async (
  input: string,
  options?: ParseOptions,
): Promise<ParseResult> => {
  const cleaned = stripPsqlMetaCommands(input)
  const rawChunks = splitSqlStatements(cleaned)
  const chunks = rawChunks.filter((chunk) => {
    const kw = leadingSqlKeyword(chunk.sql)
    return !NON_DDL_LEADING_KEYWORDS.has(kw)
  })
  const mutable = cloneToMutable(options?.baseSchema)
  const errors: ParseError[] = []
  const unparsed: UnparsedStatement[] = []
  const implicitFkRefs = new Set<string>()

  const parseChunkSingle = async (
    chunk: (typeof chunks)[number],
  ): Promise<void> => {
    if (chunk.sql.length > MAX_SINGLE_STMT_CHARS) {
      const kw = leadingSqlKeyword(chunk.sql) || 'OVERSIZED_STMT'
      unparsed.push({
        kind: kw,
        impact: 'may-change-schema',
        reason: `Skipped oversized statement (${chunk.sql.length} chars) to protect WASM parser heap; schema changes inside it were not applied`,
        snippet: `${chunk.sql.slice(0, 157)}...`,
        sourcePath: options?.sourcePath,
        line: chunk.startLine,
      })
      return
    }

    const pgQuery = await createPgQuery()
    let res: PgParseResponse
    try {
      res = pgQuery.parse(chunk.sql)
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'PostgreSQL WASM parser error'
      errors.push({
        code: 'SYNTAX_ERROR',
        message,
        sourcePath: options?.sourcePath,
        line: chunk.startLine,
      })
      unparsed.push({
        kind: 'SYNTAX_ERROR',
        impact: 'may-change-schema',
        reason: message,
        snippet:
          chunk.sql.length > 160 ? `${chunk.sql.slice(0, 157)}...` : chunk.sql,
        sourcePath: options?.sourcePath,
        line: chunk.startLine,
      })
      return
    }

    if (res.error) {
      const message = res.error.message ?? 'PostgreSQL syntax error'
      errors.push({
        code: 'SYNTAX_ERROR',
        message,
        sourcePath: options?.sourcePath,
        line: chunk.startLine,
      })
      unparsed.push({
        kind: 'SYNTAX_ERROR',
        impact: 'may-change-schema',
        reason: message,
        snippet:
          chunk.sql.length > 160 ? `${chunk.sql.slice(0, 157)}...` : chunk.sql,
        sourcePath: options?.sourcePath,
        line: chunk.startLine,
      })
      return
    }

    const singleBuf = Buffer.from(chunk.sql, 'utf8')
    for (const stmt of res.parse_tree?.stmts ?? []) {
      applyStatement(
        mutable,
        stmt,
        chunk.sql,
        singleBuf,
        options?.sourcePath,
        chunk.startLine - 1,
        unparsed,
        implicitFkRefs,
      )
    }
  }

  // Group statements into bounded batches to keep pg-query-emscripten's WASM
  // MemoryContext fresh and fast even on 300+ table dumps.
  let idx = 0
  while (idx < chunks.length) {
    const batch: (typeof chunks)[number][] = []
    let batchChars = 0

    while (idx < chunks.length && batch.length < MAX_BATCH_STATEMENTS) {
      const next = chunks[idx]
      if (!next) break
      if (batch.length > 0 && batchChars + next.sql.length > MAX_BATCH_CHARS) {
        break
      }
      batch.push(next)
      batchChars += next.sql.length + 1
      idx += 1
    }

    if (
      batch.length === 1 &&
      (batch[0]?.sql.length ?? 0) > MAX_SINGLE_STMT_CHARS
    ) {
      await parseChunkSingle(batch[0]!)
      continue
    }

    const joined = batch.map((c) => c.sql).join('\n')
    const pgQuery = await createPgQuery()
    let batchRes: PgParseResponse | null = null
    try {
      const candidate = pgQuery.parse(joined)
      if (!candidate.error && candidate.parse_tree?.stmts) {
        batchRes = candidate
      }
    } catch {
      batchRes = null
    }

    if (batchRes?.parse_tree?.stmts) {
      const firstLine = batch[0]?.startLine ?? 1
      const joinedBuf = Buffer.from(joined, 'utf8')
      for (const stmt of batchRes.parse_tree.stmts) {
        applyStatement(
          mutable,
          stmt,
          joined,
          joinedBuf,
          options?.sourcePath,
          firstLine - 1,
          unparsed,
          implicitFkRefs,
        )
      }
    } else {
      for (const chunk of batch) {
        await parseChunkSingle(chunk)
      }
    }
  }

  resolveImplicitFkTargets(mutable, implicitFkRefs)

  return {
    schema: freezeSchema(mutable),
    errors,
    unparsed,
  }
}

export type MigrationFile = {
  readonly path: string
  readonly sql: string
}

export const parsePostgresMigrations = async (
  files: readonly MigrationFile[],
): Promise<ParseResult> => {
  let schema: Schema = { tables: {}, enums: {}, extensions: {} }
  const errors: ParseError[] = []
  const unparsed: UnparsedStatement[] = []

  for (const file of files) {
    const res = await parsePostgresSchema(file.sql, {
      sourcePath: file.path,
      baseSchema: schema,
    })
    schema = res.schema
    errors.push(...res.errors)
    unparsed.push(...res.unparsed)
  }

  return { schema, errors, unparsed }
}
