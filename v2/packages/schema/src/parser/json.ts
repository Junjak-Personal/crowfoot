import { createEmptySchema, validateSchema } from '../ir/validation.ts'
import type { FormatParser, ParseResult } from './types.ts'

export const parseJsonSchema: FormatParser = async (
  input,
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
          message: error instanceof Error ? error.message : 'Invalid JSON payload',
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
