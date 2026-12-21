import { computeFitCamera, resolveLodTier } from './camera.ts'
import { unionBoxes } from './geometry.ts'
import type { Canvas2DRenderer, RenderSceneInput } from './renderer.ts'
import type { Box2D, ErdCamera, LodThresholds } from './types.ts'

export type ExportPngScope = 'whole' | 'viewport'

export type ExportPngOptions = {
  readonly scope: ExportPngScope
  readonly padding?: number
  readonly pixelRatio?: number
  readonly maxSidePx?: number
  readonly maxAreaPx?: number
}

const DEFAULT_MAX_SIDE = 12_288
const DEFAULT_MAX_AREA = 32_000_000

export type ExportSceneSnapshot = Omit<
  RenderSceneInput,
  'width' | 'height' | 'dpr' | 'camera' | 'lodTier' | 'preferVectorTables'
> & {
  readonly viewportWidth: number
  readonly viewportHeight: number
  readonly currentCamera: ErdCamera
  readonly lodThresholds: LodThresholds
  readonly allBoxes: readonly Box2D[]
}

export const exportSceneToPng = async (
  renderer: Canvas2DRenderer,
  snapshot: ExportSceneSnapshot,
  options: ExportPngOptions,
): Promise<Blob> => {
  if (typeof OffscreenCanvas === 'undefined') {
    throw new Error('OffscreenCanvas is unavailable in this environment')
  }

  const padding = options.padding ?? 48
  const desiredRatio = options.pixelRatio ?? 2
  const maxSide = options.maxSidePx ?? DEFAULT_MAX_SIDE
  const maxArea = options.maxAreaPx ?? DEFAULT_MAX_AREA

  let cssWidth: number
  let cssHeight: number
  let exportCamera: ErdCamera

  if (options.scope === 'viewport') {
    cssWidth = Math.max(1, Math.round(snapshot.viewportWidth))
    cssHeight = Math.max(1, Math.round(snapshot.viewportHeight))
    exportCamera = snapshot.currentCamera
  } else {
    const contentBounds = unionBoxes(snapshot.allBoxes)
    if (!contentBounds) {
      throw new Error('Cannot export an empty diagram')
    }
    cssWidth = Math.ceil(contentBounds.width + padding * 2)
    cssHeight = Math.ceil(contentBounds.height + padding * 2)
    exportCamera = computeFitCamera(
      contentBounds,
      cssWidth,
      cssHeight,
      padding,
      1,
    )
  }

  const ratio = Math.min(
    desiredRatio,
    maxSide / Math.max(cssWidth, cssHeight),
    Math.sqrt(maxArea / Math.max(1, cssWidth * cssHeight)),
  )

  const rasterW = Math.max(1, Math.round(cssWidth * ratio))
  const rasterH = Math.max(1, Math.round(cssHeight * ratio))

  const canvas = new OffscreenCanvas(rasterW, rasterH)
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    throw new Error('Failed to acquire 2D context for PNG export')
  }

  const lodTier =
    options.scope === 'whole'
      ? 'full'
      : resolveLodTier(exportCamera.zoom, snapshot.lodThresholds)

  renderer.renderScene(ctx, {
    ...snapshot,
    width: cssWidth,
    height: cssHeight,
    dpr: ratio,
    camera: exportCamera,
    lodTier,
    preferVectorTables: true,
  })

  return canvas.convertToBlob({ type: 'image/png' })
}
