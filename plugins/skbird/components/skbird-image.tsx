import { useCallback, useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { ChevronLeft, ChevronRight, Download, X } from "lucide-react"
import { toast } from "sonner"
import type { Translator } from "@orahako/sdk"
import {
  Button,
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
  Skeleton,
  useBackLayer,
  useDialogScope,
  useHaptics,
} from "@orahako/ui-primitives"
import type { SkbirdDictionary } from "../i18n"
import {
  clamp,
  clampTransform,
  computeDismissVisual,
  computeDoubleTapTarget,
  computePanBounds,
  computePinchTransform,
  computeWheelZoom,
  DEFAULT_TRANSFORM,
  DOUBLE_TAP_DIST_PX,
  DOUBLE_TAP_MS,
  LONG_PRESS_MS,
  LONG_PRESS_SLOP_PX,
  MIN_SCALE,
  rubberband,
  rubberbandTransform,
  shouldDismissOnRelease,
  shouldSwipeGallery,
  SLIDE_GAP_PX,
  TAP_SLOP_PX,
  VelocityTracker,
  type PinchStart,
  type RectSize,
  type Transform,
  type ViewportBox,
} from "./lightbox-gesture"

/** Host capabilities an image needs: transport, gallery save and native flag. */
export interface SkbirdMediaAccess {
  readonly fetchImage: (url: string) => Promise<Blob>
  readonly isNative: boolean
  readonly saveImage: (blob: Blob, fileName?: string) => Promise<{ uri: string }>
}

/** Single item displayed in the fullscreen image viewer. */
export interface SkbirdLightboxItem {
  readonly url: string
  readonly previewSrc?: string
  readonly initialSrc?: string
  readonly alt?: string
}

/** 关闭动画时长，与过渡类 duration 匹配 */
const LIGHTBOX_TRANSITION_MS = 200
const BACKDROP_ALPHA = 0.9

type GestureMode = "idle" | "pending" | "pan" | "dismiss" | "swipe" | "pinch"

/** 从 MIME 类型推导文件扩展名 */
function extForMime(mime: string): string {
  const sub = mime.split("/")[1]?.toLowerCase() ?? ""
  if (!sub || sub === "jpeg") return "jpg"
  if (sub === "svg+xml") return "svg"
  return sub
}

function LightboxSlide({
  media,
  item,
  index,
  activeIndex,
  blobCache,
  setWrapRef,
  setImgRef,
  onImageLoad,
}: {
  media: SkbirdMediaAccess
  item: SkbirdLightboxItem
  index: number
  activeIndex: number
  blobCache: Map<string, string>
  setWrapRef: (index: number, el: HTMLDivElement | null) => void
  setImgRef: (index: number, el: HTMLImageElement | null) => void
  onImageLoad: (index: number) => void
}) {
  const direct = item.url.startsWith("https://")
  const initialResolved = direct
    ? item.url
    : (item.initialSrc ?? blobCache.get(item.url) ?? null)
  const [fullSrc, setFullSrc] = useState<string | null>(initialResolved)
  const [failed, setFailed] = useState(false)
  const shouldLoad = Math.abs(index - activeIndex) <= 1

  useEffect(() => {
    if (direct) {
      setFullSrc(item.url)
      setFailed(false)
      return
    }
    if (item.initialSrc) {
      setFullSrc(item.initialSrc)
      setFailed(false)
      return
    }
    const cached = blobCache.get(item.url)
    if (cached) {
      setFullSrc(cached)
      setFailed(false)
      return
    }
    if (!shouldLoad) return

    let cancelled = false
    setFailed(false)
    media
      .fetchImage(item.url)
      .then((blob) => {
        if (cancelled) return
        const existing = blobCache.get(item.url)
        const objectUrl = existing ?? URL.createObjectURL(blob)
        if (!existing) blobCache.set(item.url, objectUrl)
        setFullSrc(objectUrl)
      })
      .catch(() => {
        if (!cancelled) setFailed(true)
      })

    return () => {
      cancelled = true
    }
  }, [media, item.url, item.initialSrc, direct, shouldLoad, blobCache])

  const displaySrc = fullSrc ?? item.previewSrc ?? null

  return (
    <div className="flex h-full w-full shrink-0 items-center justify-center overflow-hidden">
      <div
        ref={(el) => setWrapRef(index, el)}
        className="flex h-full w-full items-center justify-center will-change-transform"
      >
        {displaySrc ? (
          <img
            ref={(el) => setImgRef(index, el)}
            src={displaySrc}
            alt={item.alt ?? ""}
            draggable={false}
            onLoad={() => onImageLoad(index)}
            className="max-h-full max-w-full object-contain select-none md:max-h-[92%] md:max-w-[92%]"
          />
        ) : failed ? (
          <div className="rounded-xl bg-white/10 px-4 py-2 text-xs text-white/75">
            {item.alt || "—"}
          </div>
        ) : (
          <Skeleton className="h-56 w-56 rounded-2xl bg-white/10" />
        )}
      </div>
    </div>
  )
}

export function SkbirdImageLightbox({
  media,
  t,
  items,
  initialIndex = 0,
  onClose,
}: {
  media: SkbirdMediaAccess
  t: Translator<SkbirdDictionary>
  items: ReadonlyArray<SkbirdLightboxItem>
  initialIndex?: number
  onClose: () => void
}) {
  const performHaptic = useHaptics()
  const safeInitial = clamp(initialIndex, 0, Math.max(0, items.length - 1))
  const [activeIndex, setActiveIndex] = useState(safeInitial)
  const [entered, setEntered] = useState(false)
  const [closing, setClosing] = useState(false)
  const [zoomedIn, setZoomedIn] = useState(false)
  const [hudVisible, setHudVisible] = useState(true)
  const [saving, setSaving] = useState(false)
  const [saveSheetOpen, setSaveSheetOpen] = useState(false)

  const viewportRef = useRef<HTMLDivElement | null>(null)
  const trackRef = useRef<HTMLDivElement | null>(null)
  const slideWrapRefs = useRef(new Map<number, HTMLDivElement>())
  const slideImgRefs = useRef(new Map<number, HTMLImageElement>())
  const blobCacheRef = useRef(new Map<string, string>())

  const tfRef = useRef<Transform>({ ...DEFAULT_TRANSFORM })
  const activeIndexRef = useRef(safeInitial)
  activeIndexRef.current = activeIndex
  const closingRef = useRef(false)
  closingRef.current = closing
  const saveSheetOpenRef = useRef(false)
  saveSheetOpenRef.current = saveSheetOpen

  const pointersRef = useRef(new Map<number, { x: number; y: number }>())
  const velocityRef = useRef(new VelocityTracker())
  const gestureRef = useRef<{
    mode: GestureMode
    downX: number
    downY: number
    downTime: number
    lastX: number
    lastY: number
    startTransform: Transform
    pinchStart: PinchStart | null
    pinchParticipated: boolean
    longPressed: boolean
    lastTapTime: number
    lastTapX: number
    lastTapY: number
  }>({
    mode: "idle",
    downX: 0,
    downY: 0,
    downTime: 0,
    lastX: 0,
    lastY: 0,
    startTransform: { ...DEFAULT_TRANSFORM },
    pinchStart: null,
    pinchParticipated: false,
    longPressed: false,
    lastTapTime: 0,
    lastTapX: 0,
    lastTapY: 0,
  })

  const longPressTimerRef = useRef<number | undefined>(undefined)
  const singleTapTimerRef = useRef<number | undefined>(undefined)
  const closeTimerRef = useRef<number | undefined>(undefined)
  const flingRafRef = useRef<number | undefined>(undefined)

  const native = media.isNative
  const count = items.length
  const dialogScope = useDialogScope()
  const isScopedModal = Boolean(dialogScope?.scopedModal)

  const cancelLongPress = useCallback(() => {
    clearTimeout(longPressTimerRef.current)
    longPressTimerRef.current = undefined
  }, [])

  const cancelSingleTap = useCallback(() => {
    clearTimeout(singleTapTimerRef.current)
    singleTapTimerRef.current = undefined
  }, [])

  const cancelFling = useCallback(() => {
    if (flingRafRef.current !== undefined) {
      cancelAnimationFrame(flingRafRef.current)
      flingRafRef.current = undefined
    }
  }, [])

  const getViewportBox = useCallback((): ViewportBox => {
    const rect = viewportRef.current?.getBoundingClientRect()
    if (rect && rect.width > 0 && rect.height > 0) {
      return { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
    }
    return {
      left: 0,
      top: 0,
      width: typeof window !== "undefined" ? window.innerWidth : 390,
      height: typeof window !== "undefined" ? window.innerHeight : 844,
    }
  }, [])

  const getContentSize = useCallback((index = activeIndexRef.current): RectSize => {
    const img = slideImgRefs.current.get(index)
    return {
      width: img?.offsetWidth || 0,
      height: img?.offsetHeight || 0,
    }
  }, [])

  const isPointInsideImage = useCallback((clientX: number, clientY: number): boolean => {
    const img = slideImgRefs.current.get(activeIndexRef.current)
    if (!img) return false
    const r = img.getBoundingClientRect()
    return (
      r.width > 0 &&
      r.height > 0 &&
      clientX >= r.left &&
      clientX <= r.right &&
      clientY >= r.top &&
      clientY <= r.bottom
    )
  }, [])

  const applySlideTransform = useCallback(
    (tf: Transform, animate: boolean, index = activeIndexRef.current) => {
      const el = slideWrapRefs.current.get(index)
      if (el) {
        el.style.transition = animate ? "transform 220ms cubic-bezier(0.22, 1, 0.36, 1)" : "none"
        el.style.transform = `translate3d(${tf.x}px, ${tf.y}px, 0) scale(${tf.scale})`
      }
      if (index === activeIndexRef.current) {
        tfRef.current = tf
        setZoomedIn(tf.scale > MIN_SCALE + 0.01)
      }
    },
    []
  )

  const applyTrackPosition = useCallback(
    (offsetPx: number, animate: boolean, index = activeIndexRef.current) => {
      const track = trackRef.current
      if (!track) return
      const { width } = getViewportBox()
      const base = -index * (width + SLIDE_GAP_PX)
      track.style.transition = animate ? "transform 240ms cubic-bezier(0.22, 1, 0.36, 1)" : "none"
      track.style.transform = `translate3d(${base + offsetPx}px, 0, 0)`
    },
    [getViewportBox]
  )

  const setBackdropOpacity = useCallback((opacity: number, animate: boolean) => {
    const vp = viewportRef.current
    if (!vp) return
    vp.style.transition = animate
      ? `background-color ${LIGHTBOX_TRANSITION_MS}ms ease-out, opacity ${LIGHTBOX_TRANSITION_MS}ms ease-out`
      : "none"
    vp.style.backgroundColor = `rgba(0, 0, 0, ${(BACKDROP_ALPHA * opacity).toFixed(3)})`
  }, [])

  const beginClose = useCallback(() => {
    if (closingRef.current) return
    closingRef.current = true
    cancelLongPress()
    cancelSingleTap()
    cancelFling()
    pointersRef.current.clear()
    if (viewportRef.current) {
      viewportRef.current.style.transition = ""
    }
    setClosing(true)
    closeTimerRef.current = window.setTimeout(onClose, LIGHTBOX_TRANSITION_MS)
  }, [cancelFling, cancelLongPress, cancelSingleTap, onClose])

  const beginDismissClose = useCallback(
    (dx: number, dy: number) => {
      if (closingRef.current) return
      closingRef.current = true
      cancelLongPress()
      cancelSingleTap()
      cancelFling()
      pointersRef.current.clear()
      const el = slideWrapRefs.current.get(activeIndexRef.current)
      if (el) {
        const flyY = dy + (dy >= 0 ? 160 : -160)
        el.style.transition = `transform ${LIGHTBOX_TRANSITION_MS}ms cubic-bezier(0.22, 1, 0.36, 1)`
        el.style.transform = `translate3d(${dx * 0.45}px, ${flyY}px, 0) scale(0.72)`
      }
      setBackdropOpacity(0, true)
      setClosing(true)
      closeTimerRef.current = window.setTimeout(onClose, LIGHTBOX_TRANSITION_MS)
    },
    [cancelFling, cancelLongPress, cancelSingleTap, onClose, setBackdropOpacity]
  )

  const clearPointers = useCallback(() => {
    pointersRef.current.clear()
    cancelLongPress()
    const g = gestureRef.current
    const wasActive = g.mode !== "idle" && g.mode !== "pending"
    g.mode = "idle"
    g.pinchStart = null
    if (wasActive && !closingRef.current) {
      applyTrackPosition(0, true)
      setBackdropOpacity(1, true)
      const clamped = clampTransform(tfRef.current, getViewportBox(), getContentSize())
      applySlideTransform(clamped, true)
    }
  }, [
    applySlideTransform,
    applyTrackPosition,
    cancelLongPress,
    getContentSize,
    getViewportBox,
    setBackdropOpacity,
  ])

  const goToIndex = useCallback(
    (nextIndex: number) => {
      const clampedIdx = clamp(nextIndex, 0, Math.max(0, items.length - 1))
      if (clampedIdx === activeIndexRef.current) {
        applyTrackPosition(0, true)
        return
      }
      cancelFling()
      const prevIdx = activeIndexRef.current
      activeIndexRef.current = clampedIdx
      setActiveIndex(clampedIdx)
      applyTrackPosition(0, true, clampedIdx)
      applySlideTransform({ ...DEFAULT_TRANSFORM }, true, prevIdx)
      tfRef.current = { ...DEFAULT_TRANSFORM }
      setZoomedIn(false)
    },
    [applySlideTransform, applyTrackPosition, cancelFling, items.length]
  )

  const startFling = useCallback(
    (initialVx: number, initialVy: number) => {
      cancelFling()
      let vx = initialVx
      let vy = initialVy
      let prevTime = performance.now()
      const startedAt = prevTime

      const step = (now: number) => {
        const dt = Math.min(32, Math.max(1, now - prevTime))
        prevTime = now

        const view = getViewportBox()
        const content = getContentSize()
        const cur = tfRef.current
        const bounds = computePanBounds(view, content, cur.scale)

        const rawX = cur.x + vx * dt
        const rawY = cur.y + vy * dt
        const outX = rawX < -bounds.maxX || rawX > bounds.maxX
        const outY = rawY < -bounds.maxY || rawY > bounds.maxY

        const nextTf = rubberbandTransform({ scale: cur.scale, x: rawX, y: rawY }, view, content)
        applySlideTransform(nextTf, false)

        const decay = Math.exp(-0.0045 * dt)
        vx *= outX ? decay * 0.55 : decay
        vy *= outY ? decay * 0.55 : decay

        if (Math.hypot(vx, vy) < 0.03 || now - startedAt > 900) {
          flingRafRef.current = undefined
          const settled = clampTransform(tfRef.current, view, content)
          if (settled.x !== tfRef.current.x || settled.y !== tfRef.current.y) {
            applySlideTransform(settled, true)
          }
          return
        }
        flingRafRef.current = requestAnimationFrame(step)
      }

      flingRafRef.current = requestAnimationFrame(step)
    },
    [applySlideTransform, cancelFling, getContentSize, getViewportBox]
  )

  // Mount enter transition + clean up cached object URLs and timers on unmount
  useEffect(() => {
    const raf = requestAnimationFrame(() => setEntered(true))
    const cache = blobCacheRef.current
    return () => {
      cancelAnimationFrame(raf)
      clearTimeout(longPressTimerRef.current)
      clearTimeout(singleTapTimerRef.current)
      clearTimeout(closeTimerRef.current)
      if (flingRafRef.current !== undefined) cancelAnimationFrame(flingRafRef.current)
      for (const objectUrl of cache.values()) {
        URL.revokeObjectURL(objectUrl)
      }
      cache.clear()
    }
  }, [])

  // Position track initially and keep aligned across viewport resizes / orientation changes
  useEffect(() => {
    applyTrackPosition(0, false, activeIndexRef.current)
    const onResize = () => {
      applyTrackPosition(0, false, activeIndexRef.current)
      const clamped = clampTransform(tfRef.current, getViewportBox(), getContentSize())
      applySlideTransform(clamped, false)
    }
    window.addEventListener("resize", onResize)
    const vp = viewportRef.current
    const observer =
      vp && typeof ResizeObserver !== "undefined" ? new ResizeObserver(onResize) : null
    if (vp && observer) observer.observe(vp)
    return () => {
      window.removeEventListener("resize", onResize)
      observer?.disconnect()
    }
  }, [applySlideTransform, applyTrackPosition, getContentSize, getViewportBox])

  // Lock background scroll + keyboard controls
  useEffect(() => {
    const prevOverflow = !isScopedModal ? document.body.style.overflow : null
    if (!isScopedModal) {
      document.body.style.overflow = "hidden"
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (!saveSheetOpenRef.current) beginClose()
      } else if (e.key === "ArrowLeft") {
        goToIndex(activeIndexRef.current - 1)
      } else if (e.key === "ArrowRight") {
        goToIndex(activeIndexRef.current + 1)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => {
      if (prevOverflow !== null) {
        document.body.style.overflow = prevOverflow
      }
      window.removeEventListener("keydown", onKey)
    }
  }, [beginClose, goToIndex, isScopedModal])

  // Guard against Android WebView native pinch-zoom bleed-through and window blur ghost pointers
  useEffect(() => {
    const vp = viewportRef.current
    if (!vp) return
    const preventNativeTouchZoom = (e: TouchEvent) => {
      if (!saveSheetOpenRef.current) {
        e.preventDefault()
      }
    }
    const onBlur = () => clearPointers()
    vp.addEventListener("touchmove", preventNativeTouchZoom, { passive: false })
    window.addEventListener("blur", onBlur)
    return () => {
      vp.removeEventListener("touchmove", preventNativeTouchZoom)
      window.removeEventListener("blur", onBlur)
    }
  }, [clearPointers])

  // Clear active pointers whenever the Save Drawer opens (Vaul interrupts pointer stream)
  useEffect(() => {
    if (saveSheetOpen) {
      clearPointers()
    }
  }, [saveSheetOpen, clearPointers])

  useBackLayer(beginClose, !saveSheetOpen)

  const startLongPress = useCallback(() => {
    cancelLongPress()
    longPressTimerRef.current = window.setTimeout(() => {
      longPressTimerRef.current = undefined
      const g = gestureRef.current
      g.longPressed = true
      g.mode = "idle"
      g.lastTapTime = 0
      cancelSingleTap()
      performHaptic("longPress")
      setSaveSheetOpen(true)
    }, LONG_PRESS_MS)
  }, [cancelLongPress, cancelSingleTap, performHaptic])

  /** 取当前展示图片的二进制：优先复用 object URL，退回宿主 HTTP 拉取 */
  async function loadDisplayedBlob(): Promise<Blob> {
    const currentItem = items[activeIndexRef.current]
    const img = slideImgRefs.current.get(activeIndexRef.current)
    const src = img?.currentSrc || img?.src
    if (src?.startsWith("blob:")) {
      const blob = await (await fetch(src)).blob()
      if (blob.size > 0) return blob
    }
    return media.fetchImage(currentItem?.url ?? "")
  }

  async function saveImage() {
    if (saving) return
    setSaving(true)
    try {
      const blob = await loadDisplayedBlob()
      const fileName = `skbird_${Date.now()}.${extForMime(blob.type || "image/jpeg")}`
      if (native) {
        await media.saveImage(blob, fileName)
        performHaptic("confirm")
      } else {
        const dlUrl = URL.createObjectURL(blob)
        const a = document.createElement("a")
        a.href = dlUrl
        a.download = fileName
        document.body.appendChild(a)
        a.click()
        a.remove()
        window.setTimeout(() => URL.revokeObjectURL(dlUrl), 1000)
      }
      toast.success(t("skbird.imageSaved"))
      setSaveSheetOpen(false)
    } catch (err) {
      console.warn("[skbird] 保存图片失败:", err)
      toast.error(t("skbird.imageSaveFailed"))
    } finally {
      setSaving(false)
    }
  }

  function onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (closingRef.current || saveSheetOpenRef.current) return
    if (e.pointerType === "mouse" && e.button !== 0) return

    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // Ignore capture failures on synthetic or already-released pointers.
    }

    cancelFling()
    cancelSingleTap()
    if (pointersRef.current.size >= 2 && !pointersRef.current.has(e.pointerId)) {
      // Guard against stale ghost pointers blocking gesture recognition.
      pointersRef.current.clear()
    }
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })

    const g = gestureRef.current
    if (pointersRef.current.size === 1) {
      g.mode = "pending"
      g.downX = g.lastX = e.clientX
      g.downY = g.lastY = e.clientY
      g.downTime = performance.now()
      g.startTransform = { ...tfRef.current }
      g.pinchStart = null
      g.pinchParticipated = false
      g.longPressed = false
      velocityRef.current.reset()
      velocityRef.current.add(e.clientX, e.clientY, performance.now())
      if (native && e.pointerType === "touch") startLongPress()
    } else if (pointersRef.current.size === 2) {
      cancelLongPress()
      cancelSingleTap()
      if (g.mode === "dismiss") {
        setBackdropOpacity(1, false)
      } else if (g.mode === "swipe") {
        applyTrackPosition(0, true)
      }
      const [a, b] = [...pointersRef.current.values()] as [
        { x: number; y: number },
        { x: number; y: number },
      ]
      const dist = Math.hypot(a.x - b.x, a.y - b.y)
      const midX = (a.x + b.x) / 2
      const midY = (a.y + b.y) / 2
      g.mode = "pinch"
      g.lastX = midX
      g.lastY = midY
      g.pinchParticipated = true
      g.pinchStart = {
        dist: Math.max(dist, 1),
        midX,
        midY,
        scale: tfRef.current.scale,
        x: tfRef.current.x,
        y: tfRef.current.y,
      }
    }
  }

  function onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const p = pointersRef.current.get(e.pointerId)
    if (!p || closingRef.current) return
    p.x = e.clientX
    p.y = e.clientY

    const g = gestureRef.current
    const view = getViewportBox()
    const content = getContentSize()

    if (pointersRef.current.size === 2 && g.pinchStart) {
      const [a, b] = [...pointersRef.current.values()] as [
        { x: number; y: number },
        { x: number; y: number },
      ]
      const dist = Math.hypot(a.x - b.x, a.y - b.y)
      const midX = (a.x + b.x) / 2
      const midY = (a.y + b.y) / 2
      g.lastX = midX
      g.lastY = midY
      const next = computePinchTransform(g.pinchStart, { dist, midX, midY }, view, content)
      applySlideTransform(next, false)
      return
    }

    if (pointersRef.current.size !== 1) return

    const dx = e.clientX - g.downX
    const dy = e.clientY - g.downY
    const dist = Math.hypot(dx, dy)
    g.lastX = e.clientX
    g.lastY = e.clientY
    velocityRef.current.add(e.clientX, e.clientY, performance.now())

    if (dist > LONG_PRESS_SLOP_PX) {
      cancelLongPress()
    }

    if (g.mode === "pending" && dist > TAP_SLOP_PX) {
      cancelSingleTap()
      if (tfRef.current.scale > MIN_SCALE + 0.01) {
        g.mode = "pan"
        g.downX = e.clientX
        g.downY = e.clientY
        g.startTransform = { ...tfRef.current }
      } else if (count > 1 && Math.abs(dx) > Math.abs(dy) * 1.15) {
        g.mode = "swipe"
      } else {
        g.mode = "dismiss"
      }
    }

    if (g.mode === "pan") {
      const next = rubberbandTransform(
        {
          scale: g.startTransform.scale,
          x: g.startTransform.x + (e.clientX - g.downX),
          y: g.startTransform.y + (e.clientY - g.downY),
        },
        view,
        content
      )
      applySlideTransform(next, false)
    } else if (g.mode === "dismiss") {
      const visual = computeDismissVisual(dx, dy, view.height)
      applySlideTransform({ scale: visual.scale, x: visual.x, y: visual.y }, false)
      setBackdropOpacity(visual.backdropOpacity, false)
    } else if (g.mode === "swipe") {
      const atStartEdge = activeIndexRef.current === 0 && dx > 0
      const atEndEdge = activeIndexRef.current === count - 1 && dx < 0
      const effectiveDx =
        atStartEdge || atEndEdge ? rubberband(dx, 0, 0, Math.max(view.width * 0.35, 96)) : dx
      applyTrackPosition(effectiveDx, false)
    }
  }

  function onPointerUp(e: React.PointerEvent<HTMLDivElement>) {
    if (!pointersRef.current.has(e.pointerId)) return
    pointersRef.current.delete(e.pointerId)
    cancelLongPress()

    const g = gestureRef.current
    const view = getViewportBox()
    const content = getContentSize()

    if (pointersRef.current.size === 1) {
      // Dropped from two fingers to one: continue panning smoothly from remaining finger
      const [rest] = [...pointersRef.current.values()] as [{ x: number; y: number }]
      g.mode = "pan"
      g.pinchStart = null
      g.downX = g.lastX = rest.x
      g.downY = g.lastY = rest.y
      g.startTransform = { ...tfRef.current }
      velocityRef.current.reset()
      velocityRef.current.add(rest.x, rest.y, performance.now())
      return
    }

    if (pointersRef.current.size > 0) return

    const mode = g.mode
    g.mode = "idle"
    g.pinchStart = null

    const now = performance.now()
    const { vx, vy } = velocityRef.current.velocity(now)

    if (mode === "dismiss") {
      const dx = e.clientX - g.downX
      const dy = e.clientY - g.downY
      if (shouldDismissOnRelease(dy, vy)) {
        beginDismissClose(dx, dy)
      } else {
        applySlideTransform({ ...DEFAULT_TRANSFORM }, true)
        setBackdropOpacity(1, true)
      }
      return
    }

    if (mode === "swipe") {
      const dx = e.clientX - g.downX
      const step = shouldSwipeGallery(dx, vx, view.width, activeIndexRef.current, count)
      if (step !== 0) {
        goToIndex(activeIndexRef.current + step)
      } else {
        applyTrackPosition(0, true)
      }
      return
    }

    if (mode === "pinch" || mode === "pan") {
      const clamped = clampTransform(tfRef.current, view, content)
      if (mode === "pan" && clamped.scale > MIN_SCALE + 0.01 && Math.hypot(vx, vy) > 0.16) {
        startFling(vx, vy)
      } else if (
        clamped.scale !== tfRef.current.scale ||
        clamped.x !== tfRef.current.x ||
        clamped.y !== tfRef.current.y
      ) {
        applySlideTransform(clamped, true)
      }
      return
    }

    if (mode !== "pending" || g.longPressed || g.pinchParticipated) return

    const tappedImage = isPointInsideImage(e.clientX, e.clientY)

    if (e.pointerType === "mouse") {
      if (!tappedImage) {
        beginClose()
        return
      }
      const target = computeDoubleTapTarget(
        e.clientX,
        e.clientY,
        tfRef.current.scale,
        view,
        content
      )
      applySlideTransform(target, true)
      return
    }

    // Touch / pen: double-tap zooms image; single-tap closes when unzoomed or toggles HUD when zoomed
    if (!tappedImage && tfRef.current.scale <= MIN_SCALE + 0.01) {
      beginClose()
      return
    }

    const isDoubleTap =
      tappedImage &&
      g.downTime - g.lastTapTime < DOUBLE_TAP_MS &&
      Math.hypot(e.clientX - g.lastTapX, e.clientY - g.lastTapY) < DOUBLE_TAP_DIST_PX

    if (isDoubleTap) {
      cancelSingleTap()
      g.lastTapTime = 0
      const target = computeDoubleTapTarget(
        e.clientX,
        e.clientY,
        tfRef.current.scale,
        view,
        content
      )
      applySlideTransform(target, true)
    } else {
      g.lastTapTime = now
      g.lastTapX = e.clientX
      g.lastTapY = e.clientY
      cancelSingleTap()
      singleTapTimerRef.current = window.setTimeout(() => {
        singleTapTimerRef.current = undefined
        if (tfRef.current.scale <= MIN_SCALE + 0.01) {
          beginClose()
        } else {
          setHudVisible((v) => !v)
        }
      }, DOUBLE_TAP_MS)
    }
  }

  function handleSlideImageLoad(index: number) {
    if (index !== activeIndexRef.current) return
    const clamped = clampTransform(tfRef.current, getViewportBox(), getContentSize(index))
    if (
      clamped.scale !== tfRef.current.scale ||
      clamped.x !== tfRef.current.x ||
      clamped.y !== tfRef.current.y
    ) {
      applySlideTransform(clamped, false, index)
    }
  }

  const shown = entered && !closing
  const stopPointerPropagation = (e: React.PointerEvent) => e.stopPropagation()

  const overlay = (
    <div
      ref={viewportRef}
      style={{
        backgroundColor: `rgba(0, 0, 0, ${BACKDROP_ALPHA})`,
        touchAction: "none",
      }}
      className={`fixed inset-0 z-50 overflow-hidden select-none transition-opacity duration-200 ${
        shown ? "opacity-100" : "opacity-0"
      } ${zoomedIn ? "cursor-move" : "cursor-zoom-in"}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={clearPointers}
      onLostPointerCapture={clearPointers}
      onContextMenu={native ? (e) => e.preventDefault() : undefined}
      onWheel={(e) => {
        const next = computeWheelZoom(
          e.clientX,
          e.clientY,
          e.deltaY,
          tfRef.current,
          getViewportBox(),
          getContentSize()
        )
        applySlideTransform(next, false)
      }}
      role="presentation"
    >
      {/* Horizontal multi-image track */}
      <div
        ref={trackRef}
        style={{ gap: `${SLIDE_GAP_PX}px` }}
        className="flex h-full w-full will-change-transform"
      >
        {items.map((item, idx) => (
          <LightboxSlide
            key={`${item.url}-${idx}`}
            media={media}
            item={item}
            index={idx}
            activeIndex={activeIndex}
            blobCache={blobCacheRef.current}
            setWrapRef={(i, el) => {
              if (el) slideWrapRefs.current.set(i, el)
              else slideWrapRefs.current.delete(i)
            }}
            setImgRef={(i, el) => {
              if (el) slideImgRefs.current.set(i, el)
              else slideImgRefs.current.delete(i)
            }}
            onImageLoad={handleSlideImageLoad}
          />
        ))}
      </div>

      {/* Top HUD: counter & close */}
      <div
        onPointerDown={stopPointerPropagation}
        style={{
          top: "calc(0.75rem + var(--safe-area-inset-top, env(safe-area-inset-top, 0px)))",
          left: "calc(1rem + var(--safe-area-inset-left, env(safe-area-inset-left, 0px)))",
          right: "calc(1rem + var(--safe-area-inset-right, env(safe-area-inset-right, 0px)))",
        }}
        className={`pointer-events-none absolute z-10 flex items-center justify-between transition-opacity duration-150 ${
          hudVisible && shown ? "opacity-100" : "opacity-0"
        }`}
      >
        {count > 1 ? (
          <span className="pointer-events-auto rounded-full bg-black/45 px-3 py-1 text-xs font-medium text-white tabular-nums backdrop-blur-md">
            {activeIndex + 1} / {count}
          </span>
        ) : (
          <span />
        )}
        <button
          type="button"
          aria-label={t("skbird.closeImage")}
          onClick={beginClose}
          className="pointer-events-auto rounded-full bg-black/45 p-2 text-white backdrop-blur-md transition-colors hover:bg-black/65"
        >
          <X className="size-5" />
        </button>
      </div>

      {/* Desktop prev / next buttons when multiple images exist */}
      {count > 1 ? (
        <>
          {activeIndex > 0 ? (
            <button
              type="button"
              aria-label={t("skbird.prevImage")}
              onPointerDown={stopPointerPropagation}
              onClick={() => goToIndex(activeIndex - 1)}
              className={`absolute top-1/2 left-3 z-10 hidden -translate-y-1/2 rounded-full bg-black/45 p-2 text-white backdrop-blur-md transition-all hover:bg-black/65 md:inline-flex ${
                hudVisible && shown ? "opacity-100" : "pointer-events-none opacity-0"
              }`}
            >
              <ChevronLeft className="size-5" />
            </button>
          ) : null}
          {activeIndex < count - 1 ? (
            <button
              type="button"
              aria-label={t("skbird.nextImage")}
              onPointerDown={stopPointerPropagation}
              onClick={() => goToIndex(activeIndex + 1)}
              className={`absolute top-1/2 right-3 z-10 hidden -translate-y-1/2 rounded-full bg-black/45 p-2 text-white backdrop-blur-md transition-all hover:bg-black/65 md:inline-flex ${
                hudVisible && shown ? "opacity-100" : "pointer-events-none opacity-0"
              }`}
            >
              <ChevronRight className="size-5" />
            </button>
          ) : null}
        </>
      ) : null}

      {/* Bottom HUD: safe-area save button */}
      <div
        onPointerDown={stopPointerPropagation}
        style={{
          bottom: "calc(1rem + var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px)))",
          left: "calc(1rem + var(--safe-area-inset-left, env(safe-area-inset-left, 0px)))",
          right: "calc(1rem + var(--safe-area-inset-right, env(safe-area-inset-right, 0px)))",
        }}
        className={`pointer-events-none absolute z-10 flex items-center justify-end transition-opacity duration-150 ${
          hudVisible && shown ? "opacity-100" : "opacity-0"
        }`}
      >
        <button
          type="button"
          aria-label={t("skbird.saveImageTitle")}
          disabled={saving}
          onClick={() => void saveImage()}
          className="pointer-events-auto inline-flex items-center gap-1.5 rounded-full bg-black/45 px-3.5 py-2 text-xs font-medium text-white backdrop-blur-md transition-colors hover:bg-black/65 disabled:opacity-50"
        >
          <Download className="size-4" />
          <span>{t("skbird.saveImageConfirm")}</span>
        </button>
      </div>
    </div>
  )

  return (
    <>
      {!isScopedModal && typeof document !== "undefined"
        ? createPortal(overlay, document.body)
        : overlay}
      {native ? (
        <SaveSheet
          t={t}
          open={saveSheetOpen}
          onOpenChange={setSaveSheetOpen}
          saving={saving}
          onSave={() => void saveImage()}
        />
      ) : null}
    </>
  )
}

/** 保存确认抽屉。平级于大图根节点渲染：portal 点击事件不再冒泡到大图背景的
 * 关闭处理器（React 合成事件会穿过 portal 沿 React 树冒泡，放在根节点内会让
 * 点“保存/取消”连带关闭大图）。 */
function SaveSheet({
  t,
  open,
  onOpenChange,
  saving,
  onSave,
}: {
  t: Translator<SkbirdDictionary>
  open: boolean
  onOpenChange: (open: boolean) => void
  saving: boolean
  onSave: () => void
}) {
  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent>
        <DrawerHeader>
          <DrawerTitle>{t("skbird.saveImageTitle")}</DrawerTitle>
          <DrawerDescription>{t("skbird.saveImageDesc")}</DrawerDescription>
        </DrawerHeader>
        <DrawerFooter className="flex-row gap-3">
          <DrawerClose asChild>
            <Button variant="outline" className="flex-1">
              {t("skbird.saveImageCancel")}
            </Button>
          </DrawerClose>
          <Button className="flex-1" disabled={saving} onClick={() => onSave()}>
            {t("skbird.saveImageConfirm")}
          </Button>
        </DrawerFooter>
      </DrawerContent>
    </Drawer>
  )
}

/**
 * 森空鸟 CDN 图片。双端统一走宿主 HTTP 传输拉取后转 object URL：
 * - Native：WebView 默认拦截 https 页面加载 http 子资源（mixed content）。
 *
 * 例外：HTTPS 直链（如微信头像 thirdwx.qlogo.cn）无 mixed content 问题，
 * 也不需 activation 头，直接用 <img> 加载。
 *
 * zoomable：点击打开全屏查看器（支持单图或通过 onZoom 接入多图画廊）。
 */
export function SkbirdImage({
  media,
  t,
  url,
  alt,
  className,
  zoomable = false,
  zoomUrl,
  onZoom,
}: {
  media: SkbirdMediaAccess
  t: Translator<SkbirdDictionary>
  url: string
  alt: string
  className?: string
  zoomable?: boolean
  zoomUrl?: string
  onZoom?: (previewSrc: string) => void
}) {
  const [src, setSrc] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const [zoomed, setZoomed] = useState(false)
  const direct = url.startsWith("https://")

  useEffect(() => {
    if (direct) return
    let cancelled = false
    let objectUrl: string | null = null
    setSrc(null)
    setFailed(false)
    media
      .fetchImage(url)
      .then((blob) => {
        if (cancelled) return
        objectUrl = URL.createObjectURL(blob)
        setSrc(objectUrl)
      })
      .catch(() => {
        if (!cancelled) setFailed(true)
      })
    return () => {
      cancelled = true
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [media, url, direct])

  if (!direct) {
    if (failed) return null
    if (!src) return <Skeleton className={className} />
  }
  const showSrc = direct ? url : src!

  return (
    <>
      <img
        src={showSrc}
        alt={alt}
        draggable={false}
        className={`${className ?? ""} ${zoomable ? "cursor-zoom-in" : ""}`}
        onClick={
          zoomable
            ? () => {
                if (onZoom) onZoom(showSrc)
                else setZoomed(true)
              }
            : undefined
        }
      />
      {zoomable && !onZoom && zoomed ? (
        <SkbirdImageLightbox
          media={media}
          t={t}
          items={[
            {
              url: zoomUrl ?? url,
              previewSrc: showSrc,
              initialSrc: zoomUrl ? undefined : showSrc,
              alt,
            },
          ]}
          onClose={() => setZoomed(false)}
        />
      ) : null}
    </>
  )
}
