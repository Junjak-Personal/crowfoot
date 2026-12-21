import type { Schema, UnparsedStatement } from '../ir/types.ts'

export const INPUT_FORMATS = ['postgres', 'tbls', 'json'] as const

export type InputFormat = (typeof INPUT_FORMATS)[number]

export type ParseError = {
  readonly code:
    | 'INVALID_JSON'
    | 'VALIDATION_ERROR'
    | 'SYNTAX_ERROR'
    | 'NOT_IMPLEMENTED'
  readonly message: string
  readonly sourcePath?: string
  readonly line?: number
}

export type ParseOptions = {
  readonly sourcePath?: string
  /** Existing schema when replaying sequential migration files */
  readonly baseSchema?: Schema
}

export type ParseResult = {
  readonly schema: Schema
  readonly errors: readonly ParseError[]
  readonly unparsed: readonly UnparsedStatement[]
}

export type FormatParser = (
  input: string,
  options?: ParseOptions,
) => Promise<ParseResult>
