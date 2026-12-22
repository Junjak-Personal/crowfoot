import type {
  PgAConst,
  PgFuncCall,
  PgNode,
  PgSortBy,
  PgStringNode,
} from './astTypes.ts'
import {
  extractStringList,
  formatPgExprTypeName,
  quotePgIdentIfNeeded,
} from './typeFormatter.ts'

export type FormatExprOptions = {
  readonly sourceBuf?: Buffer
}

export type FormatExprResult =
  | { readonly ok: true; readonly sql: string }
  | { readonly ok: false; readonly reason: string }

export type DefaultValueResult =
  | { readonly kind: 'null' }
  | { readonly kind: 'value'; readonly value: string | number | boolean }
  | { readonly kind: 'unsupported'; readonly reason: string }

type FormattedPart =
  | { readonly ok: true; readonly sql: string; readonly prec: number }
  | { readonly ok: false; readonly reason: string }

const PREC = {
  OR: 10,
  AND: 20,
  NOT: 30,
  IS: 40,
  CMP: 50,
  BETWEEN_IN_LIKE: 60,
  OP: 70,
  ADD: 80,
  MUL: 90,
  EXP: 100,
  AT_TIME_ZONE: 110,
  UNARY_SIGN: 120,
  COLLATE: 130,
  INDIRECTION: 140,
  TYPECAST: 150,
  ATOM: 160,
} as const

const SQL_VALUE_FUNCTIONS: Readonly<Record<string, string>> = {
  SVFOP_CURRENT_DATE: 'CURRENT_DATE',
  SVFOP_CURRENT_TIME: 'CURRENT_TIME',
  SVFOP_CURRENT_TIME_N: 'CURRENT_TIME',
  SVFOP_CURRENT_TIMESTAMP: 'CURRENT_TIMESTAMP',
  SVFOP_CURRENT_TIMESTAMP_N: 'CURRENT_TIMESTAMP',
  SVFOP_LOCALTIME: 'LOCALTIME',
  SVFOP_LOCALTIME_N: 'LOCALTIME',
  SVFOP_LOCALTIMESTAMP: 'LOCALTIMESTAMP',
  SVFOP_LOCALTIMESTAMP_N: 'LOCALTIMESTAMP',
  SVFOP_CURRENT_ROLE: 'CURRENT_ROLE',
  SVFOP_CURRENT_USER: 'CURRENT_USER',
  SVFOP_USER: 'USER',
  SVFOP_SESSION_USER: 'SESSION_USER',
  SVFOP_CURRENT_CATALOG: 'CURRENT_CATALOG',
  SVFOP_CURRENT_SCHEMA: 'CURRENT_SCHEMA',
}

const BOOLEAN_TESTS: Readonly<Record<string, string>> = {
  IS_TRUE: 'IS TRUE',
  IS_NOT_TRUE: 'IS NOT TRUE',
  IS_FALSE: 'IS FALSE',
  IS_NOT_FALSE: 'IS NOT FALSE',
  IS_UNKNOWN: 'IS UNKNOWN',
  IS_NOT_UNKNOWN: 'IS NOT UNKNOWN',
}

const COMPARISON_OPS = new Set(['=', '<>', '!=', '<', '>', '<=', '>='])
const ADD_OPS = new Set(['+', '-'])
const MUL_OPS = new Set(['*', '/', '%'])

const ok = (sql: string, prec: number): FormattedPart => ({
  ok: true,
  sql,
  prec,
})

const fail = (reason: string): FormattedPart => ({
  ok: false,
  reason,
})

const nodeTag = (node: PgNode): string => Object.keys(node)[0] ?? 'empty'

/**
 * Recovers negative 32-bit integer literals that `pg-query-emscripten` drops to
 * `ival: {}` during protobuf serialization, using the UTF-8 byte `location`.
 */
const resolveIntegerLiteral = (
  c: PgAConst,
  sourceBuf?: Buffer,
): number | null => {
  if (c.ival === undefined) return null
  if (c.ival.ival !== undefined) return c.ival.ival
  if (sourceBuf && c.location !== undefined && c.location >= 0) {
    const slice = sourceBuf
      .subarray(c.location, Math.min(sourceBuf.length, c.location + 32))
      .toString('utf8')
    const match = /^-\s*(\d+)/.exec(slice)
    if (match?.[1]) {
      const parsed = -Number(match[1])
      if (Number.isSafeInteger(parsed)) return parsed
    }
  }
  return 0
}

const formatOperatorName = (
  names: readonly PgStringNode[] | undefined,
): string | null => {
  const parts = extractStringList(names)
  if (parts.length === 0) return null
  if (parts.length === 1) return parts[0] ?? null
  const op = parts[parts.length - 1]
  const schemaParts = parts.slice(0, -1).map(quotePgIdentIfNeeded)
  if (!op) return null
  return `OPERATOR(${schemaParts.join('.')}.${op})`
}

const formatSortBy = (
  sortBy: PgSortBy,
  options: FormatExprOptions,
): FormatExprResult => {
  const expr = formatNode(sortBy.node, options)
  if (!expr.ok) return expr
  const parts = [expr.sql]
  if (sortBy.sortby_dir === 'SORTBY_ASC') parts.push('ASC')
  else if (sortBy.sortby_dir === 'SORTBY_DESC') parts.push('DESC')
  else if (sortBy.sortby_dir === 'SORTBY_USING') {
    const op = formatOperatorName(sortBy.useOp)
    if (!op) return { ok: false, reason: 'Missing USING operator in SortBy' }
    parts.push(`USING ${op}`)
  }
  if (sortBy.sortby_nulls === 'SORTBY_NULLS_FIRST') parts.push('NULLS FIRST')
  else if (sortBy.sortby_nulls === 'SORTBY_NULLS_LAST') parts.push('NULLS LAST')
  return { ok: true, sql: parts.join(' ') }
}

