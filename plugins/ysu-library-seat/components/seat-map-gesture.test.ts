import { describe, expect, it } from "vitest"
import {
  clampTranslation,
  computeFittedStageSize,
  computeWheelZoomScale,
  computeZoomAtPoint,
  DEFAULT_IMAGE_RATIO,
  DEFAULT_TRANSFORM,
  resolveActiveImageRatio,
  shouldCaptureDragPointer,
} from "./seat-map-gesture"

describe("seat-map-gesture", () => {
  it("never steals pointer capture on click or slight jitter (<= 6px)", () => {
    expect(shouldCaptureDragPointer(0, 1)).toBe(false)
    expect(shouldCaptureDragPointer(4, 2.5)).toBe(false)
    expect(shouldCaptureDragPointer(6, 2.5)).toBe(false)
    expect(shouldCaptureDragPointer(20, 1)).toBe(false)
    expect(shouldCaptureDragPointer(7, 1.5)).toBe(true)
  })

  it("normalizes wheel deltas across pixel, line, and page modes", () => {
    expect(computeWheelZoomScale(1, -100, 0)).toBeGreaterThan(1.2)
    expect(computeWheelZoomScale(2, 100, 0)).toBeLessThan(1.7)
    expect(computeWheelZoomScale(1, -3, 1)).toBeGreaterThan(1.1)
    expect(computeWheelZoomScale(5, -200, 0)).toBe(5)
    expect(computeWheelZoomScale(1, 200, 0)).toBe(1)
  })

  it("zooms around the cursor point and clamps translation at scale 1", () => {
    const vp = { left: 0, top: 0, width: 1000, height: 600 }
    expect(computeZoomAtPoint(DEFAULT_TRANSFORM, vp, 0.5, 500, 300)).toEqual(DEFAULT_TRANSFORM)

    // Zooming at (700, 300) — 200px right of center — keeps that point anchored
    const zoomed = computeZoomAtPoint(DEFAULT_TRANSFORM, vp, 2, 700, 300)
    expect(zoomed.scale).toBe(2)
    expect(zoomed.x).toBe(-200)
    expect(zoomed.y).toBe(0)

    expect(clampTranslation(vp, 1, 99, -99)).toEqual(DEFAULT_TRANSFORM)
  })

  it("fits tall floor plans cleanly inside short desktop viewports without vertical clipping", () => {
    // Desktop laptop viewport 1200x520 with a nearly-square (1.25) floor plan
    const fitted = computeFittedStageSize({ width: 1200, height: 520 }, 1.25, false)
    expect(fitted).not.toBeNull()
    expect(fitted!.height).toBeLessThanOrEqual(520 - 32)
    expect(Math.round(fitted!.width / fitted!.height)).toBe(1)
    expect(fitted!.width).toBe(610)
    expect(fitted!.height).toBe(488)
  })

  it("resolves measured image ratio only for the matching active URL", () => {
    expect(resolveActiveImageRatio(null, null)).toBe(DEFAULT_IMAGE_RATIO)
    expect(resolveActiveImageRatio("data:image/png;base64,room1", null)).toBeNull()
    expect(
      resolveActiveImageRatio("data:image/png;base64,room2", {
        url: "data:image/png;base64,room1",
        ratio: 16 / 9,
      })
    ).toBeNull()
    expect(
      resolveActiveImageRatio("data:image/png;base64,room1", {
        url: "data:image/png;base64,room1",
        ratio: 16 / 9,
      })
    ).toBeCloseTo(16 / 9, 5)
    expect(
      resolveActiveImageRatio("data:image/png;base64,room1", {
        url: "data:image/png;base64,room1",
        ratio: 0,
      })
    ).toBeNull()

    // Wide 16:9 floor plan on desktop viewport preserves exact 16:9 stage aspect
    const wideStage = computeFittedStageSize({ width: 1200, height: 700 }, 16 / 9, false)
    expect(wideStage).toEqual({ width: 1080, height: 608 })
  })
})
