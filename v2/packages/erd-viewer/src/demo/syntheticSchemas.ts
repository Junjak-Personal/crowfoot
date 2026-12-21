import {
  type Column,
  type Constraint,
  diffSchemas,
  estimateTableHeight,
  type GroupsDocument,
  type Index,
  type LayoutDocument,
  type MemosDocument,
  type Schema,
  type SchemaDiffDocument,
  TINT_COLOR_KEYS,
  type Table,
  type TintColorKey,
} from '@crowfoot-v2/schema'

export type ViewerPresetId = '300' | '150' | '30-auto'

export type ViewerFixtureBundle = {
  readonly id: ViewerPresetId
  readonly label: string
  readonly schema: Schema
  readonly diff: SchemaDiffDocument
  readonly layout?: LayoutDocument
  readonly groups: GroupsDocument
  readonly memos: MemosDocument
}

type PresetConfig = {
  readonly label: string
  readonly tableCount: number
  readonly groupCount: number
  readonly hubCount: number
  readonly targetRelations: number
  readonly orphanCount: number
  readonly pinned: boolean
  readonly seed: number
}

const PRESET_CONFIGS: Readonly<Record<ViewerPresetId, PresetConfig>> = {
  '300': {
    label: '300 tables · Diff',
    tableCount: 300,
    groupCount: 25,
    hubCount: 5,
    targetRelations: 490,
    orphanCount: 8,
    pinned: true,
    seed: 20261222,
  },
  '150': {
    label: '150 tables · Diff',
    tableCount: 150,
    groupCount: 12,
    hubCount: 3,
    targetRelations: 240,
    orphanCount: 5,
    pinned: true,
    seed: 20261221,
  },
  '30-auto': {
    label: '30 tables · ELK Auto',
    tableCount: 30,
    groupCount: 4,
    hubCount: 2,
    targetRelations: 34,
    orphanCount: 4,
    pinned: false,
    seed: 20261223,
  },
}

const DOMAINS = [
  'auth',
  'org',
  'billing',
  'document',
  'workflow',
  'audit',
  'catalog',
  'inventory',
  'shipment',
  'notification',
  'analytics',
  'integration',
  'compliance',
  'emission',
  'facility',
  'supplier',
  'reporting',
  'approval',
  'scheduler',
  'storage',
  'webhook',
  'template',
  'telemetry',
  'identity',
  'archive',
] as const

const COL_TYPES = [
  'uuid',
  'bigint',
  'varchar(120)',
  'text',
  'timestamptz',
  'boolean',
  'numeric(18,4)',
  'jsonb',
  'integer',
  'date',
] as const

const FIELD_NAMES = [
  'code',
  'name',
  'status',
  'category',
  'description',
  'amount',
  'currency',
  'metadata',
  'version',
  'external_ref',
  'effective_from',
  'effective_to',
  'created_at',
  'updated_at',
] as const