const formatSqlSyntaxFuncCall = (
  fn: PgFuncCall,
  options: FormatExprOptions,
): FormattedPart => {
  const parts = extractStringList(fn.funcname)
  if (parts.length !== 2 || parts[0] !== 'pg_catalog') {
    return fail(`Unsupported COERCE_SQL_SYNTAX FuncCall ${parts.join('.')}`)
  }
  const fnName = parts[1]
  const rawArgs = fn.args ?? []

  if (fnName === 'timezone' && rawArgs.length === 2) {
    const tz = formatNode(rawArgs[0], options)
    const ts = formatNode(rawArgs[1], options)
    if (!tz.ok) return tz
    if (!ts.ok) return ts
    const tsSql = ts.prec < PREC.AT_TIME_ZONE ? `(${ts.sql})` : ts.sql
    const tzSql = tz.prec <= PREC.AT_TIME_ZONE ? `(${tz.sql})` : tz.sql
    return ok(`${tsSql} AT TIME ZONE ${tzSql}`, PREC.AT_TIME_ZONE)
  }

  const formattedArgs: string[] = []
  for (const a of rawArgs) {
    const r = formatNode(a, options)
    if (!r.ok) return r
    formattedArgs.push(r.sql)
  }

  switch (fnName) {
    case 'extract': {
      if (formattedArgs.length === 2) {
        return ok(
          `EXTRACT(${formattedArgs[0]} FROM ${formattedArgs[1]})`,
          PREC.ATOM,
        )
      }
      return fail('Unexpected arity for EXTRACT')
    }
    case 'btrim': {
      if (formattedArgs.length === 1) {
        return ok(`TRIM(${formattedArgs[0]})`, PREC.ATOM)
      }
      if (formattedArgs.length === 2) {
        return ok(
          `TRIM(BOTH ${formattedArgs[1]} FROM ${formattedArgs[0]})`,
          PREC.ATOM,
        )
      }
      return fail('Unexpected arity for TRIM')
    }
    case 'ltrim': {
      if (formattedArgs.length === 2) {
        return ok(
          `TRIM(LEADING ${formattedArgs[1]} FROM ${formattedArgs[0]})`,
          PREC.ATOM,
        )
      }
      return fail('Unexpected arity for TRIM LEADING')
    }
    case 'rtrim': {
      if (formattedArgs.length === 2) {
        return ok(
          `TRIM(TRAILING ${formattedArgs[1]} FROM ${formattedArgs[0]})`,
          PREC.ATOM,
        )
      }
      return fail('Unexpected arity for TRIM TRAILING')
    }
    case 'substring': {
      if (formattedArgs.length === 2) {
        return ok(
          `SUBSTRING(${formattedArgs[0]} FROM ${formattedArgs[1]})`,
          PREC.ATOM,
        )
      }
      if (formattedArgs.length === 3) {
        return ok(
          `SUBSTRING(${formattedArgs[0]} FROM ${formattedArgs[1]} FOR ${formattedArgs[2]})`,
          PREC.ATOM,
        )
      }
      return fail('Unexpected arity for SUBSTRING')
    }
    case 'position': {
      if (formattedArgs.length === 2) {
        return ok(
          `POSITION(${formattedArgs[1]} IN ${formattedArgs[0]})`,
          PREC.ATOM,
        )
      }
      return fail('Unexpected arity for POSITION')
    }
    case 'overlay': {
      if (formattedArgs.length === 3) {
        return ok(
          `OVERLAY(${formattedArgs[0]} PLACING ${formattedArgs[1]} FROM ${formattedArgs[2]})`,
          PREC.ATOM,
        )
      }
      if (formattedArgs.length === 4) {
        return ok(
          `OVERLAY(${formattedArgs[0]} PLACING ${formattedArgs[1]} FROM ${formattedArgs[2]} FOR ${formattedArgs[3]})`,
          PREC.ATOM,
        )
      }
      return fail('Unexpected arity for OVERLAY')
    }
    case 'is_normalized': {
      const target = formatNode(rawArgs[0], options)
      if (!target.ok) return target
      const targetSql = target.prec <= PREC.IS ? `(${target.sql})` : target.sql
      if (rawArgs.length === 1) {
        return ok(`${targetSql} IS NORMALIZED`, PREC.IS)
      }
      const form = rawArgs[1]?.A_Const?.sval?.sval
      if (rawArgs.length === 2 && form && /^[A-Za-z]+$/.test(form)) {
        return ok(`${targetSql} IS ${form} NORMALIZED`, PREC.IS)
      }
      return fail('Unsupported IS NORMALIZED form')
    }
    default:
      return fail(`Unsupported COERCE_SQL_SYNTAX FuncCall pg_catalog.${fnName}`)
  }
}

