import { createObservableSource, defineStore, type ObservableSource } from "@orahako/sdk"
import {
  fetchCheckinStatus,
  fetchPhotoBlob,
  formatCoordinate,
  jitterCoordinates,
  SafetyCheckinError,
  submitSafetyCheckin,
  type SafetyCheckinHttp,
} from "./client"
import { preparePhotoForUpload } from "./image"
import type {
  SafetyCheckinFailure,
  SafetyCheckinSubmitResult,
  SafetyGridItem,
} from "./types"

export interface SafetyCheckinStoreState {
  readonly username: string
  readonly password: string
  readonly gridId: string
  readonly latitude: string
  readonly longitude: string
  readonly cookieJarJson: string
}

export const safetyCheckinStore = defineStore({
  init: (): SafetyCheckinStoreState => ({
    username: "",
    password: "",
    gridId: "",
    latitude: "",
    longitude: "",
    cookieJarJson: "",
  }),
  persist: {
    key: "safety-checkin-config",
    mode: "secure",
  },
  actions: {
    saveConfig(
      ctx,
      next: {
        readonly username: string
        readonly password: string
        readonly gridId: string
        readonly latitude: string
        readonly longitude: string
        readonly resetSession?: boolean
      }
    ) {
      ctx.set((prev) => ({
        username: next.username.trim(),
        password: next.password,
        gridId: next.gridId.trim(),
        latitude: next.latitude.trim(),
        longitude: next.longitude.trim(),
        cookieJarJson: next.resetSession ? "" : prev.cookieJarJson,
      }))
    },
    saveSession(ctx, cookieJarJson: string) {
      ctx.set((prev) => {
        if (prev.cookieJarJson === cookieJarJson) return prev
        return { ...prev, cookieJarJson }
      })
    },
    clearAll(ctx) {
      ctx.set({
        username: "",
        password: "",
        gridId: "",
        latitude: "",
        longitude: "",
        cookieJarJson: "",
      })
    },
  },
})

export type SafetyCheckinStoreInstance = ReturnType<typeof safetyCheckinStore.create>

export function isConfigComplete(state: SafetyCheckinStoreState): boolean {
  return (
    state.username.trim().length > 0 &&
    state.password.length > 0 &&
    formatCoordinate(state.latitude, "lat") !== null &&
    formatCoordinate(state.longitude, "lon") !== null
  )
}

export interface SafetyCheckinSnapshot {
  readonly grids: readonly SafetyGridItem[]
  readonly selectedGridId: number | null
  readonly isLoading: boolean
  readonly isSubmitting: boolean
  readonly error: SafetyCheckinFailure | null
  readonly refreshError: SafetyCheckinFailure | null
  readonly refreshErrorSeq: number
  readonly updatedAt: number | null
}

export interface SaveAndVerifyInput {
  readonly username: string
  readonly password: string
  readonly gridId: string
  readonly latitude: string
  readonly longitude: string
}

export interface SubmitFormInput {
  readonly gridId: number
  readonly hasIssue: boolean
  readonly issueDetail: string
  readonly photos: readonly File[]
}

export type StartupCheckOutcome =
  | { readonly kind: "done" }
  | {
      readonly kind: "pending"
      readonly pendingCount: number
      readonly firstPendingName?: string
    }
  | { readonly kind: "unknown" }

export interface SafetyCheckinController {
  readonly state: ObservableSource<SafetyCheckinSnapshot>
  refresh(options?: { readonly forceRelogin?: boolean }): Promise<void>
  selectGrid(gridId: number): void
  saveAndVerify(input: SaveAndVerifyInput): Promise<readonly SafetyGridItem[]>
  submit(input: SubmitFormInput): Promise<SafetyCheckinSubmitResult>
  loadPhotoUrl(photoPath: string): Promise<string>
  clearConfig(): void
  dispose(): void
}

function toFailure(error: unknown): SafetyCheckinFailure {
  if (error instanceof SafetyCheckinError) {
    return { kind: error.kind, message: error.message }
  }
  if (error instanceof Error) {
    return { kind: "network", message: error.message }
  }
  return { kind: "network", message: String(error) }
}

function pickSelectedGridId(
  grids: readonly SafetyGridItem[],
  preferredId: number | null,
  configuredGridId: string
): number | null {
  if (grids.length === 0) return null
  if (preferredId !== null && grids.some((g) => g.id === preferredId)) {
    return preferredId
  }
  const configuredNum = configuredGridId.trim() ? Number(configuredGridId.trim()) : NaN
  if (Number.isFinite(configuredNum) && grids.some((g) => g.id === configuredNum)) {
    return configuredNum
  }
  return grids[0]!.id
}

