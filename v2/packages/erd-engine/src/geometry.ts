import type {
  Box2D,
  ErdGroup,
  ErdRelation,
  ErdTable,
  GroupMetrics,
  Point2D,
  PortEndpoints,
  TableMetrics,
} from './types.ts'

export const GEOMETRY_CONSTANTS = {
  MIN_TABLE_WIDTH: 220,
  MAX_TABLE_WIDTH: 360,
  HEADER_HEIGHT: 38,
  ROW_HEIGHT: 28,
  HORIZONTAL_PADDING: 14,
  ICON_SLOT_WIDTH: 20,
  NAME_TYPE_GAP: 14,
  DIFF_BADGE_RESERVE: 26,
  GROUP_PADDING: 28,
  GROUP_HEADER_HEIGHT: 28,
  GROUP_HEADER_OFFSET_Y: 8,
  PORT_OFFSET: 1,
} as const

export type TextMeasurer = (text: string, font: string) => number

export const createCanvasTextMeasurer = (): TextMeasurer => {
  const cache = new Map<string, number>()

  let ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null =
    null
  if (typeof OffscreenCanvas !== 'undefined') {
    ctx = new OffscreenCanvas(1, 1).getContext('2d')
  } else if (typeof document !== 'undefined') {
    ctx = document.createElement('canvas').getContext('2d')
  }

  let currentFont = ''

  return (text: string, font: string): number => {
    const key = `${font}\0${text}`
    const cached = cache.get(key)
    if (cached !== undefined) return cached

    let width: number
    if (ctx) {
      if (currentFont !== font) {
        ctx.font = font
        currentFont = font
      }
      width = ctx.measureText(text).width
    } else {
      const sizeMatch = /(\d+(?:\.\d+)?)px/.exec(font)
      const fontSize = sizeMatch?.[1] ? Number(sizeMatch[1]) : 12
      width = text.length * fontSize * 0.6
    }

    cache.set(key, width)
    return width
  }
}

export const computeTableMetrics = (
  table: ErdTable,
  measureText: TextMeasurer,
  fonts: { readonly header: string; readonly column: string; readonly type: string },
): TableMetrics => {
  const headerTextW = measureText(table.name, fonts.header)
  let widest =
    GEOMETRY_CONSTANTS.HORIZONTAL_PADDING * 2 +
    GEOMETRY_CONSTANTS.ICON_SLOT_WIDTH +
    headerTextW +
    GEOMETRY_CONSTANTS.DIFF_BADGE_RESERVE

  const columnIndexByName = new Map<string, number>()
  for (let i = 0; i < table.columns.length; i++) {
    const col = table.columns[i]
    if (!col) continue
    columnIndexByName.set(col.name, i)
    const rowWidth =
      GEOMETRY_CONSTANTS.HORIZONTAL_PADDING * 2 +
      GEOMETRY_CONSTANTS.ICON_SLOT_WIDTH +
      measureText(col.name, fonts.column) +
      GEOMETRY_CONSTANTS.NAME_TYPE_GAP +
      measureText(col.type, fonts.type)
    if (rowWidth > widest) widest = rowWidth
  }

  const width = Math.min(
    GEOMETRY_CONSTANTS.MAX_TABLE_WIDTH,
    Math.max(GEOMETRY_CONSTANTS.MIN_TABLE_WIDTH, Math.ceil(widest)),
  )
  const height =
    GEOMETRY_CONSTANTS.HEADER_HEIGHT +
    table.columns.length * GEOMETRY_CONSTANTS.ROW_HEIGHT

  return {
    tableId: table.id,
    box: { x: table.x, y: table.y, width, height },
    headerHeight: GEOMETRY_CONSTANTS.HEADER_HEIGHT,
    rowHeight: GEOMETRY_CONSTANTS.ROW_HEIGHT,
    columnIndexByName,
  }
}

export const getColumnPortPosition = (
  metrics: TableMetrics,
  columnName: string,
  side: 'left' | 'right',
  collapsedToHeader: boolean,
): Point2D => {
  const x =
    side === 'right'
      ? metrics.box.x + metrics.box.width + GEOMETRY_CONSTANTS.PORT_OFFSET
      : metrics.box.x - GEOMETRY_CONSTANTS.PORT_OFFSET

  if (collapsedToHeader) {
    return { x, y: metrics.box.y + metrics.headerHeight * 0.5 }
  }

  const rowIndex = metrics.columnIndexByName.get(columnName)
  if (rowIndex === undefined) {
    return { x, y: metrics.box.y + metrics.headerHeight * 0.5 }
  }

  const y =
    metrics.box.y +
    metrics.headerHeight +
    (rowIndex + 0.5) * metrics.rowHeight
  return { x, y }
}

