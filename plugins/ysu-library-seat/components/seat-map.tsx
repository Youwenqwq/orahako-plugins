import { Minus, PlugZap, Plus, RotateCcw, X } from "lucide-react"
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { Badge, Button, Skeleton, useIsMobile } from "@orahako/ui-primitives"
import type { SeatDevice, SeatVisualState } from "../types"
import {
  clamp,
  clampTranslation,
  computeFittedStageSize,
  computePinchTransform,
  computeWheelZoomScale,
  computeZoomAtPoint,
  createDragStart,
  createPinchStart,
  DEFAULT_IMAGE_RATIO,
  DEFAULT_TRANSFORM,
  DRAG_THRESHOLD_PX,
  MIN_SCALE,
  resolveActiveImageRatio,
  shouldCaptureDragPointer,
  type DragStartState,
  type MeasuredImageState,
  type PinchStartState,
  type Point,
  type TransformState,
} from "./seat-map-gesture"

const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect

export interface SeatMapItem {
  readonly seat: SeatDevice
  readonly visual: SeatVisualState
  readonly coord: { readonly left: number; readonly top: number } | null
  readonly hasPower: boolean
}

export interface SeatMapCanvasProps {
  readonly roomName: string
  readonly timeSummary: string
  readonly mapImageUrl: string | null
  readonly items: readonly SeatMapItem[]
  readonly loading?: boolean
  readonly gesturesDisabled?: boolean
  readonly emptyMessage?: string
  readonly onBookSeat: (seat: SeatDevice) => void
  readonly labels: {
    readonly powerTag: string
    readonly bookNow: string
    readonly seatStates?: Readonly<Record<SeatVisualState, string>>
  }
}

function seatColorClass(visual: SeatVisualState, selected: boolean): string {
  if (selected) {
    return "bg-primary ring-2 ring-white shadow-md z-20 scale-125"
  }
  switch (visual) {
    case "free":
      return "bg-emerald-500/90 hover:bg-emerald-400 hover:scale-125 hover:z-20"
    case "partial":
      return "bg-amber-400/90"
    case "occupied":
      return "bg-rose-500/80"
    case "viewOnly":
      return "bg-slate-400/60"
    default:
      return "bg-muted-foreground/35"
  }
}

function pointWidthPercent(seat: SeatDevice): number {
  const raw = seat.pointSize?.["1"] ?? 12
  return clamp((raw / 1082) * 100, 0.9, 2.3)
}

/**
 * Full-bleed interactive seat selection map integrated with Orahako's shell scrims:
 * - On mobile, occupies `fixed inset-0 z-10` beneath the shell's z-40 top/bottom scrims
 *   so panning/zooming naturally glides under the blurred header and bottom nav.
 * - Floating controls dock cleanly to `--safe-area-inset-top` and `--mobile-bottom-nav-height`.
 * - No text overlays on seat dots (preserves the crisp printed numbers on the official floor plan).
 */
