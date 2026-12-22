import { stringify } from 'yaml'
import type { Schema } from '../ir/types.ts'
import type { DeparseResult, SchemaDeparser } from './types.ts'

export const deparseYaml: SchemaDeparser = (schema: Schema): DeparseResult => {
  const orderedTables: Record<string, unknown> = {}
  for (const name of Object.keys(schema.tables).sort()) {
    const t = schema.tables[name]
    if (!t) continue
    orderedTables[name] = {
      ...(t.comment !== null ? { comment: t.comment } : {}),
      columns: Object.values(t.columns).map((c) => ({
        name: c.name,
        type: c.type,
        notNull: c.notNull,
        ...(c.default !== null ? { default: c.default } : {}),
        ...(c.generated !== undefined ? { generated: c.generated } : {}),
        ...(c.check !== null ? { check: c.check } : {}),
        ...(c.comment !== null ? { comment: c.comment } : {}),
      })),
      ...(Object.keys(t.constraints).length > 0
        ? {
            constraints: Object.keys(t.constraints)
              .sort()
              .map((k) => t.constraints[k]),
          }
        : {}),
      ...(Object.keys(t.indexes).length > 0
        ? {
            indexes: Object.keys(t.indexes)
              .sort()
              .map((k) => t.indexes[k]),
          }
        : {}),
    }
  }

  const doc: Record<string, unknown> = {
    tables: orderedTables,
  }

  if (Object.keys(schema.enums).length > 0) {
    doc['enums'] = Object.fromEntries(
      Object.keys(schema.enums)
        .sort()
        .map((k) => [k, schema.enums[k]]),
    )
  }

  if (Object.keys(schema.extensions).length > 0) {
    doc['extensions'] = Object.keys(schema.extensions).sort()
  }

  return {
    ok: true,
    output: stringify(doc, { lineWidth: 100 }),
  }
}
