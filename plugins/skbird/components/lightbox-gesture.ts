export interface Transform {
  scale: number
  x: number
  y: number
}

export interface RectSize {
  width: number
  height: number
}

export interface ViewportBox {
  left: number
  top: number
  width: number
  height: number
}

export interface PinchStart {
  dist: number
  midX: number
  midY: number
  scale: number
  x: number
  y: number
}

export const MIN_SCALE = 1
export const MAX_SCALE = 5
export const MIN_RUBBER_SCALE = 0.65
export const MAX_RUBBER_SCALE = 6.5
export const DEFAULT_DOUBLE_TAP_SCALE = 2.5
export const DOUBLE_TAP_MS = 260
export const DOUBLE_TAP_DIST_PX = 40
export const TAP_SLOP_PX = 10
export const LONG_PRESS_SLOP_PX = 12
export const LONG_PRESS_MS = 500
export const DISMISS_DRAG_THRESHOLD_PX = 90
export const DISMISS_VELOCITY_THRESHOLD = 0.65
export const SWIPE_NAV_THRESHOLD_PX = 64
export const SWIPE_NAV_THRESHOLD_RATIO = 0.22
export const SWIPE_NAV_VELOCITY = 0.45
export const SLIDE_GAP_PX = 16

export const DEFAULT_TRANSFORM: Transform = { scale: MIN_SCALE, x: 0, y: 0 }

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/**
 * iOS-style rubberband damping when a value overshoots `[min, max]`.
 * Values inside `[min, max]` pass through unmodified.
 */
export function rubberband(value: number, min: number, max: number, dimension = 300): number {
  if (value >= min && value <= max) return value
  const overshoot = value < min ? min - value : value - max
  const dim = Math.max(dimension, 1)
  const damped = (overshoot * dim) / (overshoot + dim * 1.8)
  return value < min ? min - damped : max + damped
}

export function rubberbandScale(rawScale: number): number {
  if (rawScale < MIN_SCALE) {
    return Math.max(MIN_RUBBER_SCALE, rubberband(rawScale, MIN_SCALE, MAX_SCALE, 0.5))
  }
  if (rawScale > MAX_SCALE) {
    return Math.min(MAX_RUBBER_SCALE, rubberband(rawScale, MIN_SCALE, MAX_SCALE, 2))
  }
  return rawScale
}

export function computePanBounds(
  view: RectSize,
  content: RectSize,
  scale: number
): { maxX: number; maxY: number } {
  return {
    maxX: Math.max(0, (content.width * scale - view.width) / 2),
    maxY: Math.max(0, (content.height * scale - view.height) / 2),
  }
}

export function clampTransform(tf: Transform, view: RectSize, content: RectSize): Transform {
  const scale = clamp(tf.scale, MIN_SCALE, MAX_SCALE)
  if (scale <= MIN_SCALE + 0.005) {
    return { scale: MIN_SCALE, x: 0, y: 0 }
  }
  const { maxX, maxY } = computePanBounds(view, content, scale)
  return {
    scale,
    x: clamp(tf.x, -maxX, maxX),
    y: clamp(tf.y, -maxY, maxY),
  }
}

export function rubberbandTransform(tf: Transform, view: RectSize, content: RectSize): Transform {
  const scale = rubberbandScale(tf.scale)
  const { maxX, maxY } = computePanBounds(view, content, Math.max(scale, MIN_SCALE))
  return {
    scale,
    x: rubberband(tf.x, -maxX, maxX, Math.max(view.width * 0.28, 80)),
    y: rubberband(tf.y, -maxY, maxY, Math.max(view.height * 0.28, 80)),
  }
}

/**
 * Maps an anchor point moving from `(anchorX, anchorY)` at `start.scale`
 * to `(currentX, currentY)` at `nextScale` around viewport center.
 */
export function zoomTransformAtPoint(
  start: Transform,
  nextScale: number,
  anchorX: number,
  anchorY: number,
  currentX: number,
  currentY: number,
  viewport: ViewportBox
): Transform {
  const cx = viewport.left + viewport.width / 2
  const cy = viewport.top + viewport.height / 2
  const ratio = nextScale / Math.max(start.scale, 0.01)
  const vx0 = anchorX - cx
  const vy0 = anchorY - cy
  const vx1 = currentX - cx
  const vy1 = currentY - cy
  return {
    scale: nextScale,
    x: vx1 - (vx0 - start.x) * ratio,
    y: vy1 - (vy0 - start.y) * ratio,
  }
}

