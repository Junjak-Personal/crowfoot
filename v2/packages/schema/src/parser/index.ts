import { parseJsonSchema } from './json.ts'
import { parsePostgresSchema } from './postgres.ts'
import { parseTblsSchema } from './tbls.ts'
import type { InputFormat, ParseOptions, ParseResult } from './types.ts'

export * from './json.ts'
export * from './postgres.ts'
export * from './tbls.ts'
export * from './types.ts'

export const parseSchema = async (
  input: string,
  format: InputFormat,
  options?: ParseOptions,
): Promise<ParseResult> => {
  switch (format) {
    case 'json':
      return parseJsonSchema(input, options)
    case 'postgres':
      return parsePostgresSchema(input, options)
    case 'tbls':
      return parseTblsSchema(input, options)
  }
}
