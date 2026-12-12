import {
  fetchWithCookieJar,
  headerSingle,
  SimpleCookieJar,
  type CookieEntry,
  type CookieJar,
  type PluginHttpService,
} from "@orahako/sdk"
import type {
  SafetyCheckinCredentials,
  SafetyCheckinErrorKind,
  SafetyCheckinSubmitPayload,
  SafetyCheckinSubmitResult,
  SafetyGridItem,
} from "./types"

export const SAFETY_BASE_URL = "https://wx.ysu.edu.cn"
export const SAFETY_CHECKIN_PATH = "/admin/safety/checkin/"
export const SAFETY_LOGIN_PATH = "/admin/login/"

const DESKTOP_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"

const REQUEST_TIMEOUT_MS = 20_000
const SUBMIT_TIMEOUT_MS = 35_000

export type SafetyCheckinHttp = PluginHttpService

export class SafetyCheckinError extends Error {
  readonly kind: SafetyCheckinErrorKind

  constructor(kind: SafetyCheckinErrorKind, message: string) {
    super(message)
    this.name = "SafetyCheckinError"
    this.kind = kind
  }
}

export function buildCheckinUrl(gridId?: string | number): string {
  const trimmed = gridId === undefined || gridId === null ? "" : String(gridId).trim()
  if (!trimmed) {
    return `${SAFETY_BASE_URL}${SAFETY_CHECKIN_PATH}`
  }
  return `${SAFETY_BASE_URL}${SAFETY_CHECKIN_PATH}?grid_id=${encodeURIComponent(trimmed)}`
}

export function buildLoginUrl(gridId?: string | number): string {
  const trimmed = gridId === undefined || gridId === null ? "" : String(gridId).trim()
  const nextPath = trimmed
    ? `${SAFETY_CHECKIN_PATH}?grid_id=${encodeURIComponent(trimmed)}`
    : SAFETY_CHECKIN_PATH
  return `${SAFETY_BASE_URL}${SAFETY_LOGIN_PATH}?next=${encodeURIComponent(nextPath)}`
}

export function resolvePhotoUrl(photoPath: string): string {
  const trimmed = photoPath.trim()
  if (/^https?:\/\//i.test(trimmed)) return trimmed
  if (trimmed.startsWith("/")) return `${SAFETY_BASE_URL}${trimmed}`
  return `${SAFETY_BASE_URL}/${trimmed}`
}

export function formatCoordinate(raw: string, axis: "lat" | "lon"): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const num = Number(trimmed)
  if (!Number.isFinite(num)) return null
  const limit = axis === "lat" ? 90 : 180
  if (num < -limit || num > limit) return null
  return num.toFixed(6)
}

const METERS_PER_DEGREE_LAT = 111_320
const DEFAULT_JITTER_MIN_METERS = 1.5
const DEFAULT_JITTER_MAX_METERS = 6

/**
 * Applies a small natural GPS-like jitter (1.5m–6m by default) around the saved
 * fixed coordinates so consecutive check-ins do not report identical 6-decimal
 * values while staying accurately inside the same building.
 */
export function jitterCoordinates(
  latitude: string,
  longitude: string,
  options?: {
    readonly minMeters?: number
    readonly maxMeters?: number
    readonly rng?: () => number
  }
): { readonly latitude: string; readonly longitude: string } {
  const lat = Number(latitude)
  const lon = Number(longitude)
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    return { latitude, longitude }
  }

  const rng = options?.rng ?? Math.random
  const minMeters = Math.max(0, options?.minMeters ?? DEFAULT_JITTER_MIN_METERS)
  const maxMeters = Math.max(minMeters, options?.maxMeters ?? DEFAULT_JITTER_MAX_METERS)
  const distance = minMeters + Math.sqrt(rng()) * (maxMeters - minMeters)
  const angle = rng() * 2 * Math.PI

  const deltaLat = (distance * Math.cos(angle)) / METERS_PER_DEGREE_LAT
  const cosLat = Math.max(0.01, Math.cos((lat * Math.PI) / 180))
  const deltaLon = (distance * Math.sin(angle)) / (METERS_PER_DEGREE_LAT * cosLat)

  const jitteredLat = Math.max(-90, Math.min(90, lat + deltaLat))
  const jitteredLon = Math.max(-180, Math.min(180, lon + deltaLon))
  return {
    latitude: jitteredLat.toFixed(6),
    longitude: jitteredLon.toFixed(6),
  }
}

/**
 * Parses a pasted coordinate pair like "39.910000, 119.510000" or
 * "119.510000, 39.910000" (auto-detecting latitude vs longitude when one value
 * exceeds ±90).
 */