export function computePinchTransform(
  start: PinchStart,
  cur: { dist: number; midX: number; midY: number },
  viewport: ViewportBox,
  content: RectSize
): Transform {
  const rawScale = start.scale * (Math.max(cur.dist, 1) / Math.max(start.dist, 1))
  const scale = rubberbandScale(rawScale)
  const unClamped = zoomTransformAtPoint(
    { scale: start.scale, x: start.x, y: start.y },
    scale,
    start.midX,
    start.midY,
    cur.midX,
    cur.midY,
    viewport
  )
  const { maxX, maxY } = computePanBounds(viewport, content, Math.max(scale, MIN_SCALE))
  return {
    scale,
    x: rubberband(unClamped.x, -maxX, maxX, Math.max(viewport.width * 0.32, 96)),
    y: rubberband(unClamped.y, -maxY, maxY, Math.max(viewport.height * 0.32, 96)),
  }
}

/**
 * Adaptive double-tap zoom: tall/narrow images zoom at least to fill viewport width
 * (up to MAX_SCALE) so vertical long screenshots become readable in one tap.
 */
export function computeDoubleTapTarget(
  clientX: number,
  clientY: number,
  currentScale: number,
  viewport: ViewportBox,
  content: RectSize
): Transform {
  if (currentScale > MIN_SCALE + 0.05) {
    return { ...DEFAULT_TRANSFORM }
  }
  const fitWidthScale =
    content.width > 0 && viewport.width > 0
      ? viewport.width / content.width
      : DEFAULT_DOUBLE_TAP_SCALE
  const targetScale = clamp(Math.max(DEFAULT_DOUBLE_TAP_SCALE, fitWidthScale), MIN_SCALE, MAX_SCALE)
  const raw = zoomTransformAtPoint(
    DEFAULT_TRANSFORM,
    targetScale,
    clientX,
    clientY,
    clientX,
    clientY,
    viewport
  )
  return clampTransform(raw, viewport, content)
}

export function computeWheelZoom(
  clientX: number,
  clientY: number,
  deltaY: number,
  current: Transform,
  viewport: ViewportBox,
  content: RectSize
): Transform {
  const factor = deltaY < 0 ? 1.18 : 1 / 1.18
  const nextScale = clamp(current.scale * factor, MIN_SCALE, MAX_SCALE)
  if (nextScale <= MIN_SCALE + 0.01) {
    return { ...DEFAULT_TRANSFORM }
  }
  const raw = zoomTransformAtPoint(current, nextScale, clientX, clientY, clientX, clientY, viewport)
  return clampTransform(raw, viewport, content)
}

export function computeDismissVisual(
  dx: number,
  dy: number,
  viewportHeight: number
): { x: number; y: number; scale: number; backdropOpacity: number } {
  const progress = clamp(Math.abs(dy) / Math.max(viewportHeight * 0.45, 220), 0, 1)
  return {
    x: dx * 0.35,
    y: dy,
    scale: 1 - progress * 0.18,
    backdropOpacity: Math.max(0.12, 1 - progress * 0.88),
  }
}

export function shouldDismissOnRelease(dy: number, vy: number): boolean {
  if (Math.abs(dy) >= DISMISS_DRAG_THRESHOLD_PX) return true
  return (
    Math.abs(dy) >= 28 &&
    Math.sign(dy) === Math.sign(vy) &&
    Math.abs(vy) >= DISMISS_VELOCITY_THRESHOLD
  )
}

export function shouldSwipeGallery(
  dx: number,
  vx: number,
  viewportWidth: number,
  currentIndex: number,
  count: number
): -1 | 0 | 1 {
  if (count <= 1) return 0
  const distThreshold = Math.max(SWIPE_NAV_THRESHOLD_PX, viewportWidth * SWIPE_NAV_THRESHOLD_RATIO)
  if ((dx > distThreshold || (dx > 24 && vx > SWIPE_NAV_VELOCITY)) && currentIndex > 0) {
    return -1
  }
  if ((dx < -distThreshold || (dx < -24 && vx < -SWIPE_NAV_VELOCITY)) && currentIndex < count - 1) {
    return 1
  }
  return 0
}

export interface VelocitySample {
  x: number
  y: number
  t: number
}

export class VelocityTracker {
  private samples: VelocitySample[] = []
  private readonly windowMs: number

  constructor(windowMs = 110) {
    this.windowMs = windowMs
  }

  reset(): void {
    this.samples = []
  }

  add(x: number, y: number, t: number): void {
    this.samples.push({ x, y, t })
    const cutoff = t - this.windowMs
    while (this.samples.length > 2 && this.samples[0]!.t < cutoff) {
      this.samples.shift()
    }
  }

  velocity(now?: number): { vx: number; vy: number } {
    if (this.samples.length < 2) return { vx: 0, vy: 0 }
    const last = this.samples[this.samples.length - 1]!
    if (now !== undefined && now - last.t > this.windowMs) {
      return { vx: 0, vy: 0 }
    }
    const first = this.samples[0]!
    const dt = last.t - first.t
    if (dt < 8) return { vx: 0, vy: 0 }
    return {
      vx: (last.x - first.x) / dt,
      vy: (last.y - first.y) / dt,
    }
  }
}
