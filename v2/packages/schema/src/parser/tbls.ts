import { createEmptySchema } from '../ir/validation.ts'
import type { FormatParser, ParseResult } from './types.ts'

/** Clean-room tbls JSON parser entry point (implemented in Milestone 1). */
export const parseTblsSchema: FormatParser = async (
  _input,
  options,
): Promise<ParseResult> => ({
  schema: options?.baseSchema ?? createEmptySchema(),
  errors: [
    {
      code: 'NOT_IMPLEMENTED',
      message: 'tbls parser is scheduled for Milestone 1 implementation.',
      sourcePath: options?.sourcePath,
    },
  ],
  unparsed: [],
})
