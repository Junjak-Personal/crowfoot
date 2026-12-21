import { describe, expect, it } from 'vitest'
import {
  computeFitCamera,
  computeLabelCounterScale,
  panCamera,
  resolveLodTier,
  screenToWorld,
  worldToScreen,
  zoomCameraAt,
} from '../camera.ts'

describe('camera', () => {
  it('round-trips screenToWorld and worldToScreen accurately', () => {
    const cam = { x: -240, y: 125, zoom: 0.65 }
    const world = { x: 420.5, y: -88.25 }
    const screen = worldToScreen(world, cam)
    const back = screenToWorld(screen, cam)

    expect(back.x).toBeCloseTo(world.x, 6)
    expect(back.y).toBeCloseTo(world.y, 6)
  })

  it('keeps the world point under the cursor fixed during zoomCameraAt', () => {
    const cam = { x: 100, y: -50, zoom: 0.8 }
    const cursor = { x: 640, y: 360 }
    const beforeWorld = screenToWorld(cursor, cam)

    const zoomed = zoomCameraAt(cam, 1.6, cursor)
    const afterWorld = screenToWorld(cursor, zoomed)

    expect(afterWorld.x).toBeCloseTo(beforeWorld.x, 6)
    expect(afterWorld.y).toBeCloseTo(beforeWorld.y, 6)
  })

  it('pans linearly in screen space and fits bounds inside viewport', () => {
    const moved = panCamera({ x: 10, y: 20, zoom: 0.5 }, 30, -15)
    expect(moved).toEqual({ x: 40, y: 5, zoom: 0.5 })

    const fitted = computeFitCamera(
      { x: 0, y: 0, width: 2000, height: 1000 },
      1000,
      500,
      50,
    )
    const tl = worldToScreen({ x: 0, y: 0 }, fitted)
    const br = worldToScreen({ x: 2000, y: 1000 }, fitted)
    expect(tl.x).toBeGreaterThanOrEqual(49)
    expect(tl.y).toBeGreaterThanOrEqual(49)
    expect(br.x).toBeLessThanOrEqual(951)
    expect(br.y).toBeLessThanOrEqual(451)
  })

  it('resolves 3-tier LOD and caps counter-scale cleanly', () => {
    expect(resolveLodTier(1.0)).toBe('full')
    expect(resolveLodTier(0.35)).toBe('table-name')
    expect(resolveLodTier(0.15)).toBe('group-only')

    expect(computeLabelCounterScale(1.0)).toBe(1)
    expect(computeLabelCounterScale(0.45)).toBeCloseTo(2, 3)
    expect(computeLabelCounterScale(0.1)).toBeLessThanOrEqual(3.2)
  })
})
