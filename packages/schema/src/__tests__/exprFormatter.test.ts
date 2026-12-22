import PgQueryModule from 'pg-query-emscripten'
import { describe, expect, it } from 'vitest'
import { deparseSchema } from '../deparser/index.ts'
import { diffSchemas } from '../diff/diffSchemas.ts'
import { validateSchema } from '../ir/validation.ts'
import { parsePostgresSchema } from '../parser/index.ts'
import { formatPgExprResult } from '../parser/postgres/exprFormatter.ts'

const stripLocations = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(stripLocations)
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k === 'location') continue
      out[k] = stripLocations(v)
    }
    return out
  }
  return value
}

const parseExprAst = async (exprSql: string): Promise<unknown> => {
  const pg = await new PgQueryModule()
  const res = pg.parse(`SELECT (${exprSql})`)
  if (res.error) {
    throw new Error(
      `Failed to parse expression \`${exprSql}\`: ${res.error.message}`,
    )
  }
  const stmt = res.parse_tree?.stmts?.[0]?.stmt as
    | { SelectStmt?: { targetList?: { ResTarget?: { val?: unknown } }[] } }
    | undefined
  return stripLocations(stmt?.SelectStmt?.targetList?.[0]?.ResTarget?.val)
}

const ROUND_TRIP_EXPRESSIONS: readonly {
  readonly label: string
  readonly expr: string
}[] = [
  // Issue #12 core cases
  { label: 'paren OR inside AND', expr: '((a > 0) OR (b > 0)) AND (c > 0)' },
  { label: 'paren add inside mul', expr: '((a + b) * c) > 0' },
  { label: 'ANY array', expr: 'a = ANY (ARRAY[1, 2])' },
  { label: 'ALL array', expr: 'a <> ALL (ARRAY[1, 2])' },
  { label: 'IS DISTINCT FROM', expr: 'a IS DISTINCT FROM b' },
  { label: 'IS NOT DISTINCT FROM', expr: 'a IS NOT DISTINCT FROM b' },
  {
    label: 'searched CASE',
    expr: 'CASE WHEN a IS NULL THEN true ELSE b > 0 END',
  },
  {
    label: 'simple CASE',
    expr: "CASE a WHEN 1 THEN 'one' WHEN 2 THEN 'two' ELSE 'other' END",
  },
  {
    label: 'CASE without ELSE',
    expr: "CASE WHEN a > 0 THEN 'pos' END",
  },

  // Precedence & right-hand associativity
  { label: 'right-grouped subtraction', expr: 'a - (b - c)' },
  { label: 'right-grouped sub+add', expr: 'a - (b + c)' },
  { label: 'left-grouped subtraction', expr: '(a - b) - c' },
  { label: 'right-grouped division', expr: 'a / (b / c)' },
  { label: 'right-grouped div*mul', expr: 'a / (b * c)' },
  { label: 'left-grouped mul/div', expr: '(a * b) / c' },
  { label: 'right-grouped modulo', expr: 'a % (b * c)' },
  { label: 'right-grouped power', expr: 'a ^ (b ^ c)' },
  { label: 'left-grouped power', expr: '(a ^ b) ^ c' },
  { label: 'right-grouped addition', expr: 'a + (b + c)' },
  { label: 'right-grouped multiplication', expr: 'a * (b * c)' },
  { label: 'unary minus over power', expr: '-(a ^ 2)' },
  { label: 'power of unary minus', expr: '(-a) ^ 2' },
  { label: 'cast of unary minus', expr: '(-a)::integer' },
  { label: 'cast of negative int', expr: '(-1)::integer' },
  { label: 'unary minus of cast', expr: '-(1::integer)' },
  { label: 'double unary minus', expr: '- -1' },
  { label: 'custom unary op in add', expr: '(~a) + b' },
  { label: 'custom unary op over add', expr: '~(a + b)' },
  { label: 'custom unary op over concat', expr: '~(a || b)' },
  { label: 'custom unary op in concat', expr: '(~a) || b' },
  { label: 'nested right AND', expr: 'a > 0 AND (b > 0 AND c > 0)' },
  { label: 'nested right OR', expr: 'a > 0 OR (b > 0 OR c > 0)' },
  { label: 'NOT simple', expr: 'NOT flag' },
  { label: 'NOT AND', expr: 'NOT (a > 0 AND b > 0)' },
  { label: 'NOT OR', expr: 'NOT (a > 0 OR b > 0)' },
  { label: 'NOT comparison', expr: 'NOT a = b' },
  { label: 'NOT IS NULL', expr: 'NOT a IS NULL' },
  { label: 'double NOT', expr: 'NOT NOT flag' },
  { label: 'eq with IS NULL rhs', expr: 'flag = (a IS NULL)' },
  { label: 'IS NULL on eq', expr: '(a = b) IS NULL' },
  { label: 'IS NULL on lhs of eq', expr: '(a IS NULL) = flag' },

  // A_Expr kinds
  { label: 'IN list', expr: 'a IN (1, 2, 3)' },
  { label: 'NOT IN list', expr: 'a NOT IN (1, 2, 3)' },
  { label: 'BETWEEN', expr: 'a BETWEEN 1 AND 10' },
  { label: 'NOT BETWEEN', expr: 'a NOT BETWEEN 1 AND 10' },
  { label: 'BETWEEN SYMMETRIC', expr: 'a BETWEEN SYMMETRIC 1 AND 10' },
  { label: 'NOT BETWEEN SYMMETRIC', expr: 'a NOT BETWEEN SYMMETRIC 1 AND 10' },
  { label: 'LIKE', expr: "s LIKE 'abc%'" },
  { label: 'NOT LIKE', expr: "s NOT LIKE 'abc%'" },
  { label: 'ILIKE', expr: "s ILIKE 'abc%'" },
  { label: 'NOT ILIKE', expr: "s NOT ILIKE 'abc%'" },
  { label: 'SIMILAR TO', expr: "s SIMILAR TO '(a|b)%'" },
  { label: 'NOT SIMILAR TO', expr: "s NOT SIMILAR TO '(a|b)%'" },
  { label: 'SIMILAR TO ESCAPE', expr: "s SIMILAR TO 'a#_%' ESCAPE '#'" },
  { label: 'NULLIF', expr: 'NULLIF(a, 0) > 0' },
  {
    label: 'schema-qualified OPERATOR',
    expr: 'a OPERATOR(pg_catalog.+) b > 0',
  },
  { label: 'jsonb operators', expr: "j @> '{}'::jsonb AND j ->> 'k' = 'v'" },
  { label: 'regex match', expr: "s ~ '^[a-z]+$' AND s !~* 'bad'" },

  // BooleanTest / NullTest / MinMax / Coalesce
  { label: 'IS TRUE', expr: 'flag IS TRUE' },
  { label: 'IS NOT TRUE', expr: 'flag IS NOT TRUE' },
  { label: 'IS FALSE', expr: 'flag IS FALSE' },
  { label: 'IS NOT FALSE', expr: 'flag IS NOT FALSE' },
  { label: 'IS UNKNOWN', expr: 'flag IS UNKNOWN' },
  { label: 'IS NOT UNKNOWN', expr: 'flag IS NOT UNKNOWN' },
  { label: 'COALESCE', expr: 'COALESCE(a, b, 0) > 0' },
  { label: 'GREATEST and LEAST', expr: 'GREATEST(a, b) >= LEAST(b, c)' },

  // Collation, array subscripts, slices, field indirection, rows
  { label: 'COLLATE', expr: 's COLLATE "C" > \'a\'' },
  { label: 'COLLATE inside cast', expr: '(s COLLATE "C")::text = \'a\'' },
  { label: 'cast inside COLLATE', expr: 's::text COLLATE "C" = \'a\'' },
  { label: 'array subscript', expr: 'arr[1] > 0' },
  { label: 'array slice', expr: 'arr[1:3] = ARRAY[1, 2, 3]' },
  { label: 'array open slices', expr: 'arr[1:] = arr[:3] AND arr[:] = arr' },
  { label: 'array nested subscript', expr: 'arr[1][2] > 0' },
  { label: 'cast then subscript', expr: "(s::text[])[1] = 'a'" },
  { label: 'func then subscript', expr: "(string_to_array(s, ','))[1] = 'a'" },
  { label: 'array literal subscript', expr: '(ARRAY[1, 2])[1] = 1' },
  {
    label: 'empty and nested array',
    expr: 'arr <> ARRAY[]::integer[] AND ARRAY[ARRAY[1, 2], ARRAY[3, 4]] IS NOT NULL',
  },
  { label: 'subscript then cast', expr: "arr[1]::text = '1'" },
  { label: 'ROW field indirection', expr: '(ROW(a, b)).a > 0' },
  { label: 'implicit row comparison', expr: '(a, b) = (1, 2)' },

  // Functions: DISTINCT, FILTER, ORDER BY, VARIADIC, named args, SQL syntax
  { label: 'func DISTINCT', expr: 'count(DISTINCT a) > 0' },
  { label: 'func star FILTER', expr: 'count(*) FILTER (WHERE a > 0) > 0' },
  {
    label: 'func ORDER BY',
    expr: "string_agg(s, ',' ORDER BY s DESC NULLS LAST) <> ''",
  },
  { label: 'func named args', expr: 'my_fn(x => a, y => b) > 0' },
  { label: 'func VARIADIC', expr: 'my_fn(VARIADIC arr) > 0' },
  { label: 'EXTRACT', expr: 'EXTRACT(EPOCH FROM ts) > 0' },
  { label: 'TRIM BOTH', expr: "TRIM(BOTH 'x' FROM s) <> ''" },
  { label: 'TRIM LEADING', expr: "TRIM(LEADING 'x' FROM s) <> ''" },
  { label: 'TRIM TRAILING', expr: "TRIM(TRAILING 'x' FROM s) <> ''" },
  { label: 'TRIM default', expr: "TRIM(s) <> ''" },
  { label: 'SUBSTRING FROM FOR', expr: "SUBSTRING(s FROM 1 FOR 3) = 'abc'" },
  { label: 'SUBSTRING FROM', expr: "SUBSTRING(s FROM 2) = 'bc'" },
  { label: 'SUBSTRING FOR', expr: "SUBSTRING(s FOR 3) = 'abc'" },
  { label: 'POSITION', expr: "POSITION('a' IN s) > 0" },
  {
    label: 'OVERLAY',
    expr: "OVERLAY(s PLACING 'x' FROM 1 FOR 2) = 'xc'",
  },
  {
    label: 'AT TIME ZONE',
    expr: "ts AT TIME ZONE 'UTC' > '2020-01-01'::timestamp",
  },
  { label: 'IS NORMALIZED', expr: 's IS NORMALIZED AND s IS NFC NORMALIZED' },
  {
    label: 'SQLValueFunction variants',
    expr: 'ts <= CURRENT_TIMESTAMP(3) AND ts >= LOCALTIMESTAMP(6) AND s <> CURRENT_USER AND s <> SESSION_USER',
  },

  // Quoted identifiers & literals & type casts
  { label: 'quoted identifiers', expr: '"Select" > 0 AND "MyCol" <> "a""b"' },
  { label: 'quoted special chars', expr: '"first name" <> "my-col"' },
  { label: 'reserved keyword column', expr: '"user" = "order"' },
  {
    label: 'quoted schema/func/type',
    expr: 'custom."MyFunc"("MyCol")::"MyEnum" = \'ok\'::custom."MyType"',
  },
  { label: 'bit and hex literals', expr: "B'101' <> X'ff'" },
  {
    label: 'escaped quotes and newline in string',
    expr: "s <> 'it''s' AND s <> E'line1\\nline2'",
  },
  {
    label: 'chained jsonb and concat',
    expr: "j -> 'a' -> 0 ->> 'b' = s || 'x' || 'y' AND s <> s || ('x' || 'y')",
  },
  {
    label: 'BETWEEN with arithmetic bounds',
    expr: "a BETWEEN b + 1 AND c * 2 AND s LIKE '%' || s || '%'",
  },
  {
    label: 'ANY with column and expression',
    expr: "(a + b) = ANY (arr) AND s = ALL (string_to_array(s, ','))",
  },
  {
    label: 'timestamp/time with time zone and bit varying',
    expr: "ts = '2020-01-01'::timestamp(3) with time zone AND s::bit varying(8) <> B'0'",
  },
  {
    label: 'interval range and precision casts',
    expr: "ts + '1 year'::interval year to month > ts + '1 day'::interval day to second(3)",
  },
  {
    label: 'numeric and array cast',
    expr: '(a + b)::numeric(10, 2) > 0 AND a::integer[3] IS NOT NULL',
  },
]