const formatNode = (
  node: PgNode | undefined,
  options: FormatExprOptions,
): FormattedPart => {
  if (!node) return fail('Missing expression AST node')

  if (node.A_Const) {
    const c = node.A_Const
    if (c.isnull) return ok('NULL', PREC.ATOM)
    if (c.ival !== undefined) {
      const val = resolveIntegerLiteral(c, options.sourceBuf)
      return ok(String(val ?? 0), PREC.ATOM)
    }
    if (c.fval !== undefined && c.fval.fval !== undefined) {
      return ok(c.fval.fval, PREC.ATOM)
    }
    if (c.boolval !== undefined) {
      return ok(c.boolval.boolval ? 'true' : 'false', PREC.ATOM)
    }
    if (c.sval !== undefined && c.sval.sval !== undefined) {
      const escaped = c.sval.sval.replaceAll("'", "''")
      return ok(`'${escaped}'`, PREC.ATOM)
    }
    if (c.bsval !== undefined && c.bsval.bsval !== undefined) {
      const raw = c.bsval.bsval
      if (raw.startsWith('b') || raw.startsWith('B')) {
        return ok(`B'${raw.slice(1)}'`, PREC.ATOM)
      }
      if (raw.startsWith('x') || raw.startsWith('X')) {
        return ok(`X'${raw.slice(1)}'`, PREC.ATOM)
      }
      return fail(`Unsupported bit string constant: ${raw}`)
    }
    return fail('Unsupported A_Const variant')
  }

  if (node.ColumnRef) {
    const fields = node.ColumnRef.fields ?? []
    if (fields.length === 0) return fail('Empty ColumnRef')
    const rendered: string[] = []
    for (const f of fields) {
      if ('A_Star' in f && f.A_Star !== undefined) {
        rendered.push('*')
      } else if ('String' in f && f.String?.sval !== undefined) {
        rendered.push(quotePgIdentIfNeeded(f.String.sval))
      } else {
        return fail('Unsupported ColumnRef field')
      }
    }
    return ok(rendered.join('.'), PREC.ATOM)
  }

  if (node.TypeCast) {
    const arg = formatNode(node.TypeCast.arg, options)
    if (!arg.ok) return arg
    const typeSql = formatPgExprTypeName(node.TypeCast.typeName)
    if (!typeSql) return fail('Unsupported TypeCast typeName')
    // Negative numeric literals (`-1::int` parses as `-(1::int)`) and any
    // sub-expression below TypeCast/Indirection precedence need parens.
    const isNegativeConst =
      node.TypeCast.arg?.A_Const !== undefined && arg.sql.startsWith('-')
    const needsParens =
      isNegativeConst ||
      (arg.prec < PREC.TYPECAST &&
        node.TypeCast.arg?.A_Indirection === undefined)
    const argSql = needsParens ? `(${arg.sql})` : arg.sql
    return ok(`${argSql}::${typeSql}`, PREC.TYPECAST)
  }

  if (node.FuncCall) {
    const fn = node.FuncCall
    if (fn.over !== undefined) {
      return fail('Window function (OVER) requires source slice')
    }
    if (fn.agg_within_group) {
      return fail('Ordered-set aggregate (WITHIN GROUP) requires source slice')
    }
    if (fn.funcformat === 'COERCE_SQL_SYNTAX') {
      return formatSqlSyntaxFuncCall(fn, options)
    }

    const nameParts = extractStringList(fn.funcname)
    if (nameParts.length === 0) return fail('Empty FuncCall name')
    const fnName = nameParts.map(quotePgIdentIfNeeded).join('.')

    let inner: string
    if (fn.agg_star) {
      inner = '*'
    } else {
      const rawArgs = fn.args ?? []
      const renderedArgs: string[] = []
      for (let i = 0; i < rawArgs.length; i++) {
        const argNode = rawArgs[i]
        const formatted = formatNode(argNode, options)
        if (!formatted.ok) return formatted
        const isLast = i === rawArgs.length - 1
        renderedArgs.push(
          fn.func_variadic && isLast
            ? `VARIADIC ${formatted.sql}`
            : formatted.sql,
        )
      }
      const distinctPrefix = fn.agg_distinct ? 'DISTINCT ' : ''
      let orderSuffix = ''
      if (fn.agg_order && fn.agg_order.length > 0) {
        const orderItems: string[] = []
        for (const item of fn.agg_order) {
          if (!item.SortBy) return fail('Invalid SortBy in FuncCall agg_order')
          const sorted = formatSortBy(item.SortBy, options)
          if (!sorted.ok) return sorted
          orderItems.push(sorted.sql)
        }
        orderSuffix = ` ORDER BY ${orderItems.join(', ')}`
      }
      inner = `${distinctPrefix}${renderedArgs.join(', ')}${orderSuffix}`
    }

    let filterSuffix = ''
    if (fn.agg_filter) {
      const filterRes = formatNode(fn.agg_filter, options)
      if (!filterRes.ok) return filterRes
      filterSuffix = ` FILTER (WHERE ${filterRes.sql})`
    }

    return ok(`${fnName}(${inner})${filterSuffix}`, PREC.ATOM)
  }

  if (node.SQLValueFunction?.op) {
    const base = SQL_VALUE_FUNCTIONS[node.SQLValueFunction.op]
    if (!base) {
      return fail(`Unsupported SQLValueFunction ${node.SQLValueFunction.op}`)
    }
    const typmod = node.SQLValueFunction.typmod
    if (typmod !== undefined && typmod >= 0) {
      return ok(`${base}(${typmod})`, PREC.ATOM)
    }
    return ok(base, PREC.ATOM)
  }

  if (node.A_Expr) {
    const expr = node.A_Expr
    const kind = expr.kind ?? 'AEXPR_OP'

    switch (kind) {
      case 'AEXPR_OP': {
        const opSql = formatOperatorName(expr.name)
        if (!opSql) return fail('Missing operator name in AEXPR_OP')
        const rawParts = extractStringList(expr.name)
        const singleOp = rawParts.length === 1 ? rawParts[0] : undefined

        if (expr.lexpr && expr.rexpr) {
          const left = formatNode(expr.lexpr, options)
          const right = formatNode(expr.rexpr, options)
          if (!left.ok) return left
          if (!right.ok) return right

          let prec: number = PREC.OP
          let nonAssoc = false
          if (singleOp === '^') prec = PREC.EXP
          else if (singleOp && MUL_OPS.has(singleOp)) prec = PREC.MUL
          else if (singleOp && ADD_OPS.has(singleOp)) prec = PREC.ADD
          else if (singleOp && COMPARISON_OPS.has(singleOp)) {
            prec = PREC.CMP
            nonAssoc = true
          }

          const leftWrap = nonAssoc ? left.prec <= prec : left.prec < prec
          const rightWrap = right.prec <= prec
          const leftSql = leftWrap ? `(${left.sql})` : left.sql
          const rightSql = rightWrap ? `(${right.sql})` : right.sql
          return ok(`${leftSql} ${opSql} ${rightSql}`, prec)
        }

        if (!expr.lexpr && expr.rexpr) {
          const right = formatNode(expr.rexpr, options)
          if (!right.ok) return right

          if (singleOp === '+' || singleOp === '-') {
            const prec = PREC.UNARY_SIGN
            const rightSql = right.prec < prec ? `(${right.sql})` : right.sql
            // Avoid emitting `--` (SQL line comment) or `++`
            const sep =
              (singleOp === '-' && rightSql.startsWith('-')) ||
              (singleOp === '+' && rightSql.startsWith('+'))
                ? ' '
                : ''
            return ok(`${singleOp}${sep}${rightSql}`, prec)
          }

          const prec = PREC.OP
          const rightSql = right.prec <= prec ? `(${right.sql})` : right.sql
          const sep = opSql.startsWith('OPERATOR(') ? ' ' : ''
          return ok(`${opSql}${sep}${rightSql}`, prec)
        }

        return fail(`Unsupported postfix AEXPR_OP ${opSql}`)
      }

      case 'AEXPR_OP_ANY':
      case 'AEXPR_OP_ALL': {
        const opSql = formatOperatorName(expr.name)
        if (!opSql) return fail(`Missing operator name in ${kind}`)
        const left = formatNode(expr.lexpr, options)
        const right = formatNode(expr.rexpr, options)
        if (!left.ok) return left
        if (!right.ok) return right
        const leftSql = left.prec <= PREC.CMP ? `(${left.sql})` : left.sql
        const kw = kind === 'AEXPR_OP_ANY' ? 'ANY' : 'ALL'
        return ok(`${leftSql} ${opSql} ${kw} (${right.sql})`, PREC.CMP)
      }

      case 'AEXPR_DISTINCT':
      case 'AEXPR_NOT_DISTINCT': {
        const left = formatNode(expr.lexpr, options)
        const right = formatNode(expr.rexpr, options)
        if (!left.ok) return left
        if (!right.ok) return right
        const leftSql = left.prec <= PREC.IS ? `(${left.sql})` : left.sql
        const rightSql = right.prec <= PREC.IS ? `(${right.sql})` : right.sql
        const kw =
          kind === 'AEXPR_DISTINCT'
            ? 'IS DISTINCT FROM'
            : 'IS NOT DISTINCT FROM'
        return ok(`${leftSql} ${kw} ${rightSql}`, PREC.IS)
      }

      case 'AEXPR_NULLIF': {
        const left = formatNode(expr.lexpr, options)
        const right = formatNode(expr.rexpr, options)
        if (!left.ok) return left
        if (!right.ok) return right
        return ok(`NULLIF(${left.sql}, ${right.sql})`, PREC.ATOM)
      }

      case 'AEXPR_IN': {
        const op = extractStringList(expr.name)[0]
        const left = formatNode(expr.lexpr, options)
        if (!left.ok) return left
        const items = expr.rexpr?.List?.items
        if (!items) return fail('Expected List in AEXPR_IN')
        const rendered: string[] = []
        for (const item of items) {
          const r = formatNode(item, options)
          if (!r.ok) return r
          rendered.push(r.sql)
        }
        const leftSql =
          left.prec <= PREC.BETWEEN_IN_LIKE ? `(${left.sql})` : left.sql
        const kw = op === '<>' ? 'NOT IN' : 'IN'
        return ok(
          `${leftSql} ${kw} (${rendered.join(', ')})`,
          PREC.BETWEEN_IN_LIKE,
        )
      }

      case 'AEXPR_LIKE':
      case 'AEXPR_ILIKE': {
        const op = extractStringList(expr.name)[0]
        const left = formatNode(expr.lexpr, options)
        const right = formatNode(expr.rexpr, options)
        if (!left.ok) return left
        if (!right.ok) return right
        const leftSql =
          left.prec <= PREC.BETWEEN_IN_LIKE ? `(${left.sql})` : left.sql
        const rightSql =
          right.prec <= PREC.BETWEEN_IN_LIKE ? `(${right.sql})` : right.sql
        const negated = op?.startsWith('!')
        const base = kind === 'AEXPR_ILIKE' ? 'ILIKE' : 'LIKE'
        const kw = negated ? `NOT ${base}` : base
        return ok(`${leftSql} ${kw} ${rightSql}`, PREC.BETWEEN_IN_LIKE)
      }

      case 'AEXPR_SIMILAR': {
        const op = extractStringList(expr.name)[0]
        const left = formatNode(expr.lexpr, options)
        if (!left.ok) return left
        const fn = expr.rexpr?.FuncCall
        const fnParts = extractStringList(fn?.funcname)
        if (
          !fn ||
          fnParts.length !== 2 ||
          fnParts[0] !== 'pg_catalog' ||
          fnParts[1] !== 'similar_to_escape' ||
          !fn.args ||
          fn.args.length < 1 ||
          fn.args.length > 2
        ) {
          return fail('Unexpected AEXPR_SIMILAR pattern node')
        }
        const pattern = formatNode(fn.args[0], options)
        if (!pattern.ok) return pattern
        const leftSql =
          left.prec <= PREC.BETWEEN_IN_LIKE ? `(${left.sql})` : left.sql
        const patSql =
          pattern.prec <= PREC.BETWEEN_IN_LIKE
            ? `(${pattern.sql})`
            : pattern.sql
        const kw = op === '!~' ? 'NOT SIMILAR TO' : 'SIMILAR TO'
        if (fn.args.length === 2) {
          const esc = formatNode(fn.args[1], options)
          if (!esc.ok) return esc
          const escSql =
            esc.prec <= PREC.BETWEEN_IN_LIKE ? `(${esc.sql})` : esc.sql
          return ok(
            `${leftSql} ${kw} ${patSql} ESCAPE ${escSql}`,
            PREC.BETWEEN_IN_LIKE,
          )
        }
        return ok(`${leftSql} ${kw} ${patSql}`, PREC.BETWEEN_IN_LIKE)
      }

      case 'AEXPR_BETWEEN':
      case 'AEXPR_NOT_BETWEEN':
      case 'AEXPR_BETWEEN_SYM':
      case 'AEXPR_NOT_BETWEEN_SYM': {
        const items = expr.rexpr?.List?.items
        if (!items || items.length !== 2) {
          return fail(`Expected 2 bounds in ${kind}`)
        }
        const left = formatNode(expr.lexpr, options)
        const lo = formatNode(items[0], options)
        const hi = formatNode(items[1], options)
        if (!left.ok) return left
        if (!lo.ok) return lo
        if (!hi.ok) return hi
        const leftSql =
          left.prec <= PREC.BETWEEN_IN_LIKE ? `(${left.sql})` : left.sql
        const loSql = lo.prec <= PREC.BETWEEN_IN_LIKE ? `(${lo.sql})` : lo.sql
        const hiSql = hi.prec <= PREC.BETWEEN_IN_LIKE ? `(${hi.sql})` : hi.sql
        const kw =
          kind === 'AEXPR_BETWEEN'
            ? 'BETWEEN'
            : kind === 'AEXPR_NOT_BETWEEN'
              ? 'NOT BETWEEN'
              : kind === 'AEXPR_BETWEEN_SYM'
                ? 'BETWEEN SYMMETRIC'
                : 'NOT BETWEEN SYMMETRIC'
        return ok(
          `${leftSql} ${kw} ${loSql} AND ${hiSql}`,
          PREC.BETWEEN_IN_LIKE,
        )
      }

      default:
        return fail(`Unsupported A_Expr kind ${kind}`)
    }
  }

  if (node.BoolExpr) {
    const rawArgs = node.BoolExpr.args ?? []
    if (node.BoolExpr.boolop === 'NOT_EXPR') {
      const child = formatNode(rawArgs[0], options)
      if (!child.ok) return child
      const childSql = child.prec < PREC.NOT ? `(${child.sql})` : child.sql
      return ok(`NOT ${childSql}`, PREC.NOT)
    }

    const isOr = node.BoolExpr.boolop === 'OR_EXPR'
    const isAnd = node.BoolExpr.boolop === 'AND_EXPR'
    if (!isOr && !isAnd) {
      return fail(`Unsupported BoolExpr op ${node.BoolExpr.boolop ?? ''}`)
    }

    const prec = isOr ? PREC.OR : PREC.AND
    const sameOp = node.BoolExpr.boolop
    const sep = isOr ? ' OR ' : ' AND '
    const rendered: string[] = []
    for (let i = 0; i < rawArgs.length; i++) {
      const argNode = rawArgs[i]
      const child = formatNode(argNode, options)
      if (!child.ok) return child
      // Preserve nested right-hand same-op BoolExpr nodes (e.g. `a AND (b AND c)`)
      const needsWrap =
        child.prec < prec || (i > 0 && argNode?.BoolExpr?.boolop === sameOp)
      rendered.push(needsWrap ? `(${child.sql})` : child.sql)
    }
    return ok(rendered.join(sep), prec)
  }

  if (node.NullTest) {
    const arg = formatNode(node.NullTest.arg, options)
    if (!arg.ok) return arg
    const argSql = arg.prec <= PREC.IS ? `(${arg.sql})` : arg.sql
    const suffix =
      node.NullTest.nulltesttype === 'IS_NOT_NULL' ? 'IS NOT NULL' : 'IS NULL'
    return ok(`${argSql} ${suffix}`, PREC.IS)
  }

  if (node.BooleanTest) {
    const suffix = node.BooleanTest.booltesttype
      ? BOOLEAN_TESTS[node.BooleanTest.booltesttype]
      : undefined
    if (!suffix) {
      return fail(
        `Unsupported BooleanTest ${node.BooleanTest.booltesttype ?? ''}`,
      )
    }
    const arg = formatNode(node.BooleanTest.arg, options)
    if (!arg.ok) return arg
    const argSql = arg.prec <= PREC.IS ? `(${arg.sql})` : arg.sql
    return ok(`${argSql} ${suffix}`, PREC.IS)
  }

  if (node.CaseExpr) {
    const parts = ['CASE']
    if (node.CaseExpr.arg) {
      const base = formatNode(node.CaseExpr.arg, options)
      if (!base.ok) return base
      parts.push(base.sql)
    }
    for (const w of node.CaseExpr.args ?? []) {
      const cw = w.CaseWhen
      if (!cw) return fail('Missing CaseWhen in CaseExpr')
      const cond = formatNode(cw.expr, options)
      const res = formatNode(cw.result, options)
      if (!cond.ok) return cond
      if (!res.ok) return res
      parts.push(`WHEN ${cond.sql} THEN ${res.sql}`)
    }
    if (node.CaseExpr.defresult) {
      const def = formatNode(node.CaseExpr.defresult, options)
      if (!def.ok) return def
      parts.push(`ELSE ${def.sql}`)
    }
    parts.push('END')
    return ok(parts.join(' '), PREC.ATOM)
  }

  if (node.CoalesceExpr) {
    const rendered: string[] = []
    for (const a of node.CoalesceExpr.args ?? []) {
      const r = formatNode(a, options)
      if (!r.ok) return r
      rendered.push(r.sql)
    }
    return ok(`COALESCE(${rendered.join(', ')})`, PREC.ATOM)
  }

  if (node.MinMaxExpr) {
    const kw =
      node.MinMaxExpr.op === 'IS_GREATEST'
        ? 'GREATEST'
        : node.MinMaxExpr.op === 'IS_LEAST'
          ? 'LEAST'
          : null
    if (!kw)
      return fail(`Unsupported MinMaxExpr op ${node.MinMaxExpr.op ?? ''}`)
    const rendered: string[] = []
    for (const a of node.MinMaxExpr.args ?? []) {
      const r = formatNode(a, options)
      if (!r.ok) return r
      rendered.push(r.sql)
    }
    return ok(`${kw}(${rendered.join(', ')})`, PREC.ATOM)
  }

  if (node.A_ArrayExpr) {
    const rendered: string[] = []
    for (const el of node.A_ArrayExpr.elements ?? []) {
      const r = formatNode(el, options)
      if (!r.ok) return r
      rendered.push(r.sql)
    }
    return ok(`ARRAY[${rendered.join(', ')}]`, PREC.ATOM)
  }

  if (node.CollateClause) {
    const arg = formatNode(node.CollateClause.arg, options)
    if (!arg.ok) return arg
    const collParts = extractStringList(node.CollateClause.collname)
    if (collParts.length === 0) return fail('Empty CollateClause collname')
    const argSql = arg.prec < PREC.COLLATE ? `(${arg.sql})` : arg.sql
    return ok(
      `${argSql} COLLATE ${collParts.map(quotePgIdentIfNeeded).join('.')}`,
      PREC.COLLATE,
    )
  }

  if (node.A_Indirection) {
    const arg = formatNode(node.A_Indirection.arg, options)
    if (!arg.ok) return arg
    // In PostgreSQL grammar, only a ColumnRef may be directly followed by
    // `[idx]` or `.field` without enclosing parentheses.
    const needsParens = node.A_Indirection.arg?.ColumnRef === undefined
    let result = needsParens ? `(${arg.sql})` : arg.sql
    for (const step of node.A_Indirection.indirection ?? []) {
      if ('A_Indices' in step && step.A_Indices) {
        const idx = step.A_Indices
        if (idx.is_slice) {
          const lo = idx.lidx ? formatNode(idx.lidx, options) : null
          const hi = idx.uidx ? formatNode(idx.uidx, options) : null
          if (lo && !lo.ok) return lo
          if (hi && !hi.ok) return hi
          result += `[${lo ? lo.sql : ''}:${hi ? hi.sql : ''}]`
        } else {
          const u = formatNode(idx.uidx, options)
          if (!u.ok) return u
          result += `[${u.sql}]`
        }
      } else if ('String' in step && step.String?.sval !== undefined) {
        result += `.${quotePgIdentIfNeeded(step.String.sval)}`
      } else if ('A_Star' in step && step.A_Star !== undefined) {
        result += '.*'
      } else {
        return fail('Unsupported A_Indirection step')
      }
    }
    return ok(result, PREC.INDIRECTION)
  }

  if (node.RowExpr) {
    const rendered: string[] = []
    for (const a of node.RowExpr.args ?? []) {
      const r = formatNode(a, options)
      if (!r.ok) return r
      rendered.push(r.sql)
    }
    if (node.RowExpr.row_format === 'COERCE_IMPLICIT_CAST') {
      return ok(`(${rendered.join(', ')})`, PREC.ATOM)
    }
    return ok(`ROW(${rendered.join(', ')})`, PREC.ATOM)
  }

  if (node.NamedArgExpr) {
    if (!node.NamedArgExpr.name) return fail('Missing name in NamedArgExpr')
    const arg = formatNode(node.NamedArgExpr.arg, options)
    if (!arg.ok) return arg
    return ok(
      `${quotePgIdentIfNeeded(node.NamedArgExpr.name)} => ${arg.sql}`,
      PREC.ATOM,
    )
  }

  if (node.List?.items) {
    const rendered: string[] = []
    for (const item of node.List.items) {
      const r = formatNode(item, options)
      if (!r.ok) return r
      rendered.push(r.sql)
    }
    return ok(rendered.join(', '), PREC.ATOM)
  }

  return fail(`Unsupported expression AST node: ${nodeTag(node)}`)
}

