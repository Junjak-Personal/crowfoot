import { LAYOUT_METRICS } from '@crowfoot-v2/schema'
import { pointInBox } from '../geometry.ts'
import type { Box2D, ErdMemo, Point2D, ResizeHandle } from '../types.ts'

export const RESIZE_HANDLES: readonly ResizeHandle[] = [
  'nw',
  'n',
  'ne',
  'e',
  'se',
  's',
  'sw',
  'w',
]

export type MemoHandleRect = {
  readonly handle: ResizeHandle
  readonly box: Box2D
  readonly center: Point2D
}

export const getMemoHandleRects = (
  memo: Pick<ErdMemo, 'x' | 'y' | 'width' | 'height'>,
  zoom: number,
): readonly MemoHandleRect[] => {
  const safeZoom = Math.max(0.15, zoom)
  const size = 10 / safeZoom
  const half = size * 0.5

  const left = memo.x
  const midX = memo.x + memo.width * 0.5
  const right = memo.x + memo.width
  const top = memo.y
  const midY = memo.y + memo.height * 0.5
  const bottom = memo.y + memo.height

  const centers: Readonly<Record<ResizeHandle, Point2D>> = {
    nw: { x: left, y: top },
    n: { x: midX, y: top },
    ne: { x: right, y: top },
    e: { x: right, y: midY },
    se: { x: right, y: bottom },
    s: { x: midX, y: bottom },
    sw: { x: left, y: bottom },
    w: { x: left, y: midY },
  }

  return RESIZE_HANDLES.map((handle) => {
    const center = centers[handle]
    return {
      handle,
      center,
      box: {
        x: center.x - half,
        y: center.y - half,
        width: size,
        height: size,
      },
    }
  })
}

export const hitTestMemoHandle = (
  world: Point2D,
  memo: Pick<ErdMemo, 'x' | 'y' | 'width' | 'height'>,
  zoom: number,
): ResizeHandle | null => {
  const rects = getMemoHandleRects(memo, zoom)
  for (const item of rects) {
    if (pointInBox(world, item.box)) {
      return item.handle
    }
  }
  return null
}

/**
 * Computes resized memo bounds for an 8-direction drag handle while clamping
 * to `LAYOUT_METRICS.MIN_MEMO_WIDTH` and `MIN_MEMO_HEIGHT`.
 */
export const applyMemoResize = (
  start: Box2D,
  handle: ResizeHandle,
  dx: number,
  dy: number,
): Box2D => {
  const minW = LAYOUT_METRICS.MIN_MEMO_WIDTH
  const minH = LAYOUT_METRICS.MIN_MEMO_HEIGHT

  let x = start.x
  let y = start.y
  let width = start.width
  let height = start.height

  if (handle.includes('e')) {
    width = Math.max(minW, start.width + dx)
  }
  if (handle.includes('w')) {
    const maxShift = start.width - minW
    const shift = Math.min(maxShift, dx)
    x = start.x + shift
    width = start.width - shift
  }
  if (handle.includes('s')) {
    height = Math.max(minH, start.height + dy)
  }
  if (handle.includes('n')) {
    const maxShift = start.height - minH
    const shift = Math.min(maxShift, dy)
    y = start.y + shift
    height = start.height - shift
  }

  return {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(width),
    height: Math.round(height),
  }
}

export const cursorForResizeHandle = (handle: ResizeHandle): string => {
  switch (handle) {
    case 'nw':
    case 'se':
      return 'nwse-resize'
    case 'ne':
    case 'sw':
      return 'nesw-resize'
    case 'n':
    case 's':
      return 'ns-resize'
    case 'e':
    case 'w':
      return 'ew-resize'
  }
}
