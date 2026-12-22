import type { Schema } from '../../ir/types.ts'
import { createEmptySchema, validateSchema } from '../../ir/validation.ts'
import type { FormatParser, ParseResult } from '../types.ts'

const sanitizeStoredSourcePath = (rawPath: string): string => {
  const normalized = rawPath.replaceAll('\\', '/').trim()
  const segments = normalized.split('/').filter(Boolean)
  const isAbs =
    normalized.startsWith('/') ||
    /^[a-zA-Z]:\//.test(normalized) ||
    normalized.startsWith('//')
  if (isAbs || segments.includes('..')) {
    return segments[segments.length - 1] ?? normalized
  }
  const clean = segments.filter((s) => s !== '.').join('/')
  return clean || normalized
}

const sanitizeSchemaMeta = (schema: Schema): Schema => {
  if (!schema.meta) return schema
  return {
    ...schema,
    meta: {
      ...schema.meta,
      sources: schema.meta.sources.map((source) => ({
        ...source,
        path: sanitizeStoredSourcePath(source.path),
      })),
    },
  }
}

/**
 * Clean-room JSON schema loader supporting both v1 and v2 `schema.json` documents.
 */
export const parseJsonSchema: FormatParser = async (
  input: string,
  options,
): Promise<ParseResult> => {
  let parsed: unknown
  try {
    parsed = JSON.parse(input)
  } catch (error) {
    return {
      schema: createEmptySchema(),
      errors: [
        {
          code: 'INVALID_JSON',
          message:
            error instanceof Error ? error.message : 'Invalid JSON payload',
          sourcePath: options?.sourcePath,
        },
      ],
      unparsed: [],
    }
  }

  const validated = validateSchema(parsed)
  if (!validated.ok) {
    return {
      schema: createEmptySchema(),
      errors: validated.issues.map((message) => ({
        code: 'VALIDATION_ERROR',
        message,
        sourcePath: options?.sourcePath,
      })),
      unparsed: [],
    }
  }

  return {
    schema: sanitizeSchemaMeta(validated.value),
    errors: [],
    unparsed: [],
  }
}