export const formatPgExprResult = (
  node: PgNode | undefined,
  options: FormatExprOptions = {},
): FormatExprResult => {
  const res = formatNode(node, options)
  if (!res.ok) return res
  return { ok: true, sql: res.sql }
}

export const formatPgExpr = (
  node: PgNode | undefined,
  options: FormatExprOptions = {},
): string => {
  const res = formatPgExprResult(node, options)
  return res.ok ? res.sql : ''
}

export const extractDefaultValueResult = (
  node: PgNode | undefined,
  options: FormatExprOptions = {},
): DefaultValueResult => {
  if (!node) return { kind: 'null' }
  if (node.A_Const) {
    const c = node.A_Const
    if (c.isnull) return { kind: 'null' }
    if (c.ival !== undefined) {
      return {
        kind: 'value',
        value: resolveIntegerLiteral(c, options.sourceBuf) ?? 0,
      }
    }
    if (c.fval !== undefined && c.fval.fval !== undefined) {
      const n = Number(c.fval.fval)
      return {
        kind: 'value',
        value: Number.isFinite(n) ? n : c.fval.fval,
      }
    }
    if (c.boolval !== undefined) {
      return { kind: 'value', value: Boolean(c.boolval.boolval) }
    }
    if (c.sval !== undefined && c.sval.sval !== undefined) {
      return { kind: 'value', value: c.sval.sval }
    }
  }
  const formatted = formatPgExprResult(node, options)
  if (!formatted.ok) {
    return { kind: 'unsupported', reason: formatted.reason }
  }
  return { kind: 'value', value: formatted.sql }
}

