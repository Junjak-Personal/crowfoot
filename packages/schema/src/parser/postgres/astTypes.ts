export type PgStringNode = { readonly String?: { readonly sval?: string } }
export type PgIntegerNode = { readonly Integer?: { readonly ival?: number } }
export type PgFloatNode = { readonly Float?: { readonly fval?: string } }
export type PgBoolNode = { readonly Boolean?: { readonly boolval?: boolean } }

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
}

export type PgColumnDef = {
  readonly colname?: string
  readonly typeName?: PgTypeName
  readonly constraints?: readonly { readonly Constraint?: PgConstraint }[]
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

export type PgIndexElem = {
  readonly name?: string
  readonly expr?: PgNode
}

export type PgIndexStmt = {
  readonly idxname?: string
  readonly relation?: PgRangeVar
  readonly accessMethod?: string
  readonly indexParams?: readonly { readonly IndexElem?: PgIndexElem }[]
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
  readonly isnull?: boolean
}

export type PgNode = {
  readonly String?: { readonly sval?: string }
  readonly Integer?: { readonly ival?: number }
  readonly List?: { readonly items?: readonly PgNode[] }
  readonly ColumnDef?: PgColumnDef
  readonly Constraint?: PgConstraint
  readonly A_Const?: PgAConst
  readonly ColumnRef?: { readonly fields?: readonly PgStringNode[] }
  readonly TypeCast?: { readonly arg?: PgNode; readonly typeName?: PgTypeName }
  readonly FuncCall?: {
    readonly funcname?: readonly PgStringNode[]
    readonly args?: readonly PgNode[]
    readonly agg_star?: boolean
  }
  readonly A_Expr?: {
    readonly kind?: string
    readonly name?: readonly PgStringNode[]
    readonly lexpr?: PgNode
    readonly rexpr?: PgNode
  }
  readonly BoolExpr?: {
    readonly boolop?: string
    readonly args?: readonly PgNode[]
  }
  readonly NullTest?: {
    readonly arg?: PgNode
    readonly nulltesttype?: string
  }
  readonly A_ArrayExpr?: {
    readonly elements?: readonly PgNode[]
  }
  readonly SQLValueFunction?: {
    readonly op?: string
  }
  readonly CoalesceExpr?: {
    readonly args?: readonly PgNode[]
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