export function SeatMapCanvas(props: SeatMapCanvasProps) {
  const {
    roomName,
    timeSummary,
    mapImageUrl,
    items,
    loading = false,
    gesturesDisabled = false,
    emptyMessage,
    onBookSeat,
    labels,
  } = props

  const isMobile = useIsMobile()
  const [selectedSeat, setSelectedSeat] = useState<SeatDevice | null>(null)
  const [transform, setTransform] = useState<TransformState>(DEFAULT_TRANSFORM)
  const [animating, setAnimating] = useState(false)
  const [measuredImage, setMeasuredImage] = useState<MeasuredImageState | null>(null)
  const [viewportSize, setViewportSize] = useState<{ width: number; height: number } | null>(null)
  const [viewportEl, setViewportEl] = useState<HTMLDivElement | null>(null)

  const viewportRef = useRef<HTMLDivElement | null>(null)
  const imgRef = useRef<HTMLImageElement | null>(null)
  const setViewportRef = useCallback((node: HTMLDivElement | null) => {
    viewportRef.current = node
    setViewportEl(node)
  }, [])
  const transformRef = useRef<TransformState>(DEFAULT_TRANSFORM)
  transformRef.current = transform
  const gesturesDisabledRef = useRef(gesturesDisabled)
  gesturesDisabledRef.current = gesturesDisabled

  const pointersRef = useRef<Map<number, { x: number; y: number; pointerType: string }>>(new Map())
  const capturedPointersRef = useRef<Set<number>>(new Set())
  const dragStartRef = useRef<DragStartState | null>(null)
  const pinchStartRef = useRef<PinchStartState | null>(null)
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null)
  const suppressClickRef = useRef(false)

  const commitTransform = useCallback((next: TransformState, smooth = false) => {
    transformRef.current = next
    setAnimating(smooth)
    setTransform(next)
  }, [])

  const releasePointerCaptureSafely = useCallback((pointerId: number) => {
    const vp = viewportRef.current
    if (
      vp &&
      capturedPointersRef.current.has(pointerId) &&
      typeof vp.releasePointerCapture === "function"
    ) {
      try {
        if (typeof vp.hasPointerCapture !== "function" || vp.hasPointerCapture(pointerId)) {
          vp.releasePointerCapture(pointerId)
        }
      } catch {
        // Ignore release failures on synthetic or already-released pointers.
      }
    }
    capturedPointersRef.current.delete(pointerId)
  }, [])

  const clearPointers = useCallback(() => {
    for (const pointerId of [...capturedPointersRef.current]) {
      releasePointerCaptureSafely(pointerId)
    }
    capturedPointersRef.current.clear()
    pointersRef.current.clear()
    dragStartRef.current = null
    pinchStartRef.current = null
    suppressClickRef.current = false
  }, [releasePointerCaptureSafely])

  const resetView = useCallback(
    (smooth = true) => {
      commitTransform(DEFAULT_TRANSFORM, smooth)
    },
    [commitTransform]
  )

  const syncImageRatio = useCallback(
    (img: HTMLImageElement | null) => {
      if (!img || !mapImageUrl) return
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        const nextRatio = img.naturalWidth / img.naturalHeight
        setMeasuredImage((prev) =>
          prev && prev.url === mapImageUrl && Math.abs(prev.ratio - nextRatio) < 0.0001
            ? prev
            : { url: mapImageUrl, ratio: nextRatio }
        )
      }
    },
    [mapImageUrl]
  )

  useEffect(() => {
    setSelectedSeat(null)
    commitTransform(DEFAULT_TRANSFORM, false)
    clearPointers()
  }, [clearPointers, commitTransform, roomName])

  // Sync cached / data-URI image dimensions immediately on mount or portal remount
  // so an early `onLoad` can never be overwritten by a reset effect.
  useIsomorphicLayoutEffect(() => {
    const img = imgRef.current
    if (img && img.complete && img.naturalWidth > 0) {
      syncImageRatio(img)
    }
  }, [isMobile, loading, mapImageUrl, syncImageRatio, viewportEl])

  // Observe the active viewport DOM element (re-binds automatically when `isMobile` toggles createPortal)
  useIsomorphicLayoutEffect(() => {
    if (!viewportEl) return
    const syncSize = () => {
      if (viewportEl.clientWidth > 0 && viewportEl.clientHeight > 0) {
        const nextSize = { width: viewportEl.clientWidth, height: viewportEl.clientHeight }
        setViewportSize(nextSize)
        if (transformRef.current.scale > MIN_SCALE) {
          const clamped = clampTranslation(
            nextSize,
            transformRef.current.scale,
            transformRef.current.x,
            transformRef.current.y
          )
          transformRef.current = clamped
          setTransform(clamped)
        }
      }
    }
    syncSize()
    if (typeof ResizeObserver !== "function") return
    const observer = new ResizeObserver(syncSize)
    observer.observe(viewportEl)
    return () => observer.disconnect()
  }, [viewportEl])

  // Escape key clears seat selection on desktop
  useEffect(() => {
    if (!selectedSeat || typeof window === "undefined") return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSelectedSeat(null)
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [selectedSeat])

  // Immediately clear any in-flight pointers when a Drawer opens, layout switches, or window loses focus
  useEffect(() => {
    if (gesturesDisabled) {
      clearPointers()
    }
  }, [clearPointers, gesturesDisabled])

  useEffect(() => {
    clearPointers()
  }, [clearPointers, isMobile])

  useEffect(() => {
    if (typeof window === "undefined") return
    const onBlur = () => clearPointers()
    window.addEventListener("blur", onBlur)
    return () => window.removeEventListener("blur", onBlur)
  }, [clearPointers])

  // Prevent browser/WebView native viewport pinch-zoom on the active map canvas
  useEffect(() => {
    if (!viewportEl) return
    const preventNativeTouchZoom = (e: TouchEvent) => {
      if (!gesturesDisabled) {
        e.preventDefault()
      }
    }
    viewportEl.addEventListener("touchmove", preventNativeTouchZoom, { passive: false })
    return () => {
      viewportEl.removeEventListener("touchmove", preventNativeTouchZoom)
    }
  }, [gesturesDisabled, viewportEl])

  const clampViewportTranslation = useCallback(
    (nextScale: number, nextX: number, nextY: number): TransformState => {
      const vp = viewportRef.current
      return clampTranslation(
        vp ? { width: vp.clientWidth, height: vp.clientHeight } : null,
        nextScale,
        nextX,
        nextY
      )
    },
    []
  )

  const zoomAtPoint = useCallback(
    (targetScale: number, clientX: number, clientY: number, smooth = false) => {
      const vp = viewportRef.current
      const next = computeZoomAtPoint(
        transformRef.current,
        vp ? vp.getBoundingClientRect() : null,
        targetScale,
        clientX,
        clientY
      )
      commitTransform(next, smooth)
    },
    [commitTransform]
  )

  // Native non-passive wheel listener bound to the active viewport node so desktop zoom
  // survives responsive portal switches (`desktop -> mobile -> desktop`) without leaking scroll.
  useEffect(() => {
    if (!viewportEl) return
    const onWheel = (e: WheelEvent) => {
      if (gesturesDisabledRef.current) return
      e.preventDefault()
      const nextScale = computeWheelZoomScale(transformRef.current.scale, e.deltaY, e.deltaMode)
      zoomAtPoint(nextScale, e.clientX, e.clientY, false)
    }
    viewportEl.addEventListener("wheel", onWheel, { passive: false })
    return () => {
      viewportEl.removeEventListener("wheel", onWheel)
    }
  }, [viewportEl, zoomAtPoint])

  const capturePointerSafely = (pointerId: number) => {
    const vp = viewportRef.current
    if (!vp || capturedPointersRef.current.has(pointerId)) return
    if (typeof vp.setPointerCapture !== "function") return
    try {
      vp.setPointerCapture(pointerId)
      capturedPointersRef.current.add(pointerId)
    } catch {
      // Ignore capture failures on synthetic or already-released pointers.
    }
  }

  const removePointer = useCallback(
    (pointerId: number, treatAsDrag = false): { endedAll: boolean; wasDrag: boolean } => {
      const hadPointer = pointersRef.current.delete(pointerId)
      releasePointerCaptureSafely(pointerId)
      if (!hadPointer) {
        return { endedAll: false, wasDrag: false }
      }
      if (pointersRef.current.size === 1) {
        // Transition smoothly from 2-finger pinch to 1-finger pan without dropping the gesture
        if (pinchStartRef.current) {
          const [remaining] = [...pointersRef.current.values()]
          if (remaining) {
            dragStartRef.current = createDragStart(remaining, transformRef.current, true)
          }
          pinchStartRef.current = null
          suppressClickRef.current = true
        }
        return { endedAll: false, wasDrag: false }
      }
      if (pointersRef.current.size < 2) {
        pinchStartRef.current = null
      }
      if (pointersRef.current.size === 0) {
        const wasDrag = treatAsDrag || (dragStartRef.current?.moved ?? false)
        dragStartRef.current = null
        return { endedAll: true, wasDrag }
      }
      return { endedAll: false, wasDrag: false }
    },
    [releasePointerCaptureSafely]
  )

  // Window-level safety net so touches/clicks released outside the viewport never leave ghost pointers
  useEffect(() => {
    if (typeof window === "undefined") return
    const onWindowPointerEnd = (e: PointerEvent) => {
      if (!pointersRef.current.has(e.pointerId)) return
      const { endedAll } = removePointer(e.pointerId, true)
      if (endedAll) {
        setTimeout(() => {
          suppressClickRef.current = false
        }, 0)
      }
    }
    const onWindowTouchEnd = (e: TouchEvent) => {
      if (e.touches.length > 0) return
      let removedTouch = false
      for (const [pid, info] of [...pointersRef.current.entries()]) {
        if (info.pointerType !== "mouse") {
          removePointer(pid, true)
          removedTouch = true
        }
      }
      if (removedTouch && pointersRef.current.size === 0) {
        setTimeout(() => {
          suppressClickRef.current = false
        }, 0)
      }
    }
    window.addEventListener("pointerup", onWindowPointerEnd)
    window.addEventListener("pointercancel", onWindowPointerEnd)
    window.addEventListener("touchend", onWindowTouchEnd, { passive: true })
    window.addEventListener("touchcancel", onWindowTouchEnd, { passive: true })
    return () => {
      window.removeEventListener("pointerup", onWindowPointerEnd)
      window.removeEventListener("pointercancel", onWindowPointerEnd)
      window.removeEventListener("touchend", onWindowTouchEnd)
      window.removeEventListener("touchcancel", onWindowTouchEnd)
    }
  }, [removePointer])

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (gesturesDisabled) return
    if (e.pointerType === "mouse" && e.button !== 0) return
    // Do NOT call setPointerCapture on initial pointerdown: capturing on the parent
    // container redirects pointerup/mouseup away from child seat buttons and suppresses
    // their click events. On touch, implicit capture + touch-none handles tracking without
    // triggering WebView/Safari lostpointercapture drops.
    setAnimating(false)
    if (e.pointerType === "mouse") {
      // A mouse only ever has one active pointer; purge any stale pointer state first.
      for (const pid of [...capturedPointersRef.current]) {
        releasePointerCaptureSafely(pid)
      }
      pointersRef.current.clear()
    } else if (pointersRef.current.size >= 2 && !pointersRef.current.has(e.pointerId)) {
      // Ignore extra fingers (e.g. accidental palm edge) instead of breaking an active pinch.
      return
    }
    pointersRef.current.set(e.pointerId, {
      x: e.clientX,
      y: e.clientY,
      pointerType: e.pointerType,
    })
    const pts = [...pointersRef.current.values()]
    if (pts.length === 1) {
      dragStartRef.current = createDragStart(
        { x: e.clientX, y: e.clientY },
        transformRef.current,
        false
      )
      pinchStartRef.current = null
      suppressClickRef.current = false
    } else if (pts.length === 2) {
      const [p1, p2] = pts
      if (p1 && p2) {
        pinchStartRef.current = createPinchStart(p1, p2, transformRef.current)
        dragStartRef.current = null
        suppressClickRef.current = true
      }
    }
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const existing = pointersRef.current.get(e.pointerId)
    if (!existing) return
    if (e.pointerType === "mouse" && e.buttons === 0) {
      clearPointers()
      return
    }
    existing.x = e.clientX
    existing.y = e.clientY
    const pts = [...pointersRef.current.values()]

    if (pts.length === 2 && pinchStartRef.current) {
      const [p1, p2] = pts
      const vp = viewportRef.current
      if (!vp || !p1 || !p2) return
      const next = computePinchTransform(
        pinchStartRef.current,
        p1,
        p2,
        vp.getBoundingClientRect()
      )
      commitTransform(next, false)
      return
    }

    if (pts.length === 1 && dragStartRef.current) {
      const drag = dragStartRef.current
      const dx = e.clientX - drag.x
      const dy = e.clientY - drag.y
      const dist = Math.hypot(dx, dy)
      if (!drag.moved && dist > DRAG_THRESHOLD_PX) {
        drag.moved = true
        suppressClickRef.current = true
      }
      const canPan =
        transformRef.current.scale > MIN_SCALE &&
        (drag.moved || shouldCaptureDragPointer(dist, transformRef.current.scale))
      if (canPan) {
        if (e.pointerType === "mouse") {
          capturePointerSafely(e.pointerId)
        }
        const rawX = drag.tx + dx
        const rawY = drag.ty + dy
        const next = clampViewportTranslation(transformRef.current.scale, rawX, rawY)
        if (next.x !== rawX) drag.tx = next.x - dx
        if (next.y !== rawY) drag.ty = next.y - dy
        commitTransform(next, false)
      }
    }
  }

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const { endedAll, wasDrag } = removePointer(e.pointerId, false)
    if (endedAll) {
      const clickedSeatButton =
        e.target instanceof Element && e.target.closest("button[data-seat-dot]") !== null
      if (!wasDrag && !clickedSeatButton) {
        const now = Date.now()
        const prev = lastTapRef.current
        if (
          prev &&
          now - prev.time < 280 &&
          Math.hypot(e.clientX - prev.x, e.clientY - prev.y) < 28
        ) {
          lastTapRef.current = null
          if (transformRef.current.scale < 2) {
            zoomAtPoint(2.8, e.clientX, e.clientY, true)
          } else {
            resetView(true)
          }
          suppressClickRef.current = true
        } else {
          lastTapRef.current = { time: now, x: e.clientX, y: e.clientY }
        }
      }
      setTimeout(() => {
        suppressClickRef.current = false
      }, 0)
    }
  }

  const handlePointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    const { endedAll } = removePointer(e.pointerId, true)
    if (endedAll) {
      setTimeout(() => {
        suppressClickRef.current = false
      }, 0)
    }
  }

  const handleLostPointerCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    if (pointersRef.current.has(e.pointerId) || capturedPointersRef.current.has(e.pointerId)) {
      const { endedAll } = removePointer(e.pointerId, true)
      if (endedAll) {
        setTimeout(() => {
          suppressClickRef.current = false
        }, 0)
      }
    }
  }

  const activeImageRatio = resolveActiveImageRatio(mapImageUrl, measuredImage)
  const stageSize =
    activeImageRatio !== null ? computeFittedStageSize(viewportSize, activeImageRatio, isMobile) : null
  const showSeatDots = !mapImageUrl || activeImageRatio !== null

  const canvasNode = (
    <div
      className={`flex touch-none flex-col overflow-hidden animate-in fade-in-0 duration-150 ${
        isMobile
          ? "fixed inset-0 z-10 bg-background"
          : "relative z-auto h-[calc(100dvh-15rem)] min-h-[460px] rounded-2xl bg-muted/25"
      }`}
    >
      {/* Full-bleed gesture viewport */}
      <div
        ref={setViewportRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onLostPointerCapture={handleLostPointerCapture}
        onClick={() => {
          if (!suppressClickRef.current) setSelectedSeat(null)
        }}
        style={{ touchAction: "none" }}
        className={`relative flex min-h-0 flex-1 items-center justify-center overflow-hidden select-none ${
          transform.scale > 1 ? "md:cursor-grab md:active:cursor-grabbing" : ""
        }`}
      >
        {loading ? (
          <div className="w-full max-w-4xl px-4">
            <Skeleton className="aspect-[16/10] w-full rounded-2xl" />
          </div>
        ) : (
          <>
            {items.length === 0 && emptyMessage && (
              <div className="pointer-events-none absolute z-10 rounded-full bg-secondary/85 px-4 py-2 text-xs text-muted-foreground shadow-md backdrop-blur-xl">
                {emptyMessage}
              </div>
            )}
            <div
              style={{
                ...(stageSize
                  ? { width: `${stageSize.width}px`, height: `${stageSize.height}px` }
                  : {}),
                transform: `translate3d(${transform.x}px, ${transform.y}px, 0) scale(${transform.scale})`,
                transition: animating
                  ? "transform 180ms cubic-bezier(0.2, 0.8, 0.2, 1)"
                  : "none",
                transformOrigin: "center center",
              }}
              className={`${stageSize ? "shrink-0" : "w-full max-w-4xl px-3"} touch-none will-change-transform`}
            >
              <div
                className={`relative touch-none overflow-hidden rounded-xl ${
                  stageSize ? "h-full w-full" : "w-full"
                } ${mapImageUrl ? "" : "aspect-[16/10] bg-muted/25"}`}
              >
                {mapImageUrl && (
                  <img
                    ref={imgRef}
                    src={mapImageUrl}
                    alt={roomName}
                    draggable={false}
                    onLoad={(e) => syncImageRatio(e.currentTarget)}
                    onError={() => {
                      setMeasuredImage((prev) =>
                        prev?.url === mapImageUrl
                          ? prev
                          : { url: mapImageUrl, ratio: DEFAULT_IMAGE_RATIO }
                      )
                    }}
                    className={`block touch-none select-none dark:brightness-90 dark:contrast-105 ${
                      stageSize ? "h-full w-full" : "h-auto w-full"
                    }`}
                  />
                )}
                {showSeatDots &&
                  items.map(({ seat, visual, coord, hasPower }) => {
                  if (!coord) return null
                  const bookable = visual === "free"
                  const selected = selectedSeat?.devId === seat.devId
                  const sizePct = pointWidthPercent(seat)
                  const stateLabel = labels.seatStates?.[visual]
                  const tooltip = [
                    seat.devName,
                    stateLabel,
                    hasPower ? labels.powerTag : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")
                  return (
                    <button
                      key={seat.devId}
                      type="button"
                      data-seat-dot=""
                      aria-disabled={!bookable}
                      aria-label={seat.devName}
                      title={tooltip}
                      onClick={(e) => {
                        e.stopPropagation()
                        if (suppressClickRef.current || !bookable) return
                        setSelectedSeat(seat)
                      }}
                      style={{
                        left: `${coord.left}%`,
                        top: `${coord.top}%`,
                        width: `${sizePct}%`,
                      }}
                      className={`absolute aspect-square touch-none rounded-[28%] transition-[transform,box-shadow,background-color] ${seatColorClass(visual, selected)} ${bookable ? "cursor-pointer" : "cursor-not-allowed"}`}
                    />
                  )
                })}
              </div>
            </div>
          </>
        )}

        {/* Floating zoom pill safely docked above the mobile bottom nav */}
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className={`absolute right-4 z-10 flex flex-col items-center gap-0.5 rounded-full bg-secondary/85 p-1 shadow-lg backdrop-blur-xl transition-all ${
            isMobile
              ? selectedSeat
                ? "bottom-[calc(var(--mobile-bottom-nav-height,calc(4rem+env(safe-area-inset-bottom,0px)))+5.5rem)]"
                : "bottom-[calc(var(--mobile-bottom-nav-height,calc(4rem+env(safe-area-inset-bottom,0px)))+0.75rem)]"
              : selectedSeat
                ? "bottom-24"
                : "bottom-4"
          }`}
        >
          <Button
            size="icon-sm"
            variant="ghost"
            className="rounded-full"
            onClick={(e) => {
              e.stopPropagation()
              const vp = viewportRef.current
              if (!vp) return
              const r = vp.getBoundingClientRect()
              zoomAtPoint(
                transform.scale * 1.45,
                r.left + r.width / 2,
                r.top + r.height / 2,
                true
              )
            }}
          >
            <Plus className="size-4" />
          </Button>
          <span className="font-mono text-[10px] text-muted-foreground">
            {transform.scale.toFixed(1)}x
          </span>
          <Button
            size="icon-sm"
            variant="ghost"
            className="rounded-full"
            disabled={transform.scale <= 1.01}
            onClick={(e) => {
              e.stopPropagation()
              const vp = viewportRef.current
              if (!vp) return
              const r = vp.getBoundingClientRect()
              zoomAtPoint(
                transform.scale / 1.45,
                r.left + r.width / 2,
                r.top + r.height / 2,
                true
              )
            }}
          >
            <Minus className="size-4" />
          </Button>
          {transform.scale > 1.01 && (
            <Button
              size="icon-sm"
              variant="ghost"
              className="rounded-full"
              onClick={(e) => {
                e.stopPropagation()
                resetView(true)
              }}
            >
              <RotateCcw className="size-3.5" />
            </Button>
          )}
        </div>
      </div>

      {/* Floating confirmation card safely docked above the mobile bottom nav, centered compactly on desktop */}
      {selectedSeat && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className={`pointer-events-none absolute z-20 ${
            isMobile
              ? "inset-x-0 bottom-[calc(var(--mobile-bottom-nav-height,calc(4rem+env(safe-area-inset-bottom,0px)))+0.75rem)] px-4"
              : "bottom-4 left-1/2 w-full max-w-md -translate-x-1/2"
          }`}
        >
          <div className="pointer-events-auto flex items-center justify-between gap-3 rounded-2xl bg-secondary/92 px-3.5 py-2.5 shadow-xl backdrop-blur-xl">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-sm font-semibold text-foreground">
                  {selectedSeat.devName}
                </span>
                {(selectedSeat.devProp & 64) !== 0 && (
                  <Badge variant="secondary" className="h-4.5 gap-0.5 px-1.5 text-[10px]">
                    <PlugZap className="size-2.5" />
                    {labels.powerTag}
                  </Badge>
                )}
              </div>
              <p className="mt-0.5 font-mono text-xs text-muted-foreground">{timeSummary}</p>
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                size="icon-sm"
                variant="ghost"
                className="rounded-full"
                onClick={() => setSelectedSeat(null)}
              >
                <X className="size-4" />
              </Button>
              <Button
                size="sm"
                className="rounded-xl"
                onClick={() => {
                  const seat = selectedSeat
                  setSelectedSeat(null)
                  onBookSeat(seat)
                }}
              >
                {labels.bookNow}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )

  // Portal to document.body on mobile so PageTransition's transform never
  // traps `position: fixed` and causes controls to jump after route transitions.
  if (isMobile && typeof document !== "undefined") {
    return createPortal(canvasNode, document.body)
  }
  return canvasNode
}