const INITIAL_SNAPSHOT: SafetyCheckinSnapshot = {
  grids: [],
  selectedGridId: null,
  isLoading: false,
  isSubmitting: false,
  error: null,
  refreshError: null,
  refreshErrorSeq: 0,
  updatedAt: null,
}

export function createSafetyCheckinController(options: {
  readonly store: SafetyCheckinStoreInstance
  readonly http: SafetyCheckinHttp
  readonly onStartupCheck?: (outcome: StartupCheckOutcome) => void
}): SafetyCheckinController {
  const { store, http, onStartupCheck } = options
  const state = createObservableSource<SafetyCheckinSnapshot>(INITIAL_SNAPSHOT)

  let disposed = false
  let activeRefresh: AbortController | null = null
  let activeSubmit: AbortController | null = null
  let hasInitialFetched = false
  let startupCheckNotified = false
  const photoUrlCache = new Map<string, string>()

  const notifyStartupCheck = (outcome: StartupCheckOutcome): void => {
    if (disposed || startupCheckNotified) return
    startupCheckNotified = true
    onStartupCheck?.(outcome)
  }

  const revokePhotoCache = (): void => {
    if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
      for (const objectUrl of photoUrlCache.values()) {
        URL.revokeObjectURL(objectUrl)
      }
    }
    photoUrlCache.clear()
  }

  const setSnapshot = (updater: (prev: SafetyCheckinSnapshot) => SafetyCheckinSnapshot): void => {
    if (disposed) return
    state.set(updater(state.getSnapshot()))
  }

  const refresh = async (opts?: {
    readonly forceRelogin?: boolean
    readonly isStartup?: boolean
  }): Promise<void> => {
    if (disposed) return
    const config = store.source.getSnapshot()
    if (!isConfigComplete(config)) {
      setSnapshot((prev) => ({
        ...prev,
        grids: [],
        selectedGridId: null,
        isLoading: false,
        error: null,
      }))
      return
    }

    activeRefresh?.abort()
    const abort = new AbortController()
    activeRefresh = abort

    setSnapshot((prev) => ({
      ...prev,
      isLoading: true,
      error: prev.grids.length > 0 ? prev.error : null,
    }))

    try {
      const result = await fetchCheckinStatus(
        http,
        config.cookieJarJson,
        {
          username: config.username,
          password: config.password,
          gridId: config.gridId,
        },
        { forceRelogin: opts?.forceRelogin, signal: abort.signal }
      )
      if (disposed || abort.signal.aborted) return
      store.actions.saveSession(result.cookieJarJson)
      setSnapshot((prev) => ({
        ...prev,
        grids: result.grids,
        selectedGridId: pickSelectedGridId(result.grids, prev.selectedGridId, config.gridId),
        isLoading: false,
        error: null,
        refreshError: null,
        updatedAt: Date.now(),
      }))
      if (opts?.isStartup) {
        if (result.grids.length === 0) {
          notifyStartupCheck({ kind: "unknown" })
        } else {
          const pending = result.grids.filter((g) => !g.done)
          if (pending.length === 0) {
            notifyStartupCheck({ kind: "done" })
          } else {
            notifyStartupCheck({
              kind: "pending",
              pendingCount: pending.length,
              firstPendingName: pending[0]?.name,
            })
          }
        }
      }
    } catch (error) {
      if (disposed || abort.signal.aborted) return
      const failure = toFailure(error)
      setSnapshot((prev) => ({
        ...prev,
        isLoading: false,
        error: prev.grids.length === 0 ? failure : prev.error,
        refreshError: prev.grids.length > 0 ? failure : prev.refreshError,
        refreshErrorSeq: prev.grids.length > 0 ? prev.refreshErrorSeq + 1 : prev.refreshErrorSeq,
      }))
      if (opts?.isStartup) {
        notifyStartupCheck({ kind: "unknown" })
      }
    } finally {
      if (activeRefresh === abort) {
        activeRefresh = null
      }
    }
  }

  const saveAndVerify = async (input: SaveAndVerifyInput): Promise<readonly SafetyGridItem[]> => {
    if (disposed) return []
    const lat = formatCoordinate(input.latitude, "lat")
    const lon = formatCoordinate(input.longitude, "lon")
    if (!lat || !lon) {
      throw new SafetyCheckinError("not_configured", "Invalid coordinates")
    }

    activeRefresh?.abort()
    const abort = new AbortController()
    activeRefresh = abort

    const result = await fetchCheckinStatus(
      http,
      "",
      {
        username: input.username.trim(),
        password: input.password,
        gridId: input.gridId.trim(),
      },
      { forceRelogin: true, signal: abort.signal }
    )
    if (disposed || abort.signal.aborted) return result.grids

    revokePhotoCache()
    store.actions.saveConfig({
      username: input.username.trim(),
      password: input.password,
      gridId: input.gridId.trim(),
      latitude: lat,
      longitude: lon,
      resetSession: true,
    })
    store.actions.saveSession(result.cookieJarJson)

    setSnapshot((prev) => ({
      ...prev,
      grids: result.grids,
      selectedGridId: pickSelectedGridId(result.grids, null, input.gridId),
      isLoading: false,
      error: null,
      refreshError: null,
      updatedAt: Date.now(),
    }))
    return result.grids
  }

  const submit = async (input: SubmitFormInput): Promise<SafetyCheckinSubmitResult> => {
    if (disposed) {
      throw new SafetyCheckinError("network", "Plugin disposed")
    }
    const config = store.source.getSnapshot()
    const lat = formatCoordinate(config.latitude, "lat")
    const lon = formatCoordinate(config.longitude, "lon")
    if (!config.username.trim() || !config.password || !lat || !lon) {
      throw new SafetyCheckinError("not_configured", "Configuration incomplete")
    }

    activeSubmit?.abort()
    const abort = new AbortController()
    activeSubmit = abort

    setSnapshot((prev) => ({ ...prev, isSubmitting: true }))

    try {
      const preparedPhotos = await Promise.all(
        input.photos.map((photo, index) => preparePhotoForUpload(photo, index))
      )
      const jittered = jitterCoordinates(lat, lon)
      const submitted = await submitSafetyCheckin(
        http,
        config.cookieJarJson,
        {
          username: config.username,
          password: config.password,
          gridId: config.gridId,
        },
        {
          gridId: input.gridId,
          latitude: jittered.latitude,
          longitude: jittered.longitude,
          hasIssue: input.hasIssue,
          issueDetail: input.issueDetail,
          photos: preparedPhotos,
        },
        abort.signal
      )
      if (!disposed) {
        store.actions.saveSession(submitted.cookieJarJson)
      }
      // Refresh grid status so UI immediately reflects today's done state & photos.
      await refresh()
      return submitted.result
    } finally {
      if (activeSubmit === abort) {
        activeSubmit = null
      }
      setSnapshot((prev) => ({ ...prev, isSubmitting: false }))
    }
  }

  const loadPhotoUrl = async (photoPath: string): Promise<string> => {
    const cached = photoUrlCache.get(photoPath)
    if (cached) return cached
    const config = store.source.getSnapshot()
    const blob = await fetchPhotoBlob(http, config.cookieJarJson, photoPath)
    if (disposed) return ""
    const objectUrl = URL.createObjectURL(blob)
    photoUrlCache.set(photoPath, objectUrl)
    return objectUrl
  }

  const selectGrid = (gridId: number): void => {
    setSnapshot((prev) => {
      if (prev.selectedGridId === gridId) return prev
      return { ...prev, selectedGridId: gridId }
    })
  }

  const clearConfig = (): void => {
    activeRefresh?.abort()
    activeSubmit?.abort()
    revokePhotoCache()
    store.actions.clearAll()
    setSnapshot(() => INITIAL_SNAPSHOT)
  }

  const maybeInitialFetch = (): void => {
    if (disposed || hasInitialFetched) return
    if (!store.hydrated.getSnapshot()) return
    hasInitialFetched = true
    if (isConfigComplete(store.source.getSnapshot())) {
      void refresh({ isStartup: true })
    }
  }

  const unsubHydrated = store.hydrated.subscribe(maybeInitialFetch)
  maybeInitialFetch()

  return {
    state,
    refresh,
    selectGrid,
    saveAndVerify,
    submit,
    loadPhotoUrl,
    clearConfig,
    dispose() {
      disposed = true
      unsubHydrated()
      activeRefresh?.abort()
      activeSubmit?.abort()
      revokePhotoCache()
    },
  }
}
