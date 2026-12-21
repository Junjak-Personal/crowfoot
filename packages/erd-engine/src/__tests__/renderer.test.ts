import { describe, expect, it } from 'vitest'
import { buildBezierCurve, sampleCubicBezier } from '../renderer.ts'

describe('renderer bezier helpers', () => {
  it('evaluates cubic bezier endpoints cleanly at t=0 and t=1', () => {
    const curve = buildBezierCurve({
      source: { x: 200, y: 100 },
      target: { x: 500, y: 240 },
      sourceSide: 'right',
      targetSide: 'left',
    })

    const start = sampleCubicBezier(curve, 0)
    const mid = sampleCubicBezier(curve, 0.5)
    const end = sampleCubicBezier(curve, 1)

    expect(start.x).toBeCloseTo(curve.p0.x, 5)
    expect(start.y).toBeCloseTo(curve.p0.y, 5)
    expect(end.x).toBeCloseTo(curve.p3.x, 5)
    expect(end.y).toBeCloseTo(curve.p3.y, 5)
    expect(mid.x).toBeCloseTo((curve.p0.x + curve.p3.x) * 0.5, 5)
    expect(mid.y).toBeCloseTo((curve.p0.y + curve.p3.y) * 0.5, 5)
  })
})
