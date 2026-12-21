import { GEOMETRY_CONSTANTS } from '../geometry.ts'
import type {
  ErdColumn,
  ErdDiffState,
  ErdDocument,
  ErdGroup,
  ErdMemo,
  ErdRelation,
  ErdTable,
  TintColorKey,
} from '../types.ts'

export type SyntheticPreset = '150' | '300'

type PresetSpec = {
  readonly tableCount: number
  readonly groupCount: number
  readonly hubCount: number
  readonly targetRelationCount: number
  readonly seed: number
}

const PRESETS: Readonly<Record<SyntheticPreset, PresetSpec>> = {
  '150': {
    tableCount: 150,
    groupCount: 12,
    hubCount: 3,
    targetRelationCount: 250,
    seed: 20261221,
  },
  '300': {
    tableCount: 300,
    groupCount: 25,
    hubCount: 5,
    targetRelationCount: 500,
    seed: 20261222,
  },
}

const DOMAIN_NAMES = [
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

const GROUP_TINTS: readonly TintColorKey[] = [
  'sky',
  'teal',
  'green',
  'gold',
  'orange',
  'vermilion',
  'rose',
  'violet',
  'indigo',
  'steel',
]

const COLUMN_TYPES = [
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

const FIELD_SUFFIXES = [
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
  'deleted_at',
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

export const generateSyntheticErd = (preset: SyntheticPreset): ErdDocument => {
  const spec = PRESETS[preset]
  const rand = createPrng(spec.seed)

  const tableNames: string[] = []
  const groupAssignments: string[][] = Array.from(
    { length: spec.groupCount },
    () => [],
  )

  for (let i = 0; i < spec.tableCount; i++) {
    const groupIdx = i % spec.groupCount
    const domain = DOMAIN_NAMES[groupIdx % DOMAIN_NAMES.length] ?? 'core'
    const isHub = i < spec.hubCount
    const name = isHub
      ? `${domain}_hub_${i + 1}`
      : `${domain}_entity_${String(i + 1).padStart(3, '0')}`
    tableNames.push(name)
    groupAssignments[groupIdx]?.push(name)
  }

  // Deterministic columns per table (average ~12 columns => ~1,800 for 150, ~3,600 for 300)
  const columnsByTable = new Map<string, ErdColumn[]>()
  for (let i = 0; i < tableNames.length; i++) {
    const name = tableNames[i]
    if (!name) continue
    const colCount = 9 + Math.floor(rand() * 7) // 9..15, avg 12
    const cols: ErdColumn[] = [
      {
        name: 'id',
        type: 'uuid',
        notNull: true,
        isPrimaryKey: true,
        isForeignKey: false,
        defaultValue: null,
        comment: 'Primary key',
      },
    ]

    for (let c = 1; c < colCount; c++) {
      const suffix =
        FIELD_SUFFIXES[(c - 1) % FIELD_SUFFIXES.length] ?? `col_${c}`
      const colType =
        COLUMN_TYPES[Math.floor(rand() * COLUMN_TYPES.length)] ?? 'text'
      cols.push({
        name: c <= FIELD_SUFFIXES.length ? suffix : `${suffix}_${c}`,
        type: colType,
        notNull: rand() > 0.35,
        isPrimaryKey: false,
        isForeignKey: false,
        defaultValue: null,
        comment: null,
      })
    }
    columnsByTable.set(name, cols)
  }

  // Generate relations: heavy fan-out from hub tables + intra-group + cross-group FKs
  const relations: ErdRelation[] = []
  const seenPairs = new Set<string>()
  const fkColumnsByTable = new Map<string, Set<string>>()

  const addRelation = (
    sourceTable: string,
    targetTable: string,
    index: number,
  ): boolean => {
    if (sourceTable === targetTable) return false
    const pairKey = `${sourceTable}->${targetTable}`
    if (seenPairs.has(pairKey)) return false
    seenPairs.add(pairKey)

    const targetCols = columnsByTable.get(targetTable)
    if (!targetCols) return false

    const fkName = `${sourceTable}_id`
    let existingCol = targetCols.find((col) => col.name === fkName)
    if (!existingCol) {
      const insertAt = Math.min(2, targetCols.length)
      const fkCol: ErdColumn = {
        name: fkName,
        type: 'uuid',
        notNull: true,
        isPrimaryKey: false,
        isForeignKey: true,
        defaultValue: null,
        comment: `FK to ${sourceTable}.id`,
      }
      targetCols.splice(insertAt, 0, fkCol)
      existingCol = fkCol
    }

    let fkSet = fkColumnsByTable.get(targetTable)
    if (!fkSet) {
      fkSet = new Set()
      fkColumnsByTable.set(targetTable, fkSet)
    }
    fkSet.add(existingCol.name)

    const diffRoll = rand()
    const relDiff =
      diffRoll < 0.05
        ? ({ kind: 'added' } as const)
        : diffRoll < 0.08
          ? ({ kind: 'removed' } as const)
          : undefined

    relations.push({
      id: `fk_${index}_${sourceTable}_${targetTable}`,
      sourceTable,
      sourceColumn: 'id',
      targetTable,
      targetColumn: existingCol.name,
      cardinality: rand() < 0.12 ? 'ONE_TO_ONE' : 'ONE_TO_MANY',
      diff: relDiff,
    })
    return true
  }

  let relIdx = 0
  // Hub fan-out: each hub connects to 20~35 tables to simulate realistic Core/DMS ERD hubs
  const linksPerHub = preset === '300' ? 32 : 24
  for (let h = 0; h < spec.hubCount; h++) {
    const hubName = tableNames[h]
    if (!hubName) continue
    for (
      let k = 0;
      k < linksPerHub && relations.length < spec.targetRelationCount;
      k++
    ) {
      const targetIdx =
        spec.hubCount + Math.floor(rand() * (spec.tableCount - spec.hubCount))
      const targetName = tableNames[targetIdx]
      if (targetName && addRelation(hubName, targetName, relIdx)) {
        relIdx += 1
      }
    }
  }

  // Remaining intra-group & cross-group relations
  let guard = 0
  while (
    relations.length < spec.targetRelationCount &&
    guard < spec.targetRelationCount * 10
  ) {
    guard += 1
    const srcIdx = Math.floor(rand() * spec.tableCount)
    const sameGroup = rand() < 0.65
    let tgtIdx: number
    if (sameGroup) {
      const groupMembers = groupAssignments[srcIdx % spec.groupCount] ?? []
      const pick = groupMembers[Math.floor(rand() * groupMembers.length)]
      tgtIdx = pick
        ? tableNames.indexOf(pick)
        : Math.floor(rand() * spec.tableCount)
    } else {
      tgtIdx = Math.floor(rand() * spec.tableCount)
    }
    const srcName = tableNames[srcIdx]
    const tgtName = tableNames[tgtIdx]
    if (srcName && tgtName && addRelation(srcName, tgtName, relIdx)) {
      relIdx += 1
    }
  }

  // Pack groups onto a clean non-overlapping 2D macro grid
  const groupsPerRow = preset === '300' ? 5 : 4
  const groupBlockW = 1480
  const groupBlockH = 1620
  const colSpacingX = 330
  const rowGapY = 42

  const tables: ErdTable[] = []
  const groups: ErdGroup[] = []

  let tablesAdded = 0
  let tablesRemoved = 0
  let tablesModified = 0
  let columnsChanged = 0

  for (let g = 0; g < spec.groupCount; g++) {
    const memberNames = groupAssignments[g] ?? []
    const domain = DOMAIN_NAMES[g % DOMAIN_NAMES.length] ?? `domain_${g}`
    const tint = GROUP_TINTS[g % GROUP_TINTS.length] ?? 'sky'

    groups.push({
      id: `grp_${domain}_${g}`,
      name: `${domain.toUpperCase()} (${memberNames.length})`,
      tableNames: memberNames,
      color: tint,
    })

    const gridCol = g % groupsPerRow
    const gridRow = Math.floor(g / groupsPerRow)
    const originX = gridCol * groupBlockW
    const originY = gridRow * groupBlockH

    const innerCols = Math.min(
      4,
      Math.max(2, Math.ceil(Math.sqrt(memberNames.length))),
    )
    const colHeights = Array.from({ length: innerCols }, () => 0)

    for (const tableName of memberNames) {
      let shortest = 0
      for (let c = 1; c < innerCols; c++) {
        if ((colHeights[c] ?? 0) < (colHeights[shortest] ?? 0)) shortest = c
      }

      const rawCols = columnsByTable.get(tableName) ?? []
      const fkSet = fkColumnsByTable.get(tableName)

      // Deterministic sample diff distribution (~12% tables have diff)
      const diffRoll = rand()
      let tableDiff: ErdTable['diff']
      if (diffRoll < 0.04) {
        tableDiff = { kind: 'added' }
        tablesAdded += 1
      } else if (diffRoll < 0.07) {
        tableDiff = { kind: 'removed' }
        tablesRemoved += 1
      } else if (diffRoll < 0.14) {
        tableDiff = { kind: 'modified' }
        tablesModified += 1
      }

      const finalCols: ErdColumn[] = rawCols.map((col, idx) => {
        const isForeignKey = col.isForeignKey || Boolean(fkSet?.has(col.name))
        let colDiff = col.diff
        if (tableDiff?.kind === 'modified') {
          if (idx === rawCols.length - 1) {
            colDiff = { kind: 'added' }
            columnsChanged += 1
          } else if (idx === 2) {
            colDiff = {
              kind: 'modified',
              changes: [{ field: 'type', before: 'integer', after: col.type }],
            }
            columnsChanged += 1
          } else if (idx === 3 && rawCols.length > 5) {
            colDiff = { kind: 'removed' }
            columnsChanged += 1
          }
        }
        return {
          ...col,
          isForeignKey,
          diff: colDiff,
        }
      })

      const x = originX + shortest * colSpacingX
      const y = originY + (colHeights[shortest] ?? 0)
      const estHeight =
        GEOMETRY_CONSTANTS.HEADER_HEIGHT +
        finalCols.length * GEOMETRY_CONSTANTS.ROW_HEIGHT
      colHeights[shortest] = (colHeights[shortest] ?? 0) + estHeight + rowGapY

      tables.push({
        id: tableName,
        name: tableName,
        x,
        y,
        columns: finalCols,
        comment: `Synthetic ${domain} table`,
        color: rand() < 0.25 ? tint : undefined,
        diff: tableDiff,
      })
    }
  }

  let relationsAdded = 0
  let relationsRemoved = 0
  for (const rel of relations) {
    if (rel.diff?.kind === 'added') relationsAdded += 1
    else if (rel.diff?.kind === 'removed') relationsRemoved += 1
  }

  const memos: ErdMemo[] = [
    {
      id: 'memo-overview',
      text: `crowfoot v2.0 Canvas2D PoC (${spec.tableCount} tables · ${relations.length} FKs)\n\n• Zero React / Zero DOM measurement\n• STR R-tree viewport culling & hit-test\n• 3-tier LOD with zero-reflow counter-scaled labels\n• First-class Schema Diff (Off / Overlay / Changed Only)`,
      x: 0,
      y: -300,
      width: 680,
      height: 220,
      fontSize: 18,
      color: 'gold',
    },
  ]

  const diff: ErdDiffState = {
    mode: 'overlay',
    hasDiff: true,
    summary: {
      tablesAdded,
      tablesRemoved,
      tablesModified,
      columnsChanged,
      relationsAdded,
      relationsRemoved,
    },
  }

  return { tables, relations, groups, memos, diff }
}