export const extractDefaultValue = (
  node: PgNode | undefined,
  options: FormatExprOptions = {},
): string | number | boolean | null => {
  const res = extractDefaultValueResult(node, options)
  if (res.kind === 'value') return res.value
  return null
}

// ── SQL-aware UTF-8 byte source-slice fallback helpers ───────────────────────

const isIdentByte = (b: number): boolean =>
  (b >= 0x41 && b <= 0x5a) ||
  (b >= 0x61 && b <= 0x7a) ||
  (b >= 0x30 && b <= 0x39) ||
  b === 0x5f ||
  b === 0x24

const isSpaceByte = (b: number): boolean =>
  b === 0x20 || b === 0x09 || b === 0x0a || b === 0x0d || b === 0x0c

/**
 * Advances past SQL comments, string literals, quoted identifiers, and
 * dollar-quoted strings starting at `i` (within `end`). Returns the new index,
 * or `-1` if `i` does not begin a skipped token.
 */
const skipSqlNonCode = (buf: Buffer, i: number, end: number): number => {
  const b = buf[i]
  if (b === undefined) return -1

  // Single-quoted string
  if (b === 0x27) {
    let j = i + 1
    while (j < end) {
      if (buf[j] === 0x27) {
        if (j + 1 < end && buf[j + 1] === 0x27) {
          j += 2
          continue
        }
        return j + 1
      }
      j += 1
    }
    return end
  }

  // Double-quoted identifier
  if (b === 0x22) {
    let j = i + 1
    while (j < end) {
      if (buf[j] === 0x22) {
        if (j + 1 < end && buf[j + 1] === 0x22) {
          j += 2
          continue
        }
        return j + 1
      }
      j += 1
    }
    return end
  }

  // Line comment --
  if (b === 0x2d && i + 1 < end && buf[i + 1] === 0x2d) {
    let j = i + 2
    while (j < end && buf[j] !== 0x0a) j += 1
    return j < end ? j + 1 : end
  }

  // Block comment /* ... */ (nestable in PostgreSQL)
  if (b === 0x2f && i + 1 < end && buf[i + 1] === 0x2a) {
    let depth = 1
    let j = i + 2
    while (j < end && depth > 0) {
      if (buf[j] === 0x2f && j + 1 < end && buf[j + 1] === 0x2a) {
        depth += 1
        j += 2
      } else if (buf[j] === 0x2a && j + 1 < end && buf[j + 1] === 0x2f) {
        depth -= 1
        j += 2
      } else {
        j += 1
      }
    }
    return j
  }

  // Dollar-quoted string $tag$...$tag$
  if (b === 0x24) {
    let tagEnd = i + 1
    while (tagEnd < end && isIdentByte(buf[tagEnd]!)) tagEnd += 1
    if (tagEnd < end && buf[tagEnd] === 0x24) {
      const tag = buf.subarray(i, tagEnd + 1)
      const closeIdx = buf.indexOf(tag, tagEnd + 1)
      if (closeIdx !== -1 && closeIdx + tag.length <= end) {
        return closeIdx + tag.length
      }
      return end
    }
  }

  return -1
}

