declare module 'pg-query-emscripten' {
  import type { PgParseResponse } from './astTypes.ts'

  export interface PgQueryEmscriptenInstance {
    readonly parse: (sql: string) => PgParseResponse
  }

  export default class PgQueryModule {
    constructor()
    // biome-ignore lint/suspicious/noThenProperty: Emscripten factory resolves via PromiseLike
    then<TResult1 = PgQueryEmscriptenInstance, TResult2 = never>(
      onfulfilled?:
        | ((
            value: PgQueryEmscriptenInstance,
          ) => TResult1 | PromiseLike<TResult1>)
        | null,
      onrejected?:
        | ((reason: unknown) => TResult2 | PromiseLike<TResult2>)
        | null,
    ): Promise<TResult1 | TResult2>
  }
}