describe('PostgreSQL expression AST round-trip fidelity (#12)', () => {
  it.each(ROUND_TRIP_EXPRESSIONS)(
    'preserves exact AST for $label: $expr',
    async ({ expr }) => {
      const ddl = `
        CREATE TABLE public.expr_test (
          id bigint PRIMARY KEY,
          a integer,
          b integer,
          c integer,
          s text,
          flag boolean,
          arr integer[],
          j jsonb,
          ts timestamptz,
          "Select" integer,
          "MyCol" text,
          "a""b" text,
          "user" text,
          "order" text,
          "first name" text,
          "my-col" text,
          CONSTRAINT ck_test CHECK (${expr})
        );
      `
      const parsed = await parsePostgresSchema(ddl)
      expect(parsed.errors).toEqual([])
      expect(parsed.unparsed).toEqual([])

      const constraint =
        parsed.schema.tables['expr_test']?.constraints['ck_test']
      expect(constraint?.type).toBe('CHECK')
      if (!constraint || constraint.type !== 'CHECK') return

      const [expectedAst, actualAst] = await Promise.all([
        parseExprAst(expr),
        parseExprAst(constraint.detail),
      ])
      expect(actualAst).toEqual(expectedAst)
    },
  )

  it('recovers negative integer literals in CHECK and DEFAULT despite pg-query-emscripten int32 quirk', async () => {
    const ddl = `
      CREATE TABLE public.negatives (
        id integer PRIMARY KEY,
        a integer DEFAULT -1 CHECK (a >= -42),
        b integer DEFAULT 0,
        c integer DEFAULT NULL
      );
    `
    const parsed = await parsePostgresSchema(ddl)
    expect(parsed.errors).toEqual([])
    expect(parsed.unparsed).toEqual([])

    const t = parsed.schema.tables['negatives']
    expect(t?.columns['a']?.default).toBe(-1)
    expect(t?.columns['a']?.check).toBe('a >= -42')
    expect(t?.columns['b']?.default).toBe(0)
    expect(t?.columns['c']?.default).toBeNull()
  })

  it('preserves Issue #12 reproduction DDL completely including DEFAULT CASE, CHECK CASE, and partial index WHERE', async () => {
    const ddl = `
      CREATE TABLE public.items (
        id bigint NOT NULL,
        a integer,
        b integer,
        c integer,
        flag boolean DEFAULT CASE WHEN true THEN true ELSE false END,
        CONSTRAINT paren_or CHECK ((((a > 0) OR (b > 0)) AND (c > 0))),
        CONSTRAINT arith CHECK ((((a + b) * c) > 0)),
        CONSTRAINT any_ck CHECK ((a = ANY (ARRAY[1, 2]))),
        CONSTRAINT all_ck CHECK ((a <> ALL (ARRAY[1, 2]))),
        CONSTRAINT distinct_ck CHECK ((a IS DISTINCT FROM b)),
        CONSTRAINT case_ck CHECK (CASE WHEN (a IS NULL) THEN true ELSE (b > 0) END)
      );
      CREATE UNIQUE INDEX items_part ON public.items USING btree (a) WHERE (b > 0);
    `

    const parsed = await parsePostgresSchema(ddl)
    expect(parsed.errors).toEqual([])
    expect(parsed.unparsed).toEqual([])

    const items = parsed.schema.tables['items']
    expect(items).toBeDefined()
    expect(items?.columns['flag']?.default).toBe(
      'CASE WHEN true THEN true ELSE false END',
    )
    expect(items?.constraints['paren_or']).toEqual({
      type: 'CHECK',
      name: 'paren_or',
      detail: '(a > 0 OR b > 0) AND c > 0',
    })
    expect(items?.constraints['arith']).toEqual({
      type: 'CHECK',
      name: 'arith',
      detail: '(a + b) * c > 0',
    })
    expect(items?.constraints['any_ck']).toEqual({
      type: 'CHECK',
      name: 'any_ck',
      detail: 'a = ANY (ARRAY[1, 2])',
    })
    expect(items?.constraints['all_ck']).toEqual({
      type: 'CHECK',
      name: 'all_ck',
      detail: 'a <> ALL (ARRAY[1, 2])',
    })
    expect(items?.constraints['distinct_ck']).toEqual({
      type: 'CHECK',
      name: 'distinct_ck',
      detail: 'a IS DISTINCT FROM b',
    })
    expect(items?.constraints['case_ck']).toEqual({
      type: 'CHECK',
      name: 'case_ck',
      detail: 'CASE WHEN a IS NULL THEN true ELSE b > 0 END',
    })
    expect(items?.indexes['items_part']).toEqual({
      name: 'items_part',
      unique: true,
      columns: ['a'],
      type: 'btree',
      where: 'b > 0',
    })

    // Round-trip through PostgreSQL deparser with zero diff
    const deparsed = deparseSchema(parsed.schema, 'postgresql')
    expect(deparsed.ok).toBe(true)
    if (!deparsed.ok) return
    expect(deparsed.output).toContain('WHERE (b > 0)')
    expect(deparsed.output).toContain(
      'DEFAULT CASE WHEN true THEN true ELSE false END',
    )

    const reparsed = await parsePostgresSchema(deparsed.output)
    expect(reparsed.errors).toEqual([])
    expect(diffSchemas(parsed.schema, reparsed.schema).summary).toEqual({
      tablesAdded: 0,
      tablesRemoved: 0,
      tablesModified: 0,
      columnsAdded: 0,
      columnsRemoved: 0,
      columnsModified: 0,
      relationsAdded: 0,
      relationsRemoved: 0,
    })
  })

  it('handles generated columns, expression indexes, EXCLUDE constraints, and ALTER TABLE SET DEFAULT', async () => {
    const ddl = `
      CREATE TABLE public.bookings (
        id bigint PRIMARY KEY,
        a integer NOT NULL,
        b integer NOT NULL,
        total integer GENERATED ALWAYS AS ((a + b) * 2) STORED,
        span tsrange NOT NULL,
        active boolean NOT NULL DEFAULT true,
        CONSTRAINT no_overlap EXCLUDE USING gist (span WITH &&) WHERE (active)
      );
      ALTER TABLE public.bookings ALTER COLUMN active SET DEFAULT CASE WHEN true THEN false ELSE true END;
      CREATE INDEX bookings_expr_idx ON public.bookings USING btree (((a + b) * 2)) WHERE (active IS TRUE);
    `

    const parsed = await parsePostgresSchema(ddl)
    expect(parsed.errors).toEqual([])
    expect(parsed.unparsed).toEqual([])

    const bookings = parsed.schema.tables['bookings']
    expect(bookings?.columns['total']?.generated).toBe('(a + b) * 2')
    expect(bookings?.columns['active']?.default).toBe(
      'CASE WHEN true THEN false ELSE true END',
    )
    expect(bookings?.constraints['no_overlap']).toEqual({
      type: 'EXCLUDE',
      name: 'no_overlap',
      detail: 'USING gist (span WITH &&) WHERE (active)',
    })
    expect(bookings?.indexes['bookings_expr_idx']).toEqual({
      name: 'bookings_expr_idx',
      unique: false,
      columns: ['(a + b) * 2'],
      type: 'btree',
      where: 'active IS TRUE',
    })

    const deparsed = deparseSchema(parsed.schema, 'postgresql')
    expect(deparsed.ok).toBe(true)
    if (!deparsed.ok) return
    const reparsed = await parsePostgresSchema(deparsed.output)
    expect(reparsed.errors).toEqual([])
    expect(diffSchemas(parsed.schema, reparsed.schema).summary).toEqual({
      tablesAdded: 0,
      tablesRemoved: 0,
      tablesModified: 0,
      columnsAdded: 0,
      columnsRemoved: 0,
      columnsModified: 0,
      relationsAdded: 0,
      relationsRemoved: 0,
    })
  })

  it('falls back to exact source slice for unsupported expression nodes and never silently drops them', async () => {
    const ddl = `
      CREATE TABLE public.docs (
        id bigint PRIMARY KEY,
        payload xml CHECK (payload IS DOCUMENT),
        ref_id integer DEFAULT (SELECT max(id) FROM other) NOT NULL,
        CONSTRAINT ck_exists CHECK (EXISTS (SELECT 1 FROM other WHERE other.id = id))
      );
      CREATE INDEX docs_xml_idx ON public.docs USING btree (id) WHERE (payload IS DOCUMENT);
    `

    const parsed = await parsePostgresSchema(ddl)
    expect(parsed.errors).toEqual([])
    expect(parsed.unparsed).toEqual([])

    const docs = parsed.schema.tables['docs']
    expect(docs?.columns['payload']?.check).toBe('payload IS DOCUMENT')
    expect(docs?.columns['ref_id']?.default).toBe('(SELECT max(id) FROM other)')
    expect(docs?.constraints['ck_exists']).toEqual({
      type: 'CHECK',
      name: 'ck_exists',
      detail: 'EXISTS (SELECT 1 FROM other WHERE other.id = id)',
    })
    expect(docs?.indexes['docs_xml_idx']?.where).toBe('payload IS DOCUMENT')

    // Verify each preserved source slice parses back to the identical AST
    const expectedCheckAst = await parseExprAst('payload IS DOCUMENT')
    const actualCheckAst = await parseExprAst(
      docs?.columns['payload']?.check ?? '',
    )
    expect(actualCheckAst).toEqual(expectedCheckAst)
  })

  it('reports an unsupported expression without source text as unparsed rather than silently returning empty', () => {
    const res = formatPgExprResult({
      UnknownFutureNode: { foo: 'bar' },
    } as never)
    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.reason).toContain('UnknownFutureNode')
    }
  })

  it('keeps backwards compatibility with old schema.json lacking index where and column generated', () => {
    const oldSchemaJson = {
      tables: {
        items: {
          name: 'items',
          comment: null,
          columns: {
            id: {
              name: 'id',
              type: 'bigint',
              default: null,
              check: null,
              notNull: true,
              comment: null,
            },
          },
          indexes: {
            items_id_idx: {
              name: 'items_id_idx',
              unique: false,
              columns: ['id'],
              type: 'btree',
            },
          },
          constraints: {},
        },
      },
      enums: {},
      extensions: {},
    }
    const validated = validateSchema(oldSchemaJson)
    expect(validated.ok).toBe(true)
    if (validated.ok) {
      expect(
        validated.value.tables['items']?.indexes['items_id_idx']?.where,
      ).toBeUndefined()
    }
  })

  it('detects previously-hidden expression differences (= vs IS DISTINCT FROM, and partial index WHERE) in diffSchemas', async () => {
    const baseSql = `
      CREATE TABLE public.items (
        id bigint PRIMARY KEY,
        a integer,
        b integer,
        CONSTRAINT ck_cmp CHECK (a = b)
      );
      CREATE UNIQUE INDEX items_a_idx ON public.items (a);
    `
    const nextSql = `
      CREATE TABLE public.items (
        id bigint PRIMARY KEY,
        a integer,
        b integer,
        CONSTRAINT ck_cmp CHECK (a IS DISTINCT FROM b)
      );
      CREATE UNIQUE INDEX items_a_idx ON public.items (a) WHERE (b > 0);
    `

    const [base, next] = await Promise.all([
      parsePostgresSchema(baseSql),
      parsePostgresSchema(nextSql),
    ])
    const diff = diffSchemas(base.schema, next.schema)
    expect(diff.summary.tablesModified).toBe(1)

    const itemsDiff = diff.tables['items']
    expect(itemsDiff?.constraints).toEqual([
      {
        kind: 'modified',
        name: 'ck_cmp',
        constraintType: 'CHECK',
        before: 'CHECK (a = b)',
        after: 'CHECK (a IS DISTINCT FROM b)',
      },
    ])
    expect(itemsDiff?.indexes).toEqual([
      {
        kind: 'modified',
        name: 'items_a_idx',
        before: 'UNIQUE INDEX (a) USING btree',
        after: 'UNIQUE INDEX (a) USING btree WHERE (b > 0)',
      },
    ])
  })
})
