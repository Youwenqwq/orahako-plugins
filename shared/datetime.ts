const ISO_DATE_RE = /^(\d{4})[-./](\d{1,2})[-./](\d{1,2})$/
const ISO_DATETIME_RE = /^(\d{4})[-./](\d{1,2})[-./](\d{1,2})[T ](\d{1,2}):(\d{2})(?::(\d{2}))?$/

export function toIsoDate(value: unknown): string {
  const raw = value === null || value === undefined ? "" : String(value)
  const match = ISO_DATE_RE.exec(raw.trim())
  if (!match) return raw
  const [, year, month, day] = match
  return `${year}-${month!.padStart(2, "0")}-${day!.padStart(2, "0")}`
}

export function toIsoDatetime(value: unknown): string {
  const raw = value === null || value === undefined ? "" : String(value)
  const match = ISO_DATETIME_RE.exec(raw.trim())
  if (!match) return raw
  const [, year, month, day, hour, minute, second] = match
  return `${year}-${month!.padStart(2, "0")}-${day!.padStart(2, "0")}T${hour!.padStart(2, "0")}:${minute}:${second ?? "00"}`
}

export function formatTimeRange(start?: string, end?: string): string {
  const from = start ? start.slice(0, 16).replace("T", " ") : ""
  const to = end ? end.slice(0, 16).replace("T", " ") : ""
  return from && to ? `${from} ~ ${to}` : from || to
}