const skipSpacesAndComments = (buf: Buffer, i: number, end: number): number => {
  let pos = i
  while (pos < end) {
    if (isSpaceByte(buf[pos]!)) {
      pos += 1
      continue
    }
    if (
      (buf[pos] === 0x2d && pos + 1 < end && buf[pos + 1] === 0x2d) ||
      (buf[pos] === 0x2f && pos + 1 < end && buf[pos + 1] === 0x2a)
    ) {
      pos = skipSqlNonCode(buf, pos, end)
      continue
    }
    break
  }
  return pos
}

const findMatchingCloseParen = (
  buf: Buffer,
  openIdx: number,
  end: number,
): number => {
  if (buf[openIdx] !== 0x28) return -1
  let depth = 1
  let i = openIdx + 1
  while (i < end && depth > 0) {
    const skipped = skipSqlNonCode(buf, i, end)
    if (skipped !== -1) {
      i = skipped
      continue
    }
    if (buf[i] === 0x28) depth += 1
    else if (buf[i] === 0x29) {
      depth -= 1
      if (depth === 0) return i
    }
    i += 1
  }
  return -1
}

const stripRedundantOuterParens = (raw: string): string => {
  let s = raw.trim()
  while (s.startsWith('(') && s.endsWith(')')) {
    const buf = Buffer.from(s, 'utf8')
    if (findMatchingCloseParen(buf, 0, buf.length) !== buf.length - 1) break
    const inner = s.slice(1, -1).trim()
    // Keep parens around subqueries `(SELECT ...)`, `(VALUES ...)`, `(WITH ...)`
    if (/^(SELECT|VALUES|WITH)\b/i.test(inner)) break
    s = inner
  }
  return s
}

