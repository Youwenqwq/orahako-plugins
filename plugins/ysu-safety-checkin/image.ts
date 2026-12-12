const MAX_DIMENSION = 1600
const JPEG_QUALITY = 0.85
const MIN_COMPRESS_BYTES = 250 * 1024

function formatPhotoFilename(index: number): string {
  const now = new Date()
  const yyyy = now.getFullYear()
  const mm = String(now.getMonth() + 1).padStart(2, "0")
  const dd = String(now.getDate()).padStart(2, "0")
  return `safety-${yyyy}-${mm}-${dd}-${index + 1}.jpg`
}

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(objectUrl)
      resolve(img)
    }
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl)
      reject(new Error("Failed to decode image"))
    }
    img.src = objectUrl
  })
}

/**
 * Lightly compresses large camera photos into reasonably sized JPEGs so uploads
 * stay fast and avoid gateway / edge-function payload limits. Falls back to the
 * original file when Canvas APIs are unavailable.
 */
export async function preparePhotoForUpload(file: File, index: number): Promise<File> {
  if (typeof document === "undefined" || typeof URL === "undefined") {
    return file
  }
  if (file.size <= MIN_COMPRESS_BYTES && file.type === "image/jpeg") {
    return file
  }

  try {
    const img = await loadImageFromFile(file)
    const width = img.naturalWidth || img.width
    const height = img.naturalHeight || img.height
    if (!width || !height) return file

    const scale = Math.min(1, MAX_DIMENSION / Math.max(width, height))
    const targetWidth = Math.max(1, Math.round(width * scale))
    const targetHeight = Math.max(1, Math.round(height * scale))

    const canvas = document.createElement("canvas")
    canvas.width = targetWidth
    canvas.height = targetHeight
    const ctx = canvas.getContext("2d")
    if (!ctx) return file

    ctx.drawImage(img, 0, 0, targetWidth, targetHeight)

    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((result) => resolve(result), "image/jpeg", JPEG_QUALITY)
    })
    if (!blob || blob.size === 0) return file
    if (blob.size >= file.size && file.type === "image/jpeg") return file

    return new File([blob], formatPhotoFilename(index), {
      type: "image/jpeg",
      lastModified: Date.now(),
    })
  } catch {
    return file
  }
}
