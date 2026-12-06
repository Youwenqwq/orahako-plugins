import { describe, expect, it } from "vitest"
import {
  clampTransform,
  computeDismissVisual,
  computeDoubleTapTarget,
  computePinchTransform,
  computeWheelZoom,
  DEFAULT_DOUBLE_TAP_SCALE,
  MAX_RUBBER_SCALE,
  MAX_SCALE,
  MIN_RUBBER_SCALE,
  MIN_SCALE,
  rubberband,
  rubberbandTransform,
  shouldDismissOnRelease,
  shouldSwipeGallery,
  VelocityTracker,
  type ViewportBox,
} from "./lightbox-gesture"

const VIEWPORT: ViewportBox = { left: 0, top: 0, width: 400, height: 800 }

describe("lightbox-gesture", () => {
  it("passes through values within bounds and damps overshoots with rubberband", () => {
    expect(rubberband(25, -50, 50)).toBe(25)
    expect(rubberband(-50, -50, 50)).toBe(-50)

    const overHigh = rubberband(150, -50, 50, 100)
    expect(overHigh).toBeGreaterThan(50)
    expect(overHigh).toBeLessThan(150)

    const overLow = rubberband(-150, -50, 50, 100)
    expect(overLow).toBeLessThan(-50)
    expect(overLow).toBeGreaterThan(-150)
  })

  it("clamps pan bounds and snaps translation to zero at min scale", () => {
    const content = { width: 400, height: 300 }
    expect(clampTransform({ scale: 1, x: 120, y: -80 }, VIEWPORT, content)).toEqual({
      scale: 1,
      x: 0,
      y: 0,
    })

    // At 2x, content is 800x600 inside 400x800 viewport -> maxX = 200, maxY = 0
    const clamped = clampTransform({ scale: 2, x: 500, y: 120 }, VIEWPORT, content)
    expect(clamped).toEqual({ scale: 2, x: 200, y: 0 })
  })

  it("keeps pinch focal point locked and avoids NaN when initial distance is zero", () => {
    const content = { width: 400, height: 600 }
    // Anchor at (300, 500) -> offset (+100, +100) from viewport center (200, 400).
    // Doubling distance scales from 1 -> 2; keeping (+100, +100) stationary shifts x/y by (-100, -100).
    const tf = computePinchTransform(
      { dist: 100, midX: 300, midY: 500, scale: 1, x: 0, y: 0 },
      { dist: 200, midX: 300, midY: 500 },
      VIEWPORT,
      content
    )
    expect(tf.scale).toBeCloseTo(2)
    expect(tf.x).toBeCloseTo(-100)
    expect(tf.y).toBeCloseTo(-100)

    // Zero initial distance must remain finite and rubberband safely
    const zeroDist = computePinchTransform(
      { dist: 0, midX: 200, midY: 400, scale: 1, x: 0, y: 0 },
      { dist: 50, midX: 200, midY: 400 },
      VIEWPORT,
      content
    )
    expect(Number.isFinite(zeroDist.scale)).toBe(true)
    expect(zeroDist.scale).toBeLessThanOrEqual(MAX_RUBBER_SCALE)
  })

  it("applies rubberband limits for extreme pinch out and pinch in", () => {
    const content = { width: 400, height: 600 }
    const small = computePinchTransform(
      { dist: 200, midX: 200, midY: 400, scale: 1, x: 0, y: 0 },
      { dist: 20, midX: 200, midY: 400 },
      VIEWPORT,
      content
    )
    expect(small.scale).toBeGreaterThanOrEqual(MIN_RUBBER_SCALE)
    expect(small.scale).toBeLessThan(MIN_SCALE)

    const large = computePinchTransform(
      { dist: 40, midX: 200, midY: 400, scale: 3, x: 0, y: 0 },
      { dist: 400, midX: 200, midY: 400 },
      VIEWPORT,
      content
    )
    expect(large.scale).toBeGreaterThan(MAX_SCALE)
    expect(large.scale).toBeLessThanOrEqual(MAX_RUBBER_SCALE)
  })

  it("adapts double-tap zoom for tall narrow screenshots and resets when zoomed", () => {
    // Tall screenshot fits height 800, so width shrinks to 100px (viewport width / content width = 4x)
    const tallContent = { width: 100, height: 800 }
    const zoomed = computeDoubleTapTarget(200, 120, 1, VIEWPORT, tallContent)
    expect(zoomed.scale).toBe(4)
    // Tapping near top (y=120) should pan downward (positive y) to keep top in view
    expect(zoomed.y).toBeGreaterThan(0)

    // Standard wide image falls back to DEFAULT_DOUBLE_TAP_SCALE
    const wideContent = { width: 400, height: 225 }
    const wideZoom = computeDoubleTapTarget(200, 400, 1, VIEWPORT, wideContent)
    expect(wideZoom.scale).toBe(DEFAULT_DOUBLE_TAP_SCALE)

    // Double-tapping while zoomed in returns to 1x centered
    expect(computeDoubleTapTarget(200, 400, 2.5, VIEWPORT, wideContent)).toEqual({
      scale: MIN_SCALE,
      x: 0,
      y: 0,
    })
  })

  it("computes wheel zoom around cursor and resets near 1x", () => {
    const content = { width: 400, height: 600 }
    const up = computeWheelZoom(250, 400, -100, { scale: 1, x: 0, y: 0 }, VIEWPORT, content)
    expect(up.scale).toBeGreaterThan(1)
    expect(up.x).toBeLessThan(0)

    const down = computeWheelZoom(250, 400, 100, { scale: 1.05, x: 10, y: 0 }, VIEWPORT, content)
    expect(down).toEqual({ scale: 1, x: 0, y: 0 })
  })

  it("computes pull-to-dismiss visual progress and release thresholds", () => {
    const visual = computeDismissVisual(40, 180, 800)
    expect(visual.x).toBeCloseTo(14)
    expect(visual.y).toBe(180)
    expect(visual.scale).toBeLessThan(1)
    expect(visual.backdropOpacity).toBeLessThan(1)

    expect(shouldDismissOnRelease(95, 0.1)).toBe(true)
    expect(shouldDismissOnRelease(-95, -0.1)).toBe(true)
    expect(shouldDismissOnRelease(40, 0.8)).toBe(true)
    expect(shouldDismissOnRelease(40, -0.8)).toBe(false)
    expect(shouldDismissOnRelease(40, 0.2)).toBe(false)
  })

  it("evaluates gallery swipe thresholds and boundary guards", () => {
    expect(shouldSwipeGallery(-120, -0.1, 400, 0, 3)).toBe(1)
    expect(shouldSwipeGallery(120, 0.1, 400, 1, 3)).toBe(-1)
    expect(shouldSwipeGallery(-35, -0.7, 400, 1, 3)).toBe(1)
    // Boundary guards
    expect(shouldSwipeGallery(150, 1, 400, 0, 3)).toBe(0)
    expect(shouldSwipeGallery(-150, -1, 400, 2, 3)).toBe(0)
    expect(shouldSwipeGallery(-150, -1, 400, 0, 1)).toBe(0)
  })

  it("tracks recent gesture velocity and ignores stale samples", () => {
    const tracker = new VelocityTracker(100)
    tracker.add(0, 0, 1000)
    tracker.add(60, -30, 1060)
    const v = tracker.velocity(1070)
    expect(v.vx).toBeCloseTo(1)
    expect(v.vy).toBeCloseTo(-0.5)

    // Stale velocity decays to 0
    expect(tracker.velocity(1300)).toEqual({ vx: 0, vy: 0 })
  })

  it("applies pan rubberband damping during overscroll", () => {
    const content = { width: 400, height: 600 }
    const tf = rubberbandTransform({ scale: 2, x: 400, y: 0 }, VIEWPORT, content)
    // maxX at 2x is 200; x=400 is damped past 200 but less than 400
    expect(tf.x).toBeGreaterThan(200)
    expect(tf.x).toBeLessThan(400)
    expect(tf.y).toBe(0)
  })
})
