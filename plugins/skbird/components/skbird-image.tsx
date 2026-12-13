import { useCallback, useEffect, useState } from "react"
import { toast } from "sonner"
import type { Translator } from "@orahako/sdk"
import {
  ImageLightbox,
  Skeleton,
  useHaptics,
  type ImageLightboxItem,
  type ImageLightboxSaveContext,
} from "@orahako/ui-primitives"
import type { SkbirdDictionary } from "../i18n"

/** Host capabilities an image needs: transport, gallery save and native flag. */
export interface SkbirdMediaAccess {
  readonly fetchImage: (url: string) => Promise<Blob>
  readonly isNative: boolean
  readonly saveImage: (blob: Blob, fileName?: string) => Promise<{ uri: string }>
}

/** 从 MIME 类型推导文件扩展名 */
function extForMime(mime: string): string {
  const sub = mime.split("/")[1]?.toLowerCase() ?? ""
  if (!sub || sub === "jpeg") return "jpg"
  if (sub === "svg+xml") return "svg"
  return sub
}

/** 将森空鸟的图片传输与保存能力接入共享全屏图片查看器。 */
export function SkbirdImageLightbox({
  media,
  t,
  items,
  initialIndex = 0,
  onClose,
}: {
  media: SkbirdMediaAccess
  t: Translator<SkbirdDictionary>
  items: readonly ImageLightboxItem[]
  initialIndex?: number
  onClose: () => void
}) {
  const performHaptic = useHaptics()
  const loadImage = useCallback(
    async (item: ImageLightboxItem) =>
      item.src.startsWith("https://") ? item.src : media.fetchImage(item.src),
    [media]
  )

  const saveImage = useCallback(
    async ({ item, resolvedSrc }: ImageLightboxSaveContext) => {
      try {
        const cachedBlob = resolvedSrc?.startsWith("blob:")
          ? await (await fetch(resolvedSrc)).blob()
          : null
        const blob = cachedBlob?.size ? cachedBlob : await media.fetchImage(item.src)
        const fileName = `skbird_${Date.now()}.${extForMime(blob.type || "image/jpeg")}`
        if (media.isNative) {
          await media.saveImage(blob, fileName)
          performHaptic("confirm")
        } else {
          const downloadUrl = URL.createObjectURL(blob)
          const anchor = document.createElement("a")
          anchor.href = downloadUrl
          anchor.download = fileName
          document.body.appendChild(anchor)
          anchor.click()
          anchor.remove()
          window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000)
        }
        toast.success(t("skbird.imageSaved"))
      } catch (error) {
        console.warn("[skbird] 保存图片失败:", error)
        toast.error(t("skbird.imageSaveFailed"))
      }
    },
    [media, performHaptic, t]
  )

  return (
    <ImageLightbox
      items={items}
      initialIndex={initialIndex}
      onClose={onClose}
      loadImage={loadImage}
      onSave={saveImage}
      enableLongPressSave={media.isNative}
      preventContextMenu={media.isNative}
      labels={{
        close: t("skbird.closeImage"),
        previous: t("skbird.prevImage"),
        next: t("skbird.nextImage"),
        save: t("skbird.saveImageConfirm"),
        saveTitle: t("skbird.saveImageTitle"),
        saveDescription: t("skbird.saveImageDesc"),
        cancel: t("skbird.saveImageCancel"),
      }}
    />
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
              src: zoomUrl ?? url,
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