/**
 * Extracts the parenthesized expression following a keyword (e.g. `CHECK (...)`
 * or `GENERATED ALWAYS AS (...)`) starting from `startByte` in `sourceBuf`.
 */
export const extractParenExprAfterLocation = (
  sourceBuf: Buffer,
  startByte: number,
  endByte: number,
): string | null => {
  if (startByte < 0 || startByte >= endByte) return null
  let i = startByte
  while (i < endByte) {
    const skipped = skipSqlNonCode(sourceBuf, i, endByte)
    if (skipped !== -1) {
      i = skipped
      continue
    }
    if (sourceBuf[i] === 0x28) {
      const close = findMatchingCloseParen(sourceBuf, i, endByte)
      if (close === -1) return null
      const inner = sourceBuf
        .subarray(i + 1, close)
        .toString('utf8')
        .trim()
      return inner ? stripRedundantOuterParens(inner) : null
    }
    if (
      sourceBuf[i] === 0x2c ||
      sourceBuf[i] === 0x29 ||
      sourceBuf[i] === 0x3b
    ) {
      return null
    }
    i += 1
  }
  return null
}

const COLUMN_CONSTRAINT_BOUNDARY_KEYWORDS = new Set([
  'CHECK',
  'DEFAULT',
  'GENERATED',
  'CONSTRAINT',
  'PRIMARY',
  'UNIQUE',
  'REFERENCES',
  'DEFERRABLE',
  'INITIALLY',
])

/**
 * Extracts a column `DEFAULT <expr>` slice starting at `defaultKeywordByte`
 * (pointing to `DEFAULT`) or after `SET DEFAULT`, stopping at the next
 * top-level column constraint, comma, closing paren, or semicolon.
 */
export const extractDefaultExprSlice = (
  sourceBuf: Buffer,
  exprStartByte: number,
  endByte: number,
  skipDefaultKeyword: boolean,
): string | null => {
  if (exprStartByte < 0 || exprStartByte >= endByte) return null
  let start = skipSpacesAndComments(sourceBuf, exprStartByte, endByte)
  if (skipDefaultKeyword) {
    let kwEnd = start
    while (kwEnd < endByte && isIdentByte(sourceBuf[kwEnd]!)) kwEnd += 1
    const kw = sourceBuf.subarray(start, kwEnd).toString('utf8').toUpperCase()
    if (kw !== 'DEFAULT') return null
    start = skipSpacesAndComments(sourceBuf, kwEnd, endByte)
  }
  if (start >= endByte) return null

  let i = start
  let parenDepth = 0
  let caseDepth = 0
  let prevWord = ''
  let prevPrevWord = ''

  while (i < endByte) {
    const skipped = skipSqlNonCode(sourceBuf, i, endByte)
    if (skipped !== -1) {
      i = skipped
      prevPrevWord = prevWord
      prevWord = ''
      continue
    }
    const b = sourceBuf[i]!
    if (b === 0x28) {
      parenDepth += 1
      i += 1
      continue
    }
    if (b === 0x29) {
      if (parenDepth === 0) break
      parenDepth -= 1
      i += 1
      continue
    }
    if (parenDepth === 0 && caseDepth === 0 && (b === 0x2c || b === 0x3b)) {
      break
    }
    if (isIdentByte(b)) {
      let wEnd = i + 1
      while (wEnd < endByte && isIdentByte(sourceBuf[wEnd]!)) wEnd += 1
      const word = sourceBuf.subarray(i, wEnd).toString('utf8').toUpperCase()

      if (parenDepth === 0) {
        if (word === 'CASE') {
          caseDepth += 1
        } else if (word === 'END' && caseDepth > 0) {
          caseDepth -= 1
        } else if (caseDepth === 0) {
          if (COLUMN_CONSTRAINT_BOUNDARY_KEYWORDS.has(word)) {
            break
          }
          if (word === 'NOT' && prevWord !== 'IS') {
            // Look ahead for NOT NULL or NOT DEFERRABLE
            const nextPos = skipSpacesAndComments(sourceBuf, wEnd, endByte)
            let nEnd = nextPos
            while (nEnd < endByte && isIdentByte(sourceBuf[nEnd]!)) nEnd += 1
            const nextWord = sourceBuf
              .subarray(nextPos, nEnd)
              .toString('utf8')
              .toUpperCase()
            if (nextWord === 'NULL' || nextWord === 'DEFERRABLE') {
              break
            }
          }
          if (
            word === 'NULL' &&
            prevWord !== 'IS' &&
            !(prevPrevWord === 'IS' && prevWord === 'NOT') &&
            i > start
          ) {
            break
          }
        }
      }

      prevPrevWord = prevWord
      prevWord = word
      i = wEnd
      continue
    }
    i += 1
  }

  const slice = sourceBuf.subarray(start, i).toString('utf8').trim()
  return slice || null
}

