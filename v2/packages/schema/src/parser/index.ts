import { parseJsonSchema } from './json/index.ts'
import { parsePostgresSchema } from './postgres/index.ts'
import { parseTblsSchema } from './tbls/index.ts'
import type { InputFormat, ParseOptions, ParseResult } from './types.ts'

export * from './json/index.ts'
export * from './postgres/index.ts'
export * from './tbls/index.ts'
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
