export type PgStringNode = { readonly String?: { readonly sval?: string } }
export type PgIntegerNode = { readonly Integer?: { readonly ival?: number } }
export type PgFloatNode = { readonly Float?: { readonly fval?: string } }
export type PgBoolNode = { readonly Boolean?: { readonly boolval?: boolean } }
export type PgAStarNode = { readonly A_Star?: Readonly<Record<string, never>> }

export type PgListNode = {
  readonly List?: { readonly items?: readonly PgNode[] }
}

export type PgRangeVar = {
  readonly schemaname?: string
  readonly relname?: string
}

export type PgTypeName = {
  readonly names?: readonly PgStringNode[]
  readonly typmods?: readonly PgNode[]
  readonly arrayBounds?: readonly PgIntegerNode[]
  readonly setof?: boolean
  readonly location?: number
}

export type PgSortBy = {
  readonly node?: PgNode
  readonly sortby_dir?: string
  readonly sortby_nulls?: string
  readonly useOp?: readonly PgStringNode[]
  readonly location?: number
}

export type PgIndexElem = {
  readonly name?: string
  readonly expr?: PgNode
  readonly collation?: readonly PgStringNode[]
  readonly opclass?: readonly PgStringNode[]
  readonly ordering?: string
  readonly nulls_ordering?: string
}

export type PgConstraint = {
  readonly contype?: string
  readonly conname?: string
  readonly keys?: readonly PgStringNode[]
  readonly fk_attrs?: readonly PgStringNode[]
  readonly pk_attrs?: readonly PgStringNode[]
  readonly pktable?: PgRangeVar
  readonly fk_upd_action?: string
  readonly fk_del_action?: string
  readonly raw_expr?: PgNode
  readonly generated_when?: string
  readonly access_method?: string
  readonly exclusions?: readonly PgListNode[]
  readonly where_clause?: PgNode
  readonly location?: number
}

export type PgColumnDef = {
  readonly colname?: string
  readonly typeName?: PgTypeName
  readonly constraints?: readonly { readonly Constraint?: PgConstraint }[]
  readonly location?: number
}

export type PgTableElt = {
  readonly ColumnDef?: PgColumnDef
  readonly Constraint?: PgConstraint
}

export type PgCreateStmt = {
  readonly relation?: PgRangeVar
  readonly tableElts?: readonly PgTableElt[]
}

export type PgAlterTableCmd = {
  readonly subtype?: string
  readonly name?: string
  readonly def?: PgNode
}

export type PgAlterTableStmt = {
  readonly relation?: PgRangeVar
  readonly cmds?: readonly { readonly AlterTableCmd?: PgAlterTableCmd }[]
}

export type PgRenameStmt = {
  readonly renameType?: string
  readonly relation?: PgRangeVar
  readonly subname?: string
  readonly newname?: string
}

export type PgIndexStmt = {
  readonly idxname?: string
  readonly relation?: PgRangeVar
  readonly accessMethod?: string
  readonly indexParams?: readonly { readonly IndexElem?: PgIndexElem }[]
  readonly whereClause?: PgNode
  readonly unique?: boolean
}

export type PgDropStmt = {
  readonly objects?: readonly PgNode[]
  readonly removeType?: string
}

export type PgCreateEnumStmt = {
  readonly typeName?: readonly PgStringNode[]
  readonly vals?: readonly PgStringNode[]
}

export type PgAlterEnumStmt = {
  readonly typeName?: readonly PgStringNode[]
  readonly newVal?: string
}

export type PgCreateExtensionStmt = {
  readonly extname?: string
}

export type PgCommentStmt = {
  readonly objtype?: string
  readonly object?: PgNode
  readonly comment?: string
}

export type PgAConst = {
  readonly ival?: { readonly ival?: number }
  readonly fval?: { readonly fval?: string }
  readonly sval?: { readonly sval?: string }
  readonly boolval?: { readonly boolval?: boolean }
  readonly bsval?: { readonly bsval?: string }
  readonly isnull?: boolean
  readonly location?: number
}