const createPrng = (seed: number): (() => number) => {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const cloneTable = (
  table: Table,
): {
  name: string
  comment: string | null
  columns: Record<string, Column>
  indexes: Record<string, Index>
  constraints: Record<string, Constraint>
} => ({
  name: table.name,
  comment: table.comment,
  columns: { ...table.columns },
  indexes: { ...table.indexes },
  constraints: { ...table.constraints },
})

/**
 * Generates deterministic IR baseline + current `Schema` pair and computes a
 * real `SchemaDiffDocument` via `@crowfoot-v2/schema`'s `diffSchemas`.
 */
export const createViewerFixture = (
  presetId: ViewerPresetId,
): ViewerFixtureBundle => {
  const cfg = PRESET_CONFIGS[presetId]
  const rand = createPrng(cfg.seed)

  const tableNames: string[] = []
  const groupAssignments: string[][] = Array.from(
    { length: cfg.groupCount },
    () => [],
  )
  const connectedBudget = cfg.tableCount - cfg.orphanCount

  for (let i = 0; i < cfg.tableCount; i++) {
    const isOrphan = i >= connectedBudget
    const groupIdx = i % cfg.groupCount
    const domain = DOMAINS[groupIdx % DOMAINS.length] ?? 'core'
    const isHub = i < cfg.hubCount
    const name = isOrphan
      ? `standalone_log_${String(i - connectedBudget + 1).padStart(2, '0')}`
      : isHub
        ? `${domain}_hub_${i + 1}`
        : `${domain}_entity_${String(i + 1).padStart(3, '0')}`
    tableNames.push(name)
    if (!isOrphan) {
      groupAssignments[groupIdx]?.push(name)
    }
  }

  const mutableTables = new Map<
    string,
    {
      name: string
      comment: string | null
      columns: Record<string, Column>
      indexes: Record<string, Index>
      constraints: Record<string, Constraint>
    }
  >()

  for (let i = 0; i < tableNames.length; i++) {
    const name = tableNames[i]
    if (!name) continue
    const domain = DOMAINS[(i % cfg.groupCount) % DOMAINS.length] ?? 'core'
    const colCount = 9 + Math.floor(rand() * 6)
    const columns: Record<string, Column> = {
      id: {
        name: 'id',
        type: 'uuid',
        default: 'gen_random_uuid()',
        check: null,
        notNull: true,
        comment: 'Primary identifier',
      },
    }

    for (let c = 1; c < colCount; c++) {
      const colName = FIELD_NAMES[(c - 1) % FIELD_NAMES.length] ?? `col_${c}`
      const colType = COL_TYPES[Math.floor(rand() * COL_TYPES.length)] ?? 'text'
      columns[colName] = {
        name: colName,
        type: colType,
        default:
          colName === 'status' ? "'active'" : colName === 'version' ? 1 : null,
        check: colName === 'amount' ? 'amount >= 0' : null,
        notNull: rand() > 0.35,
        comment: colName === 'status' ? 'Lifecycle state' : null,
      }
    }

    const constraints: Record<string, Constraint> = {
      [`${name}_pkey`]: {
        type: 'PRIMARY KEY',
        name: `${name}_pkey`,
        columnNames: ['id'],
      },
    }
    if (columns.code) {
      constraints[`${name}_code_key`] = {
        type: 'UNIQUE',
        name: `${name}_code_key`,
        columnNames: ['code'],
      }
    }
    if (columns.amount) {
      constraints[`${name}_amount_check`] = {
        type: 'CHECK',
        name: `${name}_amount_check`,
        detail: 'amount >= 0',
      }
    }

    const indexes: Record<string, Index> = {
      [`idx_${name}_status`]: {
        name: `idx_${name}_status`,
        unique: false,
        columns: columns.status ? ['status'] : ['id'],
        type: 'btree',
      },
    }

    mutableTables.set(name, {
      name,
      comment: `Managed ${domain} domain entity`,
      columns,
      indexes,
      constraints,
    })
  }

  // Wire FKs exclusively among non-orphan tables so orphans have 0 relations
  const seenPairs = new Set<string>()
  let relCount = 0

  const addFk = (sourceTable: string, targetTable: string): boolean => {
    if (sourceTable === targetTable) return false
    const pairKey = `${sourceTable}->${targetTable}`
    if (seenPairs.has(pairKey)) return false
    seenPairs.add(pairKey)

    const target = mutableTables.get(targetTable)
    if (!target) return false

    const fkColName = `${sourceTable}_id`
    if (!target.columns[fkColName]) {
      target.columns[fkColName] = {
        name: fkColName,
        type: 'uuid',
        default: null,
        check: null,
        notNull: true,
        comment: `References ${sourceTable}.id`,
      }
    }

    const fkName = `fk_${targetTable}_${sourceTable}`
    target.constraints[fkName] = {
      type: 'FOREIGN KEY',
      name: fkName,
      columnNames: [fkColName],
      targetTableName: sourceTable,
      targetColumnNames: ['id'],
      updateConstraint: 'NO_ACTION',
      deleteConstraint: 'CASCADE',
    }
    target.indexes[`idx_${targetTable}_${fkColName}`] = {
      name: `idx_${targetTable}_${fkColName}`,
      unique: false,
      columns: [fkColName],
      type: 'btree',
    }

    relCount += 1
    return true
  }

  const linksPerHub = presetId === '300' ? 30 : presetId === '150' ? 22 : 6
  for (let h = 0; h < cfg.hubCount; h++) {
    const hub = tableNames[h]
    if (!hub) continue
    for (let k = 0; k < linksPerHub && relCount < cfg.targetRelations; k++) {
      const targetIdx =
        cfg.hubCount +
        Math.floor(rand() * Math.max(1, connectedBudget - cfg.hubCount))
      const target = tableNames[targetIdx]
      if (target) addFk(hub, target)
    }
  }

  let guard = 0
  while (relCount < cfg.targetRelations && guard < cfg.targetRelations * 12) {
    guard += 1
    const srcIdx = Math.floor(rand() * connectedBudget)
    const sameGroup = rand() < 0.65
    let tgtIdx: number
    if (sameGroup) {
      const members = groupAssignments[srcIdx % cfg.groupCount] ?? []
      const pick = members[Math.floor(rand() * members.length)]
      tgtIdx = pick
        ? tableNames.indexOf(pick)
        : Math.floor(rand() * connectedBudget)
    } else {
      tgtIdx = Math.floor(rand() * connectedBudget)
    }
    if (tgtIdx < 0 || tgtIdx >= connectedBudget) continue
    const src = tableNames[srcIdx]
    const tgt = tableNames[tgtIdx]
    if (src && tgt) addFk(src, tgt)
  }

  // Construct baseline and current schemas so `diffSchemas` produces real diffs
  const baselineTables: Record<string, Table> = {}
  const currentTables: Record<string, Table> = {}

  const addedCount = Math.max(2, Math.round(cfg.tableCount * 0.03))
  const removedCount = Math.max(1, Math.round(cfg.tableCount * 0.02))
  const modifiedCount = Math.max(4, Math.round(cfg.tableCount * 0.07))

  const addedSet = new Set<string>()
  const removedSet = new Set<string>()
  const modifiedSet = new Set<string>()

  // Pick deterministic slices after hubs
  let cursor = cfg.hubCount + 1
  for (let i = 0; i < addedCount && cursor < connectedBudget; i++, cursor++) {
    const name = tableNames[cursor]
    if (name) addedSet.add(name)
  }
  for (let i = 0; i < removedCount && cursor < connectedBudget; i++, cursor++) {
    const name = tableNames[cursor]
    if (name) removedSet.add(name)
  }
  for (
    let i = 0;
    i < modifiedCount && cursor < connectedBudget;
    i++, cursor++
  ) {
    const name = tableNames[cursor]
    if (name) modifiedSet.add(name)
  }
  // Always mark the primary hub table modified so immediate inspection shows rich diffs
  if (tableNames[0]) modifiedSet.add(tableNames[0])

  for (const [name, table] of mutableTables) {
    if (addedSet.has(name)) {
      currentTables[name] = table
      continue
    }

    if (removedSet.has(name)) {
      baselineTables[name] = table
      continue
    }

    const baseCopy = cloneTable(table)
    const currCopy = cloneTable(table)

    if (modifiedSet.has(name)) {
      // Simulate real column type widening, added column, removed legacy column, and index addition
      if (currCopy.columns.version) {
        baseCopy.columns.version = {
          ...currCopy.columns.version,
          type: 'integer',
          notNull: false,
        }
        currCopy.columns.version = {
          ...currCopy.columns.version,
          type: 'bigint',
          notNull: true,
        }
      }

      baseCopy.columns.legacy_flag = {
        name: 'legacy_flag',
        type: 'boolean',
        default: false,
        check: null,
        notNull: false,
        comment: 'Deprecated in v2',
      }

      currCopy.columns.audit_trace_id = {
        name: 'audit_trace_id',
        type: 'uuid',
        default: null,
        check: null,
        notNull: false,
        comment: 'Distributed trace correlation id',
      }

      currCopy.indexes[`idx_${name}_audit_trace`] = {
        name: `idx_${name}_audit_trace`,
        unique: false,
        columns: ['audit_trace_id'],
        type: 'btree',
      }
    }

    baselineTables[name] = baseCopy
    currentTables[name] = currCopy
  }

  const baselineSchema: Schema = {
    tables: baselineTables,
    enums: {},
    extensions: { pgcrypto: { name: 'pgcrypto' } },
    meta: {
      sources: [
        { path: 'baseline/schema.sql', sha256: 'baseline-fixture-sha' },
      ],
      crowfootVersion: '2.0.0-alpha.0',
      builtAt: '2026-12-21T00:00:00Z',
    },
  }

  const currentSchema: Schema = {
    tables: currentTables,
    enums: {},
    extensions: { pgcrypto: { name: 'pgcrypto' } },
    meta: {
      sources: [{ path: 'current/schema.sql', sha256: 'current-fixture-sha' }],
      crowfootVersion: '2.0.0-alpha.0',
      builtAt: '2026-12-21T00:00:00Z',
    },
  }

  const diff = diffSchemas(baselineSchema, currentSchema)

  const groups: GroupsDocument = groupAssignments.map((members, g) => {
    const domain = DOMAINS[g % DOMAINS.length] ?? `domain_${g}`
    const color: TintColorKey =
      TINT_COLOR_KEYS[g % TINT_COLOR_KEYS.length] ?? 'sky'
    return {
      id: `grp_${domain}_${g}`,
      name: `${domain.toUpperCase()} (${members.length})`,
      tableNames: members,
      color,
    }
  })

  // Deterministic macro-grid pinned coordinates for 150 / 300 presets (covers ALL tables incl. removed ghost tables)
  let layout: LayoutDocument | undefined
  if (cfg.pinned) {
    const entries: Record<
      string,
      { x: number; y: number; color?: TintColorKey }
    > = {}
    const groupsPerRow = presetId === '300' ? 5 : 4
    const groupBlockW = 1520
    const groupBlockH = 1660
    const colSpacingX = 340
    const rowGapY = 44

    for (let g = 0; g < groups.length; g++) {
      const group = groups[g]
      if (!group) continue
      const gridCol = g % groupsPerRow
      const gridRow = Math.floor(g / groupsPerRow)
      const originX = gridCol * groupBlockW
      const originY = gridRow * groupBlockH
      const innerCols = Math.min(
        4,
        Math.max(2, Math.ceil(Math.sqrt(group.tableNames.length))),
      )
      const colHeights = Array.from({ length: innerCols }, () => 0)

      for (const tName of group.tableNames) {
        let shortest = 0
        for (let c = 1; c < innerCols; c++) {
          if ((colHeights[c] ?? 0) < (colHeights[shortest] ?? 0)) shortest = c
        }
        const tbl = currentTables[tName] ?? baselineTables[tName]
        const colLen = tbl ? Object.keys(tbl.columns).length + 1 : 10
        entries[tName] = {
          x: originX + shortest * colSpacingX,
          y: originY + (colHeights[shortest] ?? 0),
          color: rand() < 0.25 ? group.color : undefined,
        }
        colHeights[shortest] =
          (colHeights[shortest] ?? 0) + estimateTableHeight(colLen) + rowGapY
      }
    }

    // Place orphan tables cleanly in flat world coordinates on the right flank
    const orphanOriginX = groupsPerRow * groupBlockW + 140
    const orphanHeights = [0, 0]
    for (let i = connectedBudget; i < tableNames.length; i++) {
      const tName = tableNames[i]
      if (!tName) continue
      const colIdx = (orphanHeights[0] ?? 0) <= (orphanHeights[1] ?? 0) ? 0 : 1
      const tbl = currentTables[tName] ?? baselineTables[tName]
      const colLen = tbl ? Object.keys(tbl.columns).length : 10
      entries[tName] = {
        x: orphanOriginX + colIdx * colSpacingX,
        y: orphanHeights[colIdx] ?? 0,
      }
      orphanHeights[colIdx] =
        (orphanHeights[colIdx] ?? 0) + estimateTableHeight(colLen) + rowGapY
    }

    layout = entries
  }

  const memos: MemosDocument = [
    {
      id: 'memo-v2-viewer',
      text: `crowfoot v2.0 Clean-room Viewer (${cfg.label})\n\n• Canvas2D engine + thin React 19 shell\n• useSyncExternalStore slice subscriptions (0 idle re-renders)\n• ELK Web Worker Tidy Up + Pin-Skip on saved layout\n• Real diffSchemas() Diff (Off / Overlay / Changed Only)`,
      x: 0,
      y: -310,
      width: 680,
      height: 210,
      fontSize: 16,
      color: 'gold',
    },
  ]

  return {
    id: presetId,
    label: cfg.label,
    schema: currentSchema,
    diff,
    layout,
    groups,
    memos,
  }
}
