import { createEmptySchema, validateSchema } from '../../ir/validation.ts'
import type { FormatParser, ParseResult } from '../types.ts'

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
    schema: validated.value,
    errors: [],
    unparsed: [],
  }
}
