import { Minus, PlugZap, Plus, RotateCcw, X } from "lucide-react"
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { Badge, Button, Skeleton, useIsMobile } from "@orahako/ui-primitives"
import type { SeatDevice, SeatVisualState } from "../types"
import {
  clamp,
  clampTranslation,
  computeFittedStageSize,
  computeWheelZoomScale,
  computeZoomAtPoint,
  DEFAULT_IMAGE_RATIO,
  DEFAULT_TRANSFORM,
  DRAG_THRESHOLD_PX,
  MAX_SCALE,
  resolveActiveImageRatio,
  shouldCaptureDragPointer,
  type MeasuredImageState,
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

  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map())
  const capturedPointersRef = useRef<Set<number>>(new Set())
  const dragStartRef = useRef<{
    x: number
    y: number
    tx: number
    ty: number
    moved: boolean
  } | null>(null)
  const pinchStartRef = useRef<{
    dist: number
    midX: number
    midY: number
    scale: number
    tx: number
    ty: number
  } | null>(null)
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null)
  const suppressClickRef = useRef(false)

  const clearPointers = useCallback(() => {
    const vp = viewportRef.current
    if (vp && typeof vp.releasePointerCapture === "function") {
      for (const pointerId of capturedPointersRef.current) {
        try {
          if (typeof vp.hasPointerCapture !== "function" || vp.hasPointerCapture(pointerId)) {
            vp.releasePointerCapture(pointerId)
          }
        } catch {
          // Ignore release failures on synthetic or already-released pointers.
        }
      }
    }
    capturedPointersRef.current.clear()
    pointersRef.current.clear()
    dragStartRef.current = null
    pinchStartRef.current = null
    suppressClickRef.current = false
  }, [])

  const resetView = useCallback((smooth = true) => {
    setAnimating(smooth)
    setTransform(DEFAULT_TRANSFORM)
  }, [])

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
    setTransform(DEFAULT_TRANSFORM)
    clearPointers()
  }, [clearPointers, roomName])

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
        setTransform((prev) =>
          prev.scale > 1 ? clampTranslation(nextSize, prev.scale, prev.x, prev.y) : prev
        )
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
      setAnimating(smooth)
      setTransform(next)
    },
    []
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

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (gesturesDisabled) return
    if (e.pointerType === "mouse" && e.button !== 0) return
    // Do NOT call setPointerCapture on initial pointerdown: capturing on the parent
    // container redirects desktop mouse pointerup/mouseup away from child seat buttons
    // and suppresses their click events. Capture only once a drag/pinch actually starts.
    setAnimating(false)
    if (e.pointerType === "mouse") {
      // A mouse only ever has one active pointer; purge any stale pointer state first.
      pointersRef.current.clear()
      capturedPointersRef.current.clear()
    } else if (pointersRef.current.size >= 2 && !pointersRef.current.has(e.pointerId)) {
      // Guard against stale ghost pointers blocking gesture recognition.
      pointersRef.current.clear()
      capturedPointersRef.current.clear()
    }
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const pts = [...pointersRef.current.values()]
    if (pts.length === 1) {
      dragStartRef.current = {
        x: e.clientX,
        y: e.clientY,
        tx: transformRef.current.x,
        ty: transformRef.current.y,
        moved: false,
      }
      pinchStartRef.current = null
    } else if (pts.length === 2) {
      for (const pid of pointersRef.current.keys()) {
        capturePointerSafely(pid)
      }
      const [p1, p2] = pts as [{ x: number; y: number }, { x: number; y: number }]
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y)
      pinchStartRef.current = {
        dist: Math.max(dist, 1),
        midX: (p1.x + p2.x) / 2,
        midY: (p1.y + p2.y) / 2,
        scale: transformRef.current.scale,
        tx: transformRef.current.x,
        ty: transformRef.current.y,
      }
      dragStartRef.current = null
      suppressClickRef.current = true
    }
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointersRef.current.has(e.pointerId)) return
    if (e.pointerType === "mouse" && e.buttons === 0) {
      clearPointers()
      return
    }
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const pts = [...pointersRef.current.values()]

    if (pts.length === 2 && pinchStartRef.current) {
      const [p1, p2] = pts as [{ x: number; y: number }, { x: number; y: number }]
      const vp = viewportRef.current
      if (!vp) return
      const rect = vp.getBoundingClientRect()
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y)
      const midX = (p1.x + p2.x) / 2
      const midY = (p1.y + p2.y) / 2
      const start = pinchStartRef.current
      const nextScale = clamp(start.scale * (dist / start.dist), 1, MAX_SCALE)
      const ratio = nextScale / start.scale
      const startCx = start.midX - (rect.left + rect.width / 2)
      const startCy = start.midY - (rect.top + rect.height / 2)
      const curCx = midX - (rect.left + rect.width / 2)
      const curCy = midY - (rect.top + rect.height / 2)
      const nextX = curCx - (startCx - start.tx) * ratio
      const nextY = curCy - (startCy - start.ty) * ratio
      setTransform(clampViewportTranslation(nextScale, nextX, nextY))
      return
    }

    if (pts.length === 1 && dragStartRef.current) {
      const dx = e.clientX - dragStartRef.current.x
      const dy = e.clientY - dragStartRef.current.y
      const dist = Math.hypot(dx, dy)
      if (dist > DRAG_THRESHOLD_PX) {
        dragStartRef.current.moved = true
        suppressClickRef.current = true
      }
      if (shouldCaptureDragPointer(dist, transformRef.current.scale)) {
        capturePointerSafely(e.pointerId)
        setTransform(
          clampViewportTranslation(
            transformRef.current.scale,
            dragStartRef.current.tx + dx,
            dragStartRef.current.ty + dy
          )
        )
      }
    }
  }

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(e.pointerId)
    capturedPointersRef.current.delete(e.pointerId)
    if (pointersRef.current.size < 2) {
      pinchStartRef.current = null
    }
    if (pointersRef.current.size === 0) {
      const wasDrag = dragStartRef.current?.moved ?? false
      dragStartRef.current = null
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

  const handleLostPointerCapture = () => {
    // Only clear on unexpected capture loss (e.g. drawer/WebView interruption); after a normal
    // pointerup, `pointersRef` and `capturedPointersRef` are already empty and `suppressClickRef`
    // must remain intact until the deferred post-click reset fires.
    if (pointersRef.current.size > 0 || capturedPointersRef.current.size > 0) {
      clearPointers()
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
        onPointerCancel={clearPointers}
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
              className={`${stageSize ? "shrink-0" : "w-full max-w-4xl px-3"} will-change-transform`}
            >
              <div
                className={`relative overflow-hidden rounded-xl ${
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
                    className={`block select-none dark:brightness-90 dark:contrast-105 ${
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
                      className={`absolute aspect-square rounded-[28%] transition-[transform,box-shadow,background-color] ${seatColorClass(visual, selected)} ${bookable ? "cursor-pointer" : "cursor-not-allowed"}`}
                    />
                  )
                })}
              </div>
            </div>
          </>
        )}

        {/* Floating zoom pill safely docked above the mobile bottom nav */}
        <div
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