export function parseCoordinatePair(
  raw: string
): { readonly latitude: string; readonly longitude: string } | null {
  const match = raw.trim().match(/^(-?\d+(?:\.\d+)?)\s*[,，\s/]+\s*(-?\d+(?:\.\d+)?)$/)
  if (!match) return null
  const first = Number(match[1])
  const second = Number(match[2])
  if (!Number.isFinite(first) || !Number.isFinite(second)) return null

  let lat = first
  let lon = second
  if (Math.abs(first) > 90 && Math.abs(second) <= 90) {
    lat = second
    lon = first
  }

  const formattedLat = formatCoordinate(String(lat), "lat")
  const formattedLon = formatCoordinate(String(lon), "lon")
  if (!formattedLat || !formattedLon) return null
  return { latitude: formattedLat, longitude: formattedLon }
}

export function parseCsrfMiddlewareToken(html: string): string | null {
  const m1 = html.match(/name=["']csrfmiddlewaretoken["'][^>]*value=["']([^"']+)["']/i)
  if (m1?.[1]) return m1[1]
  const m2 = html.match(/value=["']([^"']+)["'][^>]*name=["']csrfmiddlewaretoken["']/i)
  return m2?.[1] ?? null
}

export function parseGridData(html: string): SafetyGridItem[] {
  const match = html.match(
    /<script\s+id=["']grid-data["']\s+type=["']application\/json["'][^>]*>([\s\S]*?)<\/script>/i
  )
  if (!match?.[1]) {
    throw new SafetyCheckinError("invalid_response", "Missing grid-data payload in response")
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(match[1])
  } catch {
    throw new SafetyCheckinError("invalid_response", "Invalid grid-data JSON")
  }
  if (!Array.isArray(parsed)) {
    throw new SafetyCheckinError("invalid_response", "Unexpected grid-data format")
  }

  const items: SafetyGridItem[] = []
  for (const raw of parsed) {
    if (!raw || typeof raw !== "object") continue
    const record = raw as Record<string, unknown>
    const id = Number(record.id)
    if (!Number.isFinite(id)) continue
    const photos = Array.isArray(record.photos)
      ? record.photos.filter((p): p is string => typeof p === "string" && p.trim().length > 0)
      : []
    items.push({
      id,
      name: typeof record.name === "string" && record.name.trim() ? record.name.trim() : `#${id}`,
      done: Boolean(record.done),
      hasIssue: Boolean(record.has_issue),
      issueDetail: typeof record.issue_detail === "string" ? record.issue_detail : "",
      userName: typeof record.user_name === "string" ? record.user_name : "",
      submittedAt: typeof record.submitted_at === "string" ? record.submitted_at : "",
      photos,
    })
  }
  return items
}

export function restoreCookieJar(serialized: string): SimpleCookieJar {
  if (!serialized.trim()) return new SimpleCookieJar()
  try {
    return SimpleCookieJar.fromJSON(serialized)
  } catch {
    return new SimpleCookieJar()
  }
}

function isPreferredCsrfCookie(candidate: CookieEntry, current: CookieEntry): boolean {
  const candidateHasExpires = candidate.expires !== null
  const currentHasExpires = current.expires !== null
  if (candidateHasExpires !== currentHasExpires) {
    return candidateHasExpires
  }
  if (candidate.expires !== null && current.expires !== null) {
    return candidate.expires >= current.expires
  }
  return true
}

/**
 * When Django issues both a host-only session csrftoken and a persistent
 * csrftoken with expires, keep only the persistent latest entry to avoid
 * intermittent 403 CSRF verification failures.
 */
export async function normalizeCsrfCookies(jar: CookieJar): Promise<string | null> {
  const all = await jar.getAllCookies()
  const csrfCookies = all.filter((entry) => entry.name === "csrftoken")
  if (csrfCookies.length === 0) return null

  let best = csrfCookies[0]!
  for (let i = 1; i < csrfCookies.length; i += 1) {
    const candidate = csrfCookies[i]!
    if (isPreferredCsrfCookie(candidate, best)) {
      best = candidate
    }
  }

  for (const entry of csrfCookies) {
    if (entry !== best) {
      await jar.removeCookie(entry.domain, entry.path, entry.name)
    }
  }
  return best.value
}

function isLoginPageUrl(url: string): boolean {
  return url.includes(SAFETY_LOGIN_PATH)
}

function isRedirectStatus(status: number): boolean {
  return status >= 300 && status < 400
}

export async function loginSafetyCheckin(
  http: SafetyCheckinHttp,
  jar: SimpleCookieJar,
  credentials: SafetyCheckinCredentials,
  signal?: AbortSignal
): Promise<string> {
  const username = credentials.username.trim()
  const password = credentials.password
  if (!username || !password) {
    throw new SafetyCheckinError("not_configured", "Missing username or password")
  }

  const loginUrl = buildLoginUrl(credentials.gridId)
  const getRes = await fetchWithCookieJar(http, jar, {
    method: "GET",
    url: loginUrl,
    headers: {
      "User-Agent": DESKTOP_USER_AGENT,
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    },
    redirect: "follow",
    timeoutMs: REQUEST_TIMEOUT_MS,
    signal,
  })
  const loginHtml = await getRes.text()
  if (getRes.status >= 400) {
    throw new SafetyCheckinError("network", `HTTP ${getRes.status}`)
  }

  // Already logged in and redirected straight to the check-in page.
  if (!isLoginPageUrl(getRes.url) && loginHtml.includes('id="grid-data"')) {
    await normalizeCsrfCookies(jar)
    return loginHtml
  }

  const csrfToken = parseCsrfMiddlewareToken(loginHtml)
  if (!csrfToken) {
    throw new SafetyCheckinError("csrf_missing", "Missing csrfmiddlewaretoken on login page")
  }

  const body = new URLSearchParams({
    csrfmiddlewaretoken: csrfToken,
    username,
    password,
  })

  const postRes = await fetchWithCookieJar(http, jar, {
    method: "POST",
    url: loginUrl,
    headers: {
      "User-Agent": DESKTOP_USER_AGENT,
      "Content-Type": "application/x-www-form-urlencoded",
      Origin: SAFETY_BASE_URL,
      Referer: loginUrl,
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    },
    body,
    redirect: "follow",
    timeoutMs: REQUEST_TIMEOUT_MS,
    proxyTargetInHeader: true,
    signal,
  })
  const afterHtml = await postRes.text()
  if (postRes.status >= 400) {
    throw new SafetyCheckinError("auth_failed", `HTTP ${postRes.status}`)
  }
  if (isLoginPageUrl(postRes.url)) {
    throw new SafetyCheckinError("auth_failed", "Invalid username or password")
  }

  await normalizeCsrfCookies(jar)
  return afterHtml
}

export interface FetchCheckinStatusResult {
  readonly grids: readonly SafetyGridItem[]
  readonly cookieJarJson: string
}

export async function fetchCheckinStatus(
  http: SafetyCheckinHttp,
  cookieJarJson: string,
  credentials: SafetyCheckinCredentials,
  options?: { readonly forceRelogin?: boolean; readonly signal?: AbortSignal }
): Promise<FetchCheckinStatusResult> {
  const jar = options?.forceRelogin ? new SimpleCookieJar() : restoreCookieJar(cookieJarJson)

  let html: string
  if (options?.forceRelogin || !cookieJarJson.trim()) {
    html = await loginSafetyCheckin(http, jar, credentials, options?.signal)
  } else {
    const checkinUrl = buildCheckinUrl(credentials.gridId)
    const res = await fetchWithCookieJar(http, jar, {
      method: "GET",
      url: checkinUrl,
      headers: {
        "User-Agent": DESKTOP_USER_AGENT,
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      },
      redirect: "follow",
      timeoutMs: REQUEST_TIMEOUT_MS,
      signal: options?.signal,
    })
    if (res.status >= 400) {
      throw new SafetyCheckinError("network", `HTTP ${res.status}`)
    }
    if (isLoginPageUrl(res.url)) {
      html = await loginSafetyCheckin(http, jar, credentials, options?.signal)
    } else {
      html = await res.text()
      await normalizeCsrfCookies(jar)
    }
  }

  const grids = parseGridData(html)
  return {
    grids,
    cookieJarJson: jar.toJSON(),
  }
}

export interface SubmitCheckinResult {
  readonly result: SafetyCheckinSubmitResult
  readonly cookieJarJson: string
}

function buildSubmitFormData(
  payload: SafetyCheckinSubmitPayload,
  csrfToken: string
): FormData {
  const form = new FormData()
  form.append("csrfmiddlewaretoken", csrfToken)
  form.append("grid_id", String(payload.gridId))
  form.append("latitude", payload.latitude)
  form.append("longitude", payload.longitude)
  form.append("has_issue", payload.hasIssue ? "1" : "0")
  form.append("issue_detail", payload.hasIssue ? payload.issueDetail.trim() : "")
  for (const photo of payload.photos) {
    form.append("photos", photo, photo.name)
  }
  return form
}

async function sendSubmitOnce(
  http: SafetyCheckinHttp,
  jar: SimpleCookieJar,
  payload: SafetyCheckinSubmitPayload,
  csrfToken: string,
  signal?: AbortSignal
): Promise<{ readonly needsRelogin: boolean; readonly result?: SafetyCheckinSubmitResult }> {
  const submitUrl = `${SAFETY_BASE_URL}${SAFETY_CHECKIN_PATH}`
  const refererUrl = buildCheckinUrl(payload.gridId)
  const form = buildSubmitFormData(payload, csrfToken)

  const res = await fetchWithCookieJar(http, jar, {
    method: "POST",
    url: submitUrl,
    headers: {
      "User-Agent": DESKTOP_USER_AGENT,
      "X-CSRFToken": csrfToken,
      Origin: SAFETY_BASE_URL,
      Referer: refererUrl,
      Accept: "application/json, text/plain, */*",
    },
    body: form,
    redirect: "manual",
    timeoutMs: SUBMIT_TIMEOUT_MS,
    signal,
  })

  if (isRedirectStatus(res.status)) {
    const location = headerSingle(res.headers, "location") ?? ""
    if (isLoginPageUrl(location)) {
      return { needsRelogin: true }
    }
  }
  if (res.status === 403) {
    return { needsRelogin: true }
  }

  const text = await res.text()
  if (res.status >= 400) {
    throw new SafetyCheckinError("submit_failed", `HTTP ${res.status}`)
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    if (text.includes('name="csrfmiddlewaretoken"') && text.includes("password")) {
      return { needsRelogin: true }
    }
    throw new SafetyCheckinError("invalid_response", "Unexpected non-JSON response from server")
  }

  if (!parsed || typeof parsed !== "object") {
    throw new SafetyCheckinError("invalid_response", "Unexpected submit response format")
  }
  const record = parsed as Record<string, unknown>
  const status = record.status === "ok" ? "ok" : "error"
  const msg = typeof record.msg === "string" ? record.msg : ""
  if (status !== "ok") {
    throw new SafetyCheckinError("submit_failed", msg || "Check-in rejected by server")
  }

  return {
    needsRelogin: false,
    result: { status: "ok", msg },
  }
}

export async function submitSafetyCheckin(
  http: SafetyCheckinHttp,
  cookieJarJson: string,
  credentials: SafetyCheckinCredentials,
  payload: SafetyCheckinSubmitPayload,
  signal?: AbortSignal
): Promise<SubmitCheckinResult> {
  const jar = restoreCookieJar(cookieJarJson)

  let csrfToken = await normalizeCsrfCookies(jar)
  if (!csrfToken) {
    await loginSafetyCheckin(http, jar, credentials, signal)
    csrfToken = await normalizeCsrfCookies(jar)
  }
  if (!csrfToken) {
    throw new SafetyCheckinError("csrf_missing", "Missing csrftoken cookie")
  }

  const firstAttempt = await sendSubmitOnce(http, jar, payload, csrfToken, signal)
  if (!firstAttempt.needsRelogin && firstAttempt.result) {
    return {
      result: firstAttempt.result,
      cookieJarJson: jar.toJSON(),
    }
  }

  // Session expired or CSRF rotated: re-login once and retry at most once.
  const freshJar = new SimpleCookieJar()
  await loginSafetyCheckin(http, freshJar, credentials, signal)
  const freshCsrf = await normalizeCsrfCookies(freshJar)
  if (!freshCsrf) {
    throw new SafetyCheckinError("csrf_missing", "Missing csrftoken after re-login")
  }

  const secondAttempt = await sendSubmitOnce(http, freshJar, payload, freshCsrf, signal)
  if (secondAttempt.needsRelogin || !secondAttempt.result) {
    throw new SafetyCheckinError("auth_failed", "Session verification failed after re-login")
  }

  return {
    result: secondAttempt.result,
    cookieJarJson: freshJar.toJSON(),
  }
}

export async function fetchPhotoBlob(
  http: SafetyCheckinHttp,
  cookieJarJson: string,
  photoPath: string,
  signal?: AbortSignal
): Promise<Blob> {
  const jar = restoreCookieJar(cookieJarJson)
  const url = resolvePhotoUrl(photoPath)
  const res = await fetchWithCookieJar(http, jar, {
    method: "GET",
    url,
    headers: {
      "User-Agent": DESKTOP_USER_AGENT,
      Referer: `${SAFETY_BASE_URL}${SAFETY_CHECKIN_PATH}`,
    },
    redirect: "follow",
    responseType: "arraybuffer",
    timeoutMs: REQUEST_TIMEOUT_MS,
    signal,
  })
  if (res.status >= 400) {
    throw new SafetyCheckinError("network", `HTTP ${res.status}`)
  }
  const contentType = headerSingle(res.headers, "content-type") ?? "image/jpeg"
  const buffer = await res.arrayBuffer()
  return new Blob([buffer], { type: contentType })
}
