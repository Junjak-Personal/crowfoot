export type ForeignKeyAction =
  | 'CASCADE'
  | 'RESTRICT'
  | 'SET_NULL'
  | 'SET_DEFAULT'
  | 'NO_ACTION'

export type Column = {
  readonly name: string
  readonly type: string
  readonly default: string | number | boolean | null
  readonly check: string | null
  readonly generated?: string
  readonly notNull: boolean
  readonly comment: string | null
}

export type PrimaryKey = {
  readonly type: 'PRIMARY KEY'
  readonly name: string
  readonly columnNames: readonly string[]
}

export type ForeignKey = {
  readonly type: 'FOREIGN KEY'
  readonly name: string
  readonly columnNames: readonly string[]
  readonly targetTableName: string
  readonly targetColumnNames: readonly string[]
  readonly updateConstraint: ForeignKeyAction
  readonly deleteConstraint: ForeignKeyAction
}

export type UniqueConstraint = {
  readonly type: 'UNIQUE'
  readonly name: string
  readonly columnNames: readonly string[]
}

export type CheckConstraint = {
  readonly type: 'CHECK'
  readonly name: string
  readonly detail: string
}

export type ExcludeConstraint = {
  readonly type: 'EXCLUDE'
  readonly name: string
  readonly detail: string
}

export type Constraint =
  | PrimaryKey
  | ForeignKey
  | UniqueConstraint
  | CheckConstraint
  | ExcludeConstraint

export type Index = {
  readonly name: string
  readonly unique: boolean
  readonly columns: readonly string[]
  readonly type: string
  readonly where?: string
}

export type Table = {
  readonly name: string
  readonly columns: Readonly<Record<string, Column>>
  readonly comment: string | null
  readonly indexes: Readonly<Record<string, Index>>
  readonly constraints: Readonly<Record<string, Constraint>>
}

export type EnumType = {
  readonly name: string
  readonly values: readonly string[]
  readonly comment: string | null
}

export type Extension = {
  readonly name: string
}

export type SchemaSource = {
  readonly path: string
  readonly sha256: string
}

export type SchemaMeta = {
  readonly sources: readonly SchemaSource[]
  readonly crowfootVersion: string
  readonly builtAt: string
  /** Optional sidecar/diff JSON files emitted alongside `schema.json`. */
  readonly files?: readonly string[]
}

export type UnparsedStatementImpact = 'not-in-erd' | 'may-change-schema'

export type UnparsedStatement = {
  readonly kind: string
  readonly impact: UnparsedStatementImpact
  readonly reason: string
  readonly snippet: string
  readonly sourcePath?: string
  readonly line?: number
}

export type Schema = {
  readonly tables: Readonly<Record<string, Table>>
  readonly enums: Readonly<Record<string, EnumType>>
  readonly extensions: Readonly<Record<string, Extension>>
  readonly meta?: SchemaMeta
}

export type Cardinality = 'ONE_TO_ONE' | 'ONE_TO_MANY' | 'MANY_TO_ONE'

export type Relationship = {
  readonly id: string
  readonly name: string
  readonly sourceTable: string
  readonly sourceColumn: string
  readonly targetTable: string
  readonly targetColumn: string
  readonly cardinality: Cardinality
}

export const extractRelationships = (schema: Schema): Relationship[] => {
  const relationships: Relationship[] = []

  for (const table of Object.values(schema.tables)) {
    const uniqueSingleCols = new Set<string>()
    for (const c of Object.values(table.constraints)) {
      if (
        (c.type === 'PRIMARY KEY' || c.type === 'UNIQUE') &&
        c.columnNames.length === 1 &&
        c.columnNames[0]
      ) {
        uniqueSingleCols.add(c.columnNames[0])
      }
    }

    for (const c of Object.values(table.constraints)) {
      if (c.type !== 'FOREIGN KEY') continue
      const sourceCol = c.targetColumnNames[0]
      const targetCol = c.columnNames[0]
      if (!sourceCol || !targetCol) continue

      relationships.push({
        id: `${c.targetTableName}.${sourceCol}->${table.name}.${targetCol}`,
        name: c.name,
        sourceTable: c.targetTableName,
        sourceColumn: sourceCol,
        targetTable: table.name,
        targetColumn: targetCol,
        cardinality: uniqueSingleCols.has(targetCol)
          ? 'ONE_TO_ONE'
          : 'ONE_TO_MANY',
      })
    }
  }

  return relationships
}