/**
 * Extracts the `WHERE <predicate>` clause of a `CREATE INDEX` statement.
 * In PostgreSQL grammar, `WHERE` is always the final clause of `CREATE INDEX`.
 */
export const extractIndexWhereSlice = (
  sourceBuf: Buffer,
  stmtStartByte: number,
  stmtEndByte: number,
): string | null => {
  let i = stmtStartByte
  let depth = 0
  let whereEndByte = -1

  while (i < stmtEndByte) {
    const skipped = skipSqlNonCode(sourceBuf, i, stmtEndByte)
    if (skipped !== -1) {
      i = skipped
      continue
    }
    const b = sourceBuf[i]!
    if (b === 0x28) {
      depth += 1
      i += 1
      continue
    }
    if (b === 0x29) {
      depth = Math.max(0, depth - 1)
      i += 1
      continue
    }
    if (depth === 0 && isIdentByte(b)) {
      let wEnd = i + 1
      while (wEnd < stmtEndByte && isIdentByte(sourceBuf[wEnd]!)) wEnd += 1
      const word = sourceBuf.subarray(i, wEnd).toString('utf8').toUpperCase()
      if (word === 'WHERE') {
        whereEndByte = wEnd
      }
      i = wEnd
      continue
    }
    i += 1
  }

  if (whereEndByte === -1) return null
  let end = stmtEndByte
  while (
    end > whereEndByte &&
    (isSpaceByte(sourceBuf[end - 1]!) || sourceBuf[end - 1] === 0x3b)
  ) {
    end -= 1
  }
  const raw = sourceBuf.subarray(whereEndByte, end).toString('utf8').trim()
  return raw ? stripRedundantOuterParens(raw) : null
}

/**
 * Extracts an `EXCLUDE ...` constraint body (everything after `EXCLUDE` up to
 * the enclosing `,`, `)`, or `;`).
 */
export const extractExcludeClauseSlice = (
  sourceBuf: Buffer,
  excludeKeywordByte: number,
  endByte: number,
): string | null => {
  if (excludeKeywordByte < 0 || excludeKeywordByte >= endByte) return null
  let start = skipSpacesAndComments(sourceBuf, excludeKeywordByte, endByte)
  let kwEnd = start
  while (kwEnd < endByte && isIdentByte(sourceBuf[kwEnd]!)) kwEnd += 1
  const kw = sourceBuf.subarray(start, kwEnd).toString('utf8').toUpperCase()
  if (kw === 'EXCLUDE') {
    start = skipSpacesAndComments(sourceBuf, kwEnd, endByte)
  }

  let i = start
  let depth = 0
  while (i < endByte) {
    const skipped = skipSqlNonCode(sourceBuf, i, endByte)
    if (skipped !== -1) {
      i = skipped
      continue
    }
    const b = sourceBuf[i]!
    if (b === 0x28) depth += 1
    else if (b === 0x29) {
      if (depth === 0) break
      depth -= 1
    } else if (depth === 0 && (b === 0x2c || b === 0x3b)) {
      break
    }
    i += 1
  }

  const raw = sourceBuf.subarray(start, i).toString('utf8').trim()
  return raw || null
}

/**
 * Finds the minimum non-negative `location` byte offset inside an AST subtree.
 */
export const findMinAstLocation = (node: unknown): number | null => {
  let min: number | null = null
  const visit = (val: unknown): void => {
    if (Array.isArray(val)) {
      for (const item of val) visit(item)
      return
    }
    if (val !== null && typeof val === 'object') {
      const obj = val as Record<string, unknown>
      const loc = obj['location']
      if (typeof loc === 'number' && loc >= 0) {
        if (min === null || loc < min) min = loc
      }
      for (const child of Object.values(obj)) visit(child)
    }
  }
  visit(node)
  return min
}

/**
 * Extracts an expression slice for `IndexElem.expr` or `ALTER TABLE ... SET DEFAULT`
 * using the expression's minimum AST byte location.
 */
export const extractExprSliceAtMinLocation = (
  sourceBuf: Buffer,
  node: PgNode | undefined,
  stmtStartByte: number,
  stmtEndByte: number,
): string | null => {
  const minLoc = findMinAstLocation(node)
  if (minLoc === null || minLoc < stmtStartByte || minLoc >= stmtEndByte) {
    return null
  }

  // Walk backwards over spaces and any immediately enclosing opening `(`
  const start = minLoc
  let scan = minLoc - 1
  while (scan >= stmtStartByte && isSpaceByte(sourceBuf[scan]!)) scan -= 1
  if (scan >= stmtStartByte && sourceBuf[scan] === 0x28) {
    const close = findMatchingCloseParen(sourceBuf, scan, stmtEndByte)
    if (close !== -1) {
      const slice = sourceBuf
        .subarray(scan, close + 1)
        .toString('utf8')
        .trim()
      return slice ? stripRedundantOuterParens(slice) : null
    }
  }

  let i = start
  let depth = 0
  while (i < stmtEndByte) {
    const skipped = skipSqlNonCode(sourceBuf, i, stmtEndByte)
    if (skipped !== -1) {
      i = skipped
      continue
    }
    const b = sourceBuf[i]!
    if (b === 0x28) depth += 1
    else if (b === 0x29) {
      if (depth === 0) break
      depth -= 1
    } else if (depth === 0 && (b === 0x2c || b === 0x3b)) {
      break
    }
    i += 1
  }
  const raw = sourceBuf.subarray(start, i).toString('utf8').trim()
  return raw || null
}
