import type { PgNode } from './astTypes.ts'
import { extractStringList, formatPgTypeName } from './typeFormatter.ts'

const SQL_VALUE_FUNCTIONS: Readonly<Record<string, string>> = {
  SVFOP_CURRENT_DATE: 'CURRENT_DATE',
  SVFOP_CURRENT_TIME: 'CURRENT_TIME',
  SVFOP_CURRENT_TIME_N: 'CURRENT_TIME',
  SVFOP_CURRENT_TIMESTAMP: 'CURRENT_TIMESTAMP',
  SVFOP_CURRENT_TIMESTAMP_N: 'CURRENT_TIMESTAMP',
  SVFOP_LOCALTIME: 'LOCALTIME',
  SVFOP_LOCALTIMESTAMP: 'LOCALTIMESTAMP',
  SVFOP_CURRENT_ROLE: 'CURRENT_ROLE',
  SVFOP_CURRENT_USER: 'CURRENT_USER',
  SVFOP_USER: 'USER',
  SVFOP_SESSION_USER: 'SESSION_USER',
  SVFOP_CURRENT_CATALOG: 'CURRENT_CATALOG',
  SVFOP_CURRENT_SCHEMA: 'CURRENT_SCHEMA',
}

export const formatPgExpr = (node: PgNode | undefined): string => {
  if (!node) return ''

  if (node.A_Const) {
    const c = node.A_Const
    if (c.isnull) return 'NULL'
    if (c.ival !== undefined) return String(c.ival.ival ?? 0)
    if (c.fval !== undefined) return c.fval.fval ?? '0'
    if (c.boolval !== undefined) return c.boolval.boolval ? 'true' : 'false'
    if (c.sval !== undefined) {
      const escaped = (c.sval.sval ?? '').replaceAll("'", "''")
      return `'${escaped}'`
    }
  }

  if (node.ColumnRef) {
    return extractStringList(node.ColumnRef.fields).join('.')
  }

  if (node.TypeCast) {
    const arg = formatPgExpr(node.TypeCast.arg)
    const type = formatPgTypeName(node.TypeCast.typeName)
    return `${arg}::${type}`
  }

  if (node.FuncCall) {
    const fnName = extractStringList(node.FuncCall.funcname).join('.')
    if (node.FuncCall.agg_star) return `${fnName}(*)`
    const args = (node.FuncCall.args ?? []).map((a) => formatPgExpr(a))
    return `${fnName}(${args.join(', ')})`
  }

  if (node.SQLValueFunction?.op) {
    return (
      SQL_VALUE_FUNCTIONS[node.SQLValueFunction.op] ?? node.SQLValueFunction.op
    )
  }

  if (node.A_Expr) {
    const op = extractStringList(node.A_Expr.name).join('.')
    const left = formatPgExpr(node.A_Expr.lexpr)
    const right = formatPgExpr(node.A_Expr.rexpr)
    if (node.A_Expr.kind === 'AEXPR_IN') {
      const list =
        node.A_Expr.rexpr?.List?.items
          ?.map((i) => formatPgExpr(i))
          .join(', ') ?? right
      const keyword = op === '<>' ? 'NOT IN' : 'IN'
      return `${left} ${keyword} (${list})`
    }
    if (
      node.A_Expr.kind === 'AEXPR_BETWEEN' &&
      node.A_Expr.rexpr?.List?.items
    ) {
      const [lo, hi] = node.A_Expr.rexpr.List.items
      return `${left} BETWEEN ${formatPgExpr(lo)} AND ${formatPgExpr(hi)}`
    }
    if (left && right) return `${left} ${op} ${right}`
    if (right) return `${op}${right}`
    return `${left} ${op}`.trim()
  }

  if (node.BoolExpr) {
    const args = (node.BoolExpr.args ?? []).map((a) => formatPgExpr(a))
    if (node.BoolExpr.boolop === 'NOT_EXPR') {
      return `NOT (${args[0] ?? ''})`
    }
    const op = node.BoolExpr.boolop === 'OR_EXPR' ? ' OR ' : ' AND '
    return args.join(op)
  }

  if (node.NullTest) {
    const arg = formatPgExpr(node.NullTest.arg)
    return node.NullTest.nulltesttype === 'IS_NOT_NULL'
      ? `${arg} IS NOT NULL`
      : `${arg} IS NULL`
  }

  if (node.A_ArrayExpr) {
    const els = (node.A_ArrayExpr.elements ?? []).map((e) => formatPgExpr(e))
    return `ARRAY[${els.join(', ')}]`
  }

  if (node.CoalesceExpr) {
    const args = (node.CoalesceExpr.args ?? []).map((a) => formatPgExpr(a))
    return `COALESCE(${args.join(', ')})`
  }

  if (node.List?.items) {
    return node.List.items.map((i) => formatPgExpr(i)).join(', ')
  }

  return ''
}

export const extractDefaultValue = (
  node: PgNode | undefined,
): string | number | boolean | null => {
  if (!node) return null
  if (node.A_Const) {
    const c = node.A_Const
    if (c.isnull) return null
    if (c.ival !== undefined) return c.ival.ival ?? 0
    if (c.fval !== undefined) {
      const n = Number(c.fval.fval)
      return Number.isFinite(n) ? n : (c.fval.fval ?? null)
    }
    if (c.boolval !== undefined) return Boolean(c.boolval.boolval)
    if (c.sval !== undefined) return c.sval.sval ?? ''
  }
  const formatted = formatPgExpr(node)
  return formatted === '' ? null : formatted
}
