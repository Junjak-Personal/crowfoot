import type { Schema } from '../ir/types.ts'
import { deparseMySQL } from './mysql.ts'
import { deparsePostgreSQL } from './postgresql.ts'
import type { DeparseResult, DeparseTarget } from './types.ts'
import { deparseYaml } from './yaml.ts'

export * from './mysql.ts'
export * from './postgresql.ts'
export * from './types.ts'
export * from './yaml.ts'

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
