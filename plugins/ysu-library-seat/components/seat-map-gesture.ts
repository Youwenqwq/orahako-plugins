/**
 * Pure geometry and pointer-gesture helpers for `SeatMapCanvas`.
 */

export interface TransformState {
  readonly scale: number
  readonly x: number
  readonly y: number
}

export interface ViewportRect {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

export const MIN_SCALE = 1
export const MAX_SCALE = 5
export const DRAG_THRESHOLD_PX = 6
export const DEFAULT_TRANSFORM: TransformState = { scale: 1, x: 0, y: 0 }

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

/**
 * Compute clamped translation so zoomed map edges stay reachable without drifting off-screen.
 */
export function clampTranslation(
  viewport: Pick<ViewportRect, "width" | "height"> | null,
  nextScale: number,
  nextX: number,
  nextY: number
): TransformState {
  if (!viewport || nextScale <= MIN_SCALE) {
    return DEFAULT_TRANSFORM
  }
  const maxX = (viewport.width * (nextScale - 1)) / 2 + 120
  const maxY = (viewport.height * (nextScale - 1)) / 2 + 120
  return {
    scale: nextScale,
    x: clamp(nextX, -maxX, maxX),
    y: clamp(nextY, -maxY, maxY),
  }
}

/**
 * Zoom around a specific client coordinate `(clientX, clientY)` inside `viewport`.
 */
export function computeZoomAtPoint(
  current: TransformState,
  viewport: ViewportRect | null,
  targetScale: number,
  clientX: number,
  clientY: number
): TransformState {
  const clampedScale = clamp(targetScale, MIN_SCALE, MAX_SCALE)
  if (!viewport || clampedScale <= MIN_SCALE) {
    return DEFAULT_TRANSFORM
  }
  const cx = clientX - (viewport.left + viewport.width / 2)
  const cy = clientY - (viewport.top + viewport.height / 2)
  const ratio = clampedScale / current.scale
  const nextX = cx - (cx - current.x) * ratio
  const nextY = cy - (cy - current.y) * ratio
  return clampTranslation(viewport, clampedScale, nextX, nextY)
}

/**
 * Compute next scale from a mouse wheel or trackpad delta, normalizing line/page delta modes.
 */
export function computeWheelZoomScale(
  currentScale: number,
  deltaY: number,
  deltaMode: number
): number {
  const multiplier = deltaMode === 1 ? 16 : deltaMode === 2 ? 400 : 1
  const normalized = clamp(deltaY * multiplier, -160, 160)
  const factor = Math.exp(-normalized * 0.0025)
  return clamp(currentScale * factor, MIN_SCALE, MAX_SCALE)
}

/**
 * Only capture pointers once an intentional pan (> 6px while zoomed) or 2-finger pinch begins.
 * Capturing on initial `pointerdown` would redirect desktop `pointerup`/`mouseup` away from
 * child seat buttons and prevent `click` from firing.
 */
export function shouldCaptureDragPointer(
  distancePx: number,
  currentScale: number
): boolean {
  return distancePx > DRAG_THRESHOLD_PX && currentScale > MIN_SCALE
}

/**
 * Fit the floor-plan image cleanly inside the viewport while preserving its aspect ratio.
 */
export function computeFittedStageSize(
  viewport: { readonly width: number; readonly height: number } | null,
  imageRatio: number,
  isMobile: boolean
): { readonly width: number; readonly height: number } | null {
  if (!viewport || viewport.width <= 0 || viewport.height <= 0 || imageRatio <= 0) {
    return null
  }
  const availW = Math.max(200, viewport.width - (isMobile ? 24 : 40))
  const availH = Math.max(160, viewport.height - (isMobile ? 24 : 32))
  const maxW = isMobile ? Math.min(availW, 896) : Math.min(availW, 1080)
  const width = Math.min(maxW, availH * imageRatio)
  return {
    width: Math.round(width),
    height: Math.round(width / imageRatio),
  }
}
