import { createEmptySchema } from '../ir/validation.ts'
import type { FormatParser, ParseResult } from './types.ts'

/** Clean-room PostgreSQL DDL parser entry point (implemented in Milestone 1). */
export const parsePostgresSchema: FormatParser = async (
  _input,
  options,
): Promise<ParseResult> => ({
  schema: options?.baseSchema ?? createEmptySchema(),
  errors: [
    {
      code: 'NOT_IMPLEMENTED',
      message: 'PostgreSQL parser is scheduled for Milestone 1 implementation.',
      sourcePath: options?.sourcePath,
    },
  ],
  unparsed: [],
})