export type PgCaseWhen = {
  readonly expr?: PgNode
  readonly result?: PgNode
  readonly location?: number
}

export type PgAIndices = {
  readonly is_slice?: boolean
  readonly lidx?: PgNode
  readonly uidx?: PgNode
}

export type PgFuncCall = {
  readonly funcname?: readonly PgStringNode[]
  readonly args?: readonly PgNode[]
  readonly agg_order?: readonly { readonly SortBy?: PgSortBy }[]
  readonly agg_filter?: PgNode
  readonly agg_within_group?: boolean
  readonly agg_star?: boolean
  readonly agg_distinct?: boolean
  readonly func_variadic?: boolean
  readonly funcformat?: string
  readonly over?: unknown
  readonly location?: number
}

export type PgNode = {
  readonly String?: { readonly sval?: string }
  readonly Integer?: { readonly ival?: number }
  readonly A_Star?: Readonly<Record<string, never>>
  readonly List?: { readonly items?: readonly PgNode[] }
  readonly ColumnDef?: PgColumnDef
  readonly Constraint?: PgConstraint
  readonly IndexElem?: PgIndexElem
  readonly A_Const?: PgAConst
  readonly ColumnRef?: {
    readonly fields?: readonly (PgStringNode | PgAStarNode)[]
    readonly location?: number
  }
  readonly TypeCast?: {
    readonly arg?: PgNode
    readonly typeName?: PgTypeName
    readonly location?: number
  }
  readonly FuncCall?: PgFuncCall
  readonly A_Expr?: {
    readonly kind?: string
    readonly name?: readonly PgStringNode[]
    readonly lexpr?: PgNode
    readonly rexpr?: PgNode
    readonly location?: number
  }
  readonly BoolExpr?: {
    readonly boolop?: string
    readonly args?: readonly PgNode[]
    readonly location?: number
  }
  readonly NullTest?: {
    readonly arg?: PgNode
    readonly nulltesttype?: string
    readonly location?: number
  }
  readonly BooleanTest?: {
    readonly arg?: PgNode
    readonly booltesttype?: string
    readonly location?: number
  }
  readonly CaseExpr?: {
    readonly arg?: PgNode
    readonly args?: readonly { readonly CaseWhen?: PgCaseWhen }[]
    readonly defresult?: PgNode
    readonly location?: number
  }
  readonly CoalesceExpr?: {
    readonly args?: readonly PgNode[]
    readonly location?: number
  }
  readonly MinMaxExpr?: {
    readonly op?: string
    readonly args?: readonly PgNode[]
    readonly location?: number
  }
  readonly A_ArrayExpr?: {
    readonly elements?: readonly PgNode[]
    readonly location?: number
  }
  readonly CollateClause?: {
    readonly arg?: PgNode
    readonly collname?: readonly PgStringNode[]
    readonly location?: number
  }
  readonly A_Indirection?: {
    readonly arg?: PgNode
    readonly indirection?: readonly (
      | { readonly A_Indices?: PgAIndices }
      | PgStringNode
      | PgAStarNode
    )[]
  }
  readonly RowExpr?: {
    readonly args?: readonly PgNode[]
    readonly row_format?: string
    readonly location?: number
  }
  readonly NamedArgExpr?: {
    readonly arg?: PgNode
    readonly name?: string
    readonly location?: number
  }
  readonly SQLValueFunction?: {
    readonly op?: string
    readonly typmod?: number
    readonly location?: number
  }
}

export type PgRawStmt = {
  readonly stmt: Readonly<Record<string, unknown>>
  readonly stmt_location?: number
  readonly stmt_len?: number
}

export type PgParseResponse = {
  readonly parse_tree?: { readonly stmts?: readonly PgRawStmt[] }
  readonly error?: {
    readonly message?: string
    readonly cursorpos?: number
  } | null
}
