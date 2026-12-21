import type { DeparseResult, DeparseTarget, SchemaDeparser } from './types.ts'
import type { Schema } from '../ir/types.ts'

export * from './types.ts'

/** Clean-room PostgreSQL DDL deparser entry point (implemented in Milestone 1). */
export const deparsePostgreSQL: SchemaDeparser = (): DeparseResult => ({
  ok: false,
  error: 'PostgreSQL deparser is scheduled for Milestone 1 implementation.',
})

/** Clean-room MySQL DDL deparser entry point (implemented in Milestone 1). */
export const deparseMySQL: SchemaDeparser = (): DeparseResult => ({
  ok: false,
  error: 'MySQL deparser is scheduled for Milestone 1 implementation.',
})

/** Clean-room YAML deparser entry point (implemented in Milestone 1). */
export const deparseYaml: SchemaDeparser = (): DeparseResult => ({
  ok: false,
  error: 'YAML deparser is scheduled for Milestone 1 implementation.',
})

export const deparseSchema = (
  schema: Schema,
  target: DeparseTarget,
): DeparseResult => {
  switch (target) {
    case 'postgresql':
      return deparsePostgreSQL(schema)
    case 'mysql':
      return deparseMySQL(schema)
    case 'yaml':
      return deparseYaml(schema)
  }
}
