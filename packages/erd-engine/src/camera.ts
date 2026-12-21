import type {
  Box2D,
  ErdCamera,
  LodThresholds,
  LodTier,
  Point2D,
} from './types.ts'

export const CAMERA_LIMITS = {
  MIN_ZOOM: 0.08,
  MAX_ZOOM: 2.5,
  DEFAULT_TABLE_NAME_ZOOM: 0.42,
  DEFAULT_GROUP_ONLY_ZOOM: 0.2,
  LABEL_HOLD_ZOOM: 0.9,
  MAX_LABEL_SCALE: 3.2,
} as const

export const clampZoom = (zoom: number): number =>
  Math.min(CAMERA_LIMITS.MAX_ZOOM, Math.max(CAMERA_LIMITS.MIN_ZOOM, zoom))

export const screenToWorld = (screen: Point2D, camera: ErdCamera): Point2D => ({
  x: (screen.x - camera.x) / camera.zoom,
  y: (screen.y - camera.y) / camera.zoom,
})

export const worldToScreen = (world: Point2D, camera: ErdCamera): Point2D => ({
  x: world.x * camera.zoom + camera.x,
  y: world.y * camera.zoom + camera.y,
})

export const getViewportWorldBounds = (
  viewportWidth: number,
  viewportHeight: number,
  camera: ErdCamera,
  marginPx = 80,
): Box2D => {
  const topLeft = screenToWorld({ x: -marginPx, y: -marginPx }, camera)
  const bottomRight = screenToWorld(
    { x: viewportWidth + marginPx, y: viewportHeight + marginPx },
    camera,
  )
  return {
    x: topLeft.x,
    y: topLeft.y,
    width: bottomRight.x - topLeft.x,
    height: bottomRight.y - topLeft.y,
  }
}

export const panCamera = (
  camera: ErdCamera,
  deltaScreenX: number,
  deltaScreenY: number,
): ErdCamera => ({
  x: camera.x + deltaScreenX,
  y: camera.y + deltaScreenY,
  zoom: camera.zoom,
})

export const zoomCameraAt = (
  camera: ErdCamera,
  nextZoomRaw: number,
  anchorScreen: Point2D,
): ErdCamera => {
  const nextZoom = clampZoom(nextZoomRaw)
  if (nextZoom === camera.zoom) return camera

  const worldAnchor = screenToWorld(anchorScreen, camera)
  return {
    x: anchorScreen.x - worldAnchor.x * nextZoom,
    y: anchorScreen.y - worldAnchor.y * nextZoom,
    zoom: nextZoom,
  }
}

export const computeFitCamera = (
  bounds: Box2D,
  viewportWidth: number,
  viewportHeight: number,
  paddingPx = 48,
  maxZoom: number = CAMERA_LIMITS.MAX_ZOOM,
): ErdCamera => {
  const safeW = Math.max(1, bounds.width)
  const safeH = Math.max(1, bounds.height)
  const availW = Math.max(1, viewportWidth - paddingPx * 2)
  const availH = Math.max(1, viewportHeight - paddingPx * 2)

  const zoom = clampZoom(Math.min(maxZoom, availW / safeW, availH / safeH))
  const centerX = bounds.x + bounds.width * 0.5
  const centerY = bounds.y + bounds.height * 0.5

  return {
    x: viewportWidth * 0.5 - centerX * zoom,
    y: viewportHeight * 0.5 - centerY * zoom,
    zoom,
  }
}

export const resolveLodTier = (
  zoom: number,
  thresholds: LodThresholds = {
    tableNameZoom: CAMERA_LIMITS.DEFAULT_TABLE_NAME_ZOOM,
    groupOnlyZoom: CAMERA_LIMITS.DEFAULT_GROUP_ONLY_ZOOM,
  },
): LodTier => {
  if (zoom < thresholds.groupOnlyZoom) return 'group-only'
  if (zoom < thresholds.tableNameZoom) return 'table-name'
  return 'full'
}

export const computeLabelCounterScale = (zoom: number): number =>
  Math.min(
    CAMERA_LIMITS.MAX_LABEL_SCALE,
    Math.max(1, CAMERA_LIMITS.LABEL_HOLD_ZOOM / Math.max(0.05, zoom)),
  )

export const easeOutCubic = (t: number): number => 1 - (1 - t) ** 3

export const lerpCamera = (
  from: ErdCamera,
  to: ErdCamera,
  progress: number,
): ErdCamera => {
  const k = easeOutCubic(Math.min(1, Math.max(0, progress)))
  return {
    x: from.x + (to.x - from.x) * k,
    y: from.y + (to.y - from.y) * k,
    zoom: from.zoom + (to.zoom - from.zoom) * k,
  }
}
