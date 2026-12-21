import type { Point2D } from './types.ts'

export type MarkerKind = 'one' | 'zero-or-one' | 'zero-or-many'

/**
 * Clean-room geometric Canvas2D crow's foot notation renderer.
 * Draws directly in local coordinates where (0, 0) is the port attachment point
 * on the table edge and +X points outward along the curve toward the opposite table.
 */
export const drawCrowfootMarker = (
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  anchor: Point2D,
  outwardDirection: 1 | -1,
  kind: MarkerKind,
  strokeColor: string,
  fillBg: string,
  lineWidth: number,
): void => {
  ctx.save()
  ctx.translate(anchor.x, anchor.y)
  if (outwardDirection === -1) {
    ctx.scale(-1, 1)
  }

  ctx.strokeStyle = strokeColor
  ctx.fillStyle = fillBg
  ctx.lineWidth = lineWidth
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  if (kind === 'one') {
    ctx.beginPath()
    ctx.moveTo(0, 0)
    ctx.lineTo(14, 0)
    ctx.moveTo(6, -5.5)
    ctx.lineTo(6, 5.5)
    ctx.moveTo(10, -5.5)
    ctx.lineTo(10, 5.5)
    ctx.stroke()
    ctx.restore()
    return
  }

  if (kind === 'zero-or-one') {
    ctx.beginPath()
    ctx.moveTo(0, 0)
    ctx.lineTo(18, 0)
    ctx.moveTo(6, -5.5)
    ctx.lineTo(6, 5.5)
    ctx.stroke()

    ctx.beginPath()
    ctx.arc(13, 0, 3.6, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
    ctx.restore()
    return
  }

  // zero-or-many: three-prong crow's foot touching the table edge + zero ring behind it
  ctx.beginPath()
  ctx.moveTo(0, -6)
  ctx.lineTo(11, 0)
  ctx.lineTo(0, 6)
  ctx.moveTo(0, 0)
  ctx.lineTo(20, 0)
  ctx.stroke()

  ctx.beginPath()
  ctx.arc(15, 0, 3.6, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()
  ctx.restore()
}
