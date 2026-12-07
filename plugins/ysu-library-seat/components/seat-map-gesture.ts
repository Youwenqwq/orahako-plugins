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

export interface MeasuredImageState {
  readonly url: string
  readonly ratio: number
}

export interface Point {
  readonly x: number
  readonly y: number
}

export interface PinchStartState {
  readonly dist: number
  readonly midX: number
  readonly midY: number
  readonly scale: number
  readonly tx: number
  readonly ty: number
}

export interface DragStartState {
  x: number
  y: number
  tx: number
  ty: number
  moved: boolean
}

export const MIN_SCALE = 1
export const MAX_SCALE = 5
export const DRAG_THRESHOLD_PX = 6
export const DEFAULT_IMAGE_RATIO = 16 / 10
export const DEFAULT_TRANSFORM: TransformState = { scale: 1, x: 0, y: 0 }

/**
 * Resolve the active aspect ratio for `mapImageUrl`.
 * Returns `null` while an image URL is still loading/unmeasured so we never force a
 * mismatched fallback aspect ratio with `object-contain` letterboxing onto the stage.
 */
export function resolveActiveImageRatio(
  mapImageUrl: string | null,
  measured: MeasuredImageState | null
): number | null {
  if (!mapImageUrl) {
    return DEFAULT_IMAGE_RATIO
  }
  if (
    measured &&
    measured.url === mapImageUrl &&
    Number.isFinite(measured.ratio) &&
    measured.ratio > 0
  ) {
    return measured.ratio
  }
  return null
}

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
 * Snapshot two-finger pinch anchor coordinates and transform state.
 */
export function createPinchStart(
  p1: Point,
  p2: Point,
  current: TransformState
): PinchStartState {
  const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y)
  return {
    dist: Math.max(dist, 12),
    midX: (p1.x + p2.x) / 2,
    midY: (p1.y + p2.y) / 2,
    scale: current.scale,
    tx: current.x,
    ty: current.y,
  }
}

/**
 * Compute updated pinch-zoom transform keeping the two-finger midpoint anchored.
 */
export function computePinchTransform(
  start: PinchStartState,
  p1: Point,
  p2: Point,
  viewport: ViewportRect | null
): TransformState {
  if (!viewport) {
    return { scale: start.scale, x: start.tx, y: start.ty }
  }
  const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y)
  const midX = (p1.x + p2.x) / 2
  const midY = (p1.y + p2.y) / 2
  const nextScale = clamp(start.scale * (dist / start.dist), MIN_SCALE, MAX_SCALE)
  const ratio = nextScale / start.scale
  const startCx = start.midX - (viewport.left + viewport.width / 2)
  const startCy = start.midY - (viewport.top + viewport.height / 2)
  const curCx = midX - (viewport.left + viewport.width / 2)
  const curCy = midY - (viewport.top + viewport.height / 2)
  const nextX = curCx - (startCx - start.tx) * ratio
  const nextY = curCy - (startCy - start.ty) * ratio
  return clampTranslation(viewport, nextScale, nextX, nextY)
}

/**
 * Create a single-pointer pan baseline (used on initial touch or `2 -> 1` pinch-to-pan handoff).
 */
export function createDragStart(
  point: Point,
  current: TransformState,
  moved = false
): DragStartState {
  return {
    x: point.x,
    y: point.y,
    tx: current.x,
    ty: current.y,
    moved,
  }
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