export const resolveRelationEndpoints = (
  relation: ErdRelation,
  sourceMetrics: TableMetrics,
  targetMetrics: TableMetrics,
  collapsedToHeader: boolean,
): PortEndpoints => {
  const sourceCenterX = sourceMetrics.box.x + sourceMetrics.box.width * 0.5
  const targetCenterX = targetMetrics.box.x + targetMetrics.box.width * 0.5

  const sourceSide: 'left' | 'right' =
    sourceCenterX <= targetCenterX ? 'right' : 'left'
  const targetSide: 'left' | 'right' =
    sourceCenterX <= targetCenterX ? 'left' : 'right'

  return {
    source: getColumnPortPosition(
      sourceMetrics,
      relation.sourceColumn,
      sourceSide,
      collapsedToHeader,
    ),
    target: getColumnPortPosition(
      targetMetrics,
      relation.targetColumn,
      targetSide,
      collapsedToHeader,
    ),
    sourceSide,
    targetSide,
  }
}

export const computeGroupMetrics = (
  group: ErdGroup,
  tableMetricsMap: ReadonlyMap<string, TableMetrics>,
  tablesById: ReadonlyMap<string, ErdTable>,
  measureText: TextMeasurer,
  headerFont: string,
): GroupMetrics | null => {
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  let changedCount = 0
  let memberCount = 0

  for (const name of group.tableNames) {
    const table = tablesById.get(name)
    if (!table || table.hidden) continue
    const metrics = tableMetricsMap.get(name)
    if (!metrics) continue

    memberCount += 1
    if (table.diff) changedCount += 1

    const { x, y, width, height } = metrics.box
    if (x < minX) minX = x
    if (y < minY) minY = y
    if (x + width > maxX) maxX = x + width
    if (y + height > maxY) maxY = y + height
  }

  if (memberCount === 0) return null

  const pad = GEOMETRY_CONSTANTS.GROUP_PADDING
  const box: Box2D = {
    x: minX - pad,
    y: minY - pad,
    width: maxX - minX + pad * 2,
    height: maxY - minY + pad * 2,
  }

  const chipText = group.name || 'Unnamed group'
  const chipW = Math.ceil(measureText(chipText, headerFont)) + 28 + (changedCount > 0 ? 34 : 0)
  const headerBox: Box2D = {
    x: box.x,
    y: box.y - GEOMETRY_CONSTANTS.GROUP_HEADER_HEIGHT - GEOMETRY_CONSTANTS.GROUP_HEADER_OFFSET_Y,
    width: chipW,
    height: GEOMETRY_CONSTANTS.GROUP_HEADER_HEIGHT,
  }

  return {
    groupId: group.id,
    box,
    headerBox,
    changedCount,
  }
}

export const computeRelationBounds = (endpoints: PortEndpoints): Box2D => {
  const dx = Math.abs(endpoints.target.x - endpoints.source.x)
  const controlPad = Math.max(48, Math.min(180, dx * 0.45))
  const minX = Math.min(endpoints.source.x, endpoints.target.x) - controlPad * 0.35 - 24
  const maxX = Math.max(endpoints.source.x, endpoints.target.x) + controlPad * 0.35 + 24
  const minY = Math.min(endpoints.source.y, endpoints.target.y) - 24
  const maxY = Math.max(endpoints.source.y, endpoints.target.y) + 24
  return {
    x: minX,
    y: minY,
    width: maxX - minX,
    height: maxY - minY,
  }
}

export const unionBoxes = (boxes: readonly Box2D[]): Box2D | null => {
  if (boxes.length === 0) return null
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY

  for (const box of boxes) {
    if (box.x < minX) minX = box.x
    if (box.y < minY) minY = box.y
    if (box.x + box.width > maxX) maxX = box.x + box.width
    if (box.y + box.height > maxY) maxY = box.y + box.height
  }

  return {
    x: minX,
    y: minY,
    width: maxX - minX,
    height: maxY - minY,
  }
}

export const boxesIntersect = (a: Box2D, b: Box2D): boolean =>
  a.x <= b.x + b.width &&
  a.x + a.width >= b.x &&
  a.y <= b.y + b.height &&
  a.y + a.height >= b.y

export const pointInBox = (p: Point2D, box: Box2D): boolean =>
  p.x >= box.x &&
  p.x <= box.x + box.width &&
  p.y >= box.y &&
  p.y <= box.y + box.height
