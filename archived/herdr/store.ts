import { createObservableSource, defineStore, type ObservableSource } from "@orahako/sdk"
import {
  closeHerdrPane,
  createHerdrTab,
  createHerdrWorkspace,
  exportHerdrLayout,
  fetchBridgeHealth,
  fetchHerdrPaneCols,
  focusHerdrPane,
  getHerdrSessionSnapshot,
  HerdrClientError,
  listHerdrAgentManifests,
  normalizeBridgeUrl,
  promptHerdrAgent,
  readHerdrPaneOutput,
  renameHerdrPane,
  sendHerdrPaneKeys,
  sendHerdrPaneText,
  setHerdrSplitRatio,
  splitHerdrPane,
  startHerdrAgent,
  streamHerdrEvents,
  streamHerdrPanesOutput,
  type HerdrBridgeConfig,
} from "./client"
import type {
  HerdrConnectionState,
  HerdrHealthResponse,
  HerdrLayoutExport,
  HerdrLayoutNode,
  HerdrPaneInfo,
  HerdrPaneReadResult,
  HerdrReadMode,
  HerdrSplitDirection,
  HerdrTabInfo,
  HerdrWorkspaceInfo,
} from "./types"

const MAX_COMMAND_HISTORY = 30

export interface HerdrSettingsState {
  readonly bridgeUrl: string
  readonly token: string
  readonly readLines: number
  readonly fontSize: number
  readonly fontFamily: string
  readonly autoFitText: boolean
  readonly notifyOnComplete: boolean
  readonly autoAttachAgents: boolean
  readonly sidebarCollapsed: boolean
  readonly commandHistory: readonly string[]
}

export const herdrSettingsStore = defineStore({
  init: (): HerdrSettingsState => ({
    bridgeUrl: "http://127.0.0.1:4789",
    token: "",
    readLines: 200,
    fontSize: 13,
    fontFamily: "",
    autoFitText: true,
    notifyOnComplete: true,
    autoAttachAgents: false,
    sidebarCollapsed: false,
    commandHistory: [],
  }),
  persist: {
    key: "herdr-config",
    mode: "local",
  },
  actions: {
    saveConfig(ctx, next: Partial<HerdrSettingsState>) {
      ctx.set((prev) => ({
        ...prev,
        bridgeUrl:
          next.bridgeUrl !== undefined ? normalizeBridgeUrl(next.bridgeUrl) : prev.bridgeUrl,
        token: next.token !== undefined ? next.token.trim() : prev.token,
        readLines:
          typeof next.readLines === "number" && Number.isFinite(next.readLines)
            ? Math.min(1000, Math.max(40, Math.round(next.readLines)))
            : prev.readLines,
        fontSize:
          typeof next.fontSize === "number" && Number.isFinite(next.fontSize)
            ? Math.min(18, Math.max(11, Math.round(next.fontSize)))
            : prev.fontSize,
        fontFamily:
          next.fontFamily !== undefined ? next.fontFamily.trim() : prev.fontFamily,
        autoFitText: next.autoFitText !== undefined ? next.autoFitText : prev.autoFitText,
      }))
    },
    setFontSize(ctx, size: number) {
      const clamped = Math.min(18, Math.max(11, Math.round(size)))
      ctx.set((prev) => (prev.fontSize === clamped ? prev : { ...prev, fontSize: clamped }))
    },
    toggleAutoFitText(ctx) {
      ctx.set((prev) => ({ ...prev, autoFitText: !prev.autoFitText }))
    },
    toggleNotifications(ctx) {
      ctx.set((prev) => ({ ...prev, notifyOnComplete: !prev.notifyOnComplete }))
    },
    toggleAutoAttachAgents(ctx) {
      ctx.set((prev) => ({ ...prev, autoAttachAgents: !prev.autoAttachAgents }))
    },
    toggleSidebar(ctx) {
      ctx.set((prev) => ({ ...prev, sidebarCollapsed: !prev.sidebarCollapsed }))
    },
    pushCommandHistory(ctx, command: string) {
      const trimmed = command.trim()
      if (!trimmed) return
      ctx.set((prev) => ({
        ...prev,
        commandHistory: [
          trimmed,
          ...prev.commandHistory.filter((entry) => entry !== trimmed),
        ].slice(0, MAX_COMMAND_HISTORY),
      }))
    },
    clearToken(ctx) {
      ctx.set((prev) => ({ ...prev, token: "" }))
    },
  },
})

export type HerdrSettingsStoreInstance = ReturnType<typeof herdrSettingsStore.create>

export interface HerdrConsoleSnapshot {
  readonly connection: HerdrConnectionState
  readonly liveStream: boolean
  readonly paneStreamLive: boolean
  readonly readMode: HerdrReadMode
  readonly herdrVersion: string | null
  readonly errorMessage: string | null
  readonly focusedPaneId: string | null
  readonly workspaces: readonly HerdrWorkspaceInfo[]
  readonly tabs: readonly HerdrTabInfo[]
  readonly panes: readonly HerdrPaneInfo[]
  readonly availableAgents: readonly string[]
  readonly activeWorkspaceId: string | null
  readonly activeTabId: string | null
  readonly activeLayout: HerdrLayoutExport | null
  readonly paneCols: Readonly<Record<string, number>>
  readonly selectedPaneId: string | null
  readonly zoomedPaneId: string | null
  readonly outputs: Readonly<Record<string, HerdrPaneReadResult>>
  readonly isLoading: boolean
  readonly isReadingOutput: boolean
  readonly updatedAt: number | null
}

const INITIAL_SNAPSHOT: HerdrConsoleSnapshot = {
  connection: "unconfigured",
  liveStream: false,
  paneStreamLive: false,
  readMode: "visible",
  herdrVersion: null,
  errorMessage: null,
  focusedPaneId: null,
  workspaces: [],
  tabs: [],
  panes: [],
  availableAgents: [],
  activeWorkspaceId: null,
  activeTabId: null,
  activeLayout: null,
  paneCols: {},
  selectedPaneId: null,
  zoomedPaneId: null,
  outputs: {},
  isLoading: false,
  isReadingOutput: false,
  updatedAt: null,
}

export interface HerdrController {
  readonly state: ObservableSource<HerdrConsoleSnapshot>
  readonly refresh: () => Promise<void>
  readonly connect: () => Promise<void>
  readonly disconnect: () => void
  readonly selectWorkspace: (workspaceId: string) => Promise<void>
  readonly selectTab: (tabId: string) => Promise<void>
  readonly selectPane: (paneId: string) => Promise<void>
  readonly toggleZoom: (paneId?: string | null) => void
  readonly setSplitRatio: (path: readonly boolean[], ratio: number) => Promise<void>
  readonly setReadMode: (mode: HerdrReadMode) => Promise<void>
  readonly refreshOutput: (paneId?: string) => Promise<void>
  readonly sendInput: (paneId: string, text: string) => Promise<void>
  readonly sendKeys: (paneId: string, keys: readonly string[]) => Promise<void>
  readonly focusPane: (paneId: string) => Promise<void>
  readonly renamePane: (paneId: string, label: string | null) => Promise<void>
  readonly splitPane: (targetPaneId: string, direction: HerdrSplitDirection) => Promise<void>
  readonly closePane: (paneId: string) => Promise<void>
  readonly createWorkspace: (label?: string, cwd?: string) => Promise<void>
  readonly createTab: (workspaceId: string, label?: string) => Promise<void>
  readonly startAgent: (paneId: string, kind: string, name: string) => Promise<void>
  readonly testConnection: (bridgeUrl: string) => Promise<HerdrHealthResponse>
  readonly dispose: () => void
}

const SSE_RECONNECT_DELAY_MS = 4_000
const FALLBACK_POLL_MS = 5_000
const EVENT_DEBOUNCE_MS = 200

export function collectLayoutPaneIds(node: HerdrLayoutNode | null | undefined): string[] {
  if (!node) return []
  if (node.type === "pane") {
    return node.pane_id ? [node.pane_id] : []
  }
  return [...collectLayoutPaneIds(node.first), ...collectLayoutPaneIds(node.second)]
}

function updateLayoutRatioAtPath(
  node: HerdrLayoutNode,
  path: readonly boolean[],
  ratio: number
): HerdrLayoutNode {
  if (node.type !== "split") return node
  if (path.length === 0) {
    return { ...node, ratio }
  }
  const [step, ...rest] = path
  if (!step) {
    return { ...node, first: updateLayoutRatioAtPath(node.first, rest, ratio) }
  }
  return { ...node, second: updateLayoutRatioAtPath(node.second, rest, ratio) }
}

export interface HerdrAgentTransitionEvent {
  readonly kind: "completed" | "blocked"
  readonly pane: HerdrPaneInfo
  readonly workspaceLabel: string
}

export function createHerdrController(options: {
  readonly settingsStore: HerdrSettingsStoreInstance
  readonly fetchImpl?: typeof fetch
  readonly onAgentTransition?: (event: HerdrAgentTransitionEvent) => void
}): HerdrController {
  const { settingsStore, fetchImpl = fetch, onAgentTransition } = options
  const source = createObservableSource<HerdrConsoleSnapshot>(INITIAL_SNAPSHOT)

  let disposed = false
  let baselineReady = false
  const prevAgentStates = new Map<
    string,
    { readonly status: HerdrPaneInfo["agent_status"]; readonly completionSeq: number | null }
  >()
  let streamAbort: AbortController | null = null
  let panesStreamAbort: AbortController | null = null
  let panesStreamKey: string | null = null
  let panesReconnectTimer: ReturnType<typeof setTimeout> | null = null
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null
  let pollTimer: ReturnType<typeof setInterval> | null = null
  let debounceTimer: ReturnType<typeof setTimeout> | null = null
  let inFlightRefresh: Promise<void> | null = null

  const patch = (next: Partial<HerdrConsoleSnapshot>): void => {
    if (disposed) return
    source.set((prev) => ({ ...prev, ...next }))
  }

  const getConfig = (): HerdrBridgeConfig | null => {
    const state = settingsStore.source.getSnapshot()
    const token = state.token.trim()
    if (!token) return null
    return {
      bridgeUrl: normalizeBridgeUrl(state.bridgeUrl),
      token,
    }
  }

  const clearTimers = (): void => {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer)
      reconnectTimer = null
    }
    if (pollTimer) {
      clearInterval(pollTimer)
      pollTimer = null
    }
    if (debounceTimer) {
      clearTimeout(debounceTimer)
      debounceTimer = null
    }
  }

  const stopPanesStream = (): void => {
    if (panesReconnectTimer) {
      clearTimeout(panesReconnectTimer)
      panesReconnectTimer = null
    }
    if (panesStreamAbort) {
      panesStreamAbort.abort()
      panesStreamAbort = null
    }
    panesStreamKey = null
    patch({ paneStreamLive: false })
  }

  const stopAllStreams = (): void => {
    clearTimers()
    stopPanesStream()
    if (streamAbort) {
      streamAbort.abort()
      streamAbort = null
    }
    patch({ liveStream: false })
  }

  const getVisiblePaneIds = (snap: HerdrConsoleSnapshot): string[] => {
    if (snap.zoomedPaneId && snap.panes.some((p) => p.pane_id === snap.zoomedPaneId)) {
      return [snap.zoomedPaneId]
    }
    const fromLayout = collectLayoutPaneIds(snap.activeLayout?.root)
    if (fromLayout.length > 0) return fromLayout
    if (snap.activeTabId) {
      return snap.panes.filter((p) => p.tab_id === snap.activeTabId).map((p) => p.pane_id)
    }
    return snap.selectedPaneId ? [snap.selectedPaneId] : []
  }

  const readPanesOnce = async (paneIds: readonly string[]): Promise<void> => {
    const config = getConfig()
    if (!config || disposed || paneIds.length === 0) return
    const lines = settingsStore.source.getSnapshot().readLines
    const readMode = source.getSnapshot().readMode
    patch({ isReadingOutput: true })
    try {
      const results = await Promise.all(
        paneIds.map(async (paneId) => {
          try {
            return await readHerdrPaneOutput(config, paneId, lines, fetchImpl, undefined, readMode)
          } catch {
            return null
          }
        })
      )
      if (disposed) return
      const nextOutputs: Record<string, HerdrPaneReadResult> = {
        ...source.getSnapshot().outputs,
      }
      for (const item of results) {
        if (item) nextOutputs[item.pane_id] = item
      }
      patch({ outputs: nextOutputs, isReadingOutput: false })
    } catch {
      if (!disposed) patch({ isReadingOutput: false })
    }
  }

  const ensurePanesStream = (): void => {
    const config = getConfig()
    const snap = source.getSnapshot()
    const paneIds = getVisiblePaneIds(snap)
    if (!config || paneIds.length === 0 || disposed) {
      stopPanesStream()
      return
    }

    const lines = settingsStore.source.getSnapshot().readLines
    const readMode = snap.readMode
    const sortedKey = [...paneIds].sort().join(",")
    const nextKey = `${config.bridgeUrl}|${sortedKey}|${readMode}|${lines}`
    if (panesStreamKey === nextKey && panesStreamAbort && !panesStreamAbort.signal.aborted) {
      return
    }

    stopPanesStream()
    panesStreamKey = nextKey
    const abortController = new AbortController()
    panesStreamAbort = abortController

    void streamHerdrPanesOutput(
      config,
      { paneIds, source: readMode, lines, intervalMs: 150 },
      {
        onReady: () => {
          if (!disposed && panesStreamKey === nextKey) {
            patch({ paneStreamLive: true })
          }
        },
        onFrame: (frame) => {
          if (disposed) return
          source.set((prev) => ({
            ...prev,
            outputs: {
              ...prev.outputs,
              [frame.pane_id]: frame,
            },
            isReadingOutput: false,
            updatedAt: Date.now(),
          }))
        },
      },
      abortController.signal,
      fetchImpl
    )
      .catch(() => {
        if (!disposed && panesStreamKey === nextKey) {
          patch({ paneStreamLive: false })
        }
      })
      .finally(() => {
        if (disposed || abortController.signal.aborted || panesStreamKey !== nextKey) return
        patch({ paneStreamLive: false })
        panesReconnectTimer = setTimeout(() => {
          panesReconnectTimer = null
          if (!disposed) {
            panesStreamKey = null
            ensurePanesStream()
          }
        }, SSE_RECONNECT_DELAY_MS)
      })
  }

  const loadLayoutForTab = async (tabId: string): Promise<HerdrLayoutExport | null> => {
    const config = getConfig()
    if (!config || disposed) return null
    try {
      return await exportHerdrLayout(config, tabId, fetchImpl)
    } catch {
      return null
    }
  }

  const refresh = async (): Promise<void> => {
    if (disposed) return
    if (inFlightRefresh) return inFlightRefresh

    const config = getConfig()
    if (!config) {
      stopAllStreams()
      patch({
        connection: "unconfigured",
        errorMessage: null,
        workspaces: [],
        tabs: [],
        panes: [],
        activeWorkspaceId: null,
        activeTabId: null,
        activeLayout: null,
        selectedPaneId: null,
        zoomedPaneId: null,
        outputs: {},
        isLoading: false,
      })
      return
    }

    const run = (async () => {
      const prev = source.getSnapshot()
      patch({
        connection: prev.connection === "connected" ? "connected" : "connecting",
        isLoading: true,
      })
      try {
        const [snapshot, manifests] = await Promise.all([
          getHerdrSessionSnapshot(config, fetchImpl),
          source.getSnapshot().availableAgents.length > 0
            ? Promise.resolve(source.getSnapshot().availableAgents)
            : listHerdrAgentManifests(config, fetchImpl).catch(() => []),
        ])
        if (disposed) return

        const current = source.getSnapshot()

        // Resolve active workspace
        const wsStillExists =
          current.activeWorkspaceId != null &&
          snapshot.workspaces.some((w) => w.workspace_id === current.activeWorkspaceId)
        const nextWorkspaceId = wsStillExists
          ? current.activeWorkspaceId
          : (snapshot.focused_workspace_id ?? snapshot.workspaces[0]?.workspace_id ?? null)

        // Resolve active tab within active workspace
        const wsTabs = snapshot.tabs.filter((t) => t.workspace_id === nextWorkspaceId)
        const tabStillExists =
          current.activeTabId != null && wsTabs.some((t) => t.tab_id === current.activeTabId)
        const wsObj = snapshot.workspaces.find((w) => w.workspace_id === nextWorkspaceId)
        const nextTabId = tabStillExists
          ? current.activeTabId
          : (wsObj?.active_tab_id && wsTabs.some((t) => t.tab_id === wsObj.active_tab_id)
              ? wsObj.active_tab_id
              : (wsTabs.find((t) => t.focused)?.tab_id ?? wsTabs[0]?.tab_id ?? null))

        const layout = nextTabId ? await loadLayoutForTab(nextTabId) : null
        if (disposed) return

        const tabPaneIds = nextTabId
          ? snapshot.panes.filter((p) => p.tab_id === nextTabId).map((p) => p.pane_id)
          : []
        const firstTabPaneId = tabPaneIds[0] ?? null
        const paneCols = firstTabPaneId
          ? await fetchHerdrPaneCols(config, firstTabPaneId, fetchImpl).catch(() => ({}))
          : {}
        if (disposed) return
        const selectedStillInTab =
          current.selectedPaneId != null && tabPaneIds.includes(current.selectedPaneId)
        const nextSelectedPaneId = selectedStillInTab
          ? current.selectedPaneId
          : (layout?.focused_pane_id && tabPaneIds.includes(layout.focused_pane_id)
              ? layout.focused_pane_id
              : (tabPaneIds[0] ?? null))

        const nextZoomedPaneId =
          current.zoomedPaneId && tabPaneIds.includes(current.zoomedPaneId)
            ? current.zoomedPaneId
            : null

        // Detect agent completion / blocked transitions against previous snapshot baseline.
        const wsLabels = new Map<string, string>()
        for (const ws of snapshot.workspaces) {
          wsLabels.set(ws.workspace_id, ws.label?.trim() || ws.workspace_id)
        }
        const activeIds = new Set<string>()
        for (const pane of snapshot.panes) {
          if (!pane.agent) continue
          activeIds.add(pane.pane_id)
          const nextCompletionSeq =
            typeof pane.completion_seq === "number" ? pane.completion_seq : null
          const prevEntry = prevAgentStates.get(pane.pane_id)
          if (baselineReady && prevEntry && onAgentTransition) {
            const workspaceLabel = wsLabels.get(pane.workspace_id) ?? pane.workspace_id
            const becameBlocked =
              prevEntry.status !== "blocked" && pane.agent_status === "blocked"
            const becameCompleted =
              (prevEntry.status === "working" &&
                (pane.agent_status === "idle" || pane.agent_status === "done")) ||
              (nextCompletionSeq !== null &&
                prevEntry.completionSeq !== null &&
                nextCompletionSeq > prevEntry.completionSeq)

            if (becameBlocked) {
              onAgentTransition({ kind: "blocked", pane, workspaceLabel })
            } else if (becameCompleted) {
              onAgentTransition({ kind: "completed", pane, workspaceLabel })
            }
          }
          prevAgentStates.set(pane.pane_id, {
            status: pane.agent_status,
            completionSeq: nextCompletionSeq,
          })
        }
        for (const existingId of Array.from(prevAgentStates.keys())) {
          if (!activeIds.has(existingId)) prevAgentStates.delete(existingId)
        }
        baselineReady = true

        patch({
          connection: "connected",
          herdrVersion: snapshot.version,
          errorMessage: null,
          focusedPaneId: snapshot.focused_pane_id ?? null,
          workspaces: snapshot.workspaces,
          tabs: snapshot.tabs,
          panes: snapshot.panes,
          availableAgents: manifests,
          activeWorkspaceId: nextWorkspaceId,
          activeTabId: nextTabId,
          activeLayout: layout,
          paneCols,
          selectedPaneId: nextSelectedPaneId,
          zoomedPaneId: nextZoomedPaneId,
          isLoading: false,
          updatedAt: Date.now(),
        })

        ensurePanesStream()
        const visibleIds = getVisiblePaneIds(source.getSnapshot())
        const missingIds = visibleIds.filter((id) => !source.getSnapshot().outputs[id])
        if (missingIds.length > 0) {
          void readPanesOnce(missingIds)
        }
      } catch (err) {
        if (disposed) return
        const message =
          err instanceof HerdrClientError || err instanceof Error
            ? err.message
            : "Failed to connect to Herdr bridge"
        patch({
          connection: "error",
          errorMessage: message,
          isLoading: false,
        })
      }
    })()

    inFlightRefresh = run
    try {
      await run
    } finally {
      if (inFlightRefresh === run) {
        inFlightRefresh = null
      }
    }
  }

  const scheduleDebouncedRefresh = (): void => {
    if (disposed || debounceTimer) return
    debounceTimer = setTimeout(() => {
      debounceTimer = null
      void refresh()
    }, EVENT_DEBOUNCE_MS)
  }

  const startStreamLoop = (): void => {
    stopAllStreams()
    const config = getConfig()
    if (!config || disposed) return

    const abortController = new AbortController()
    streamAbort = abortController

    ensurePanesStream()

    pollTimer = setInterval(() => {
      const current = source.getSnapshot()
      if (!disposed && !current.liveStream) {
        void refresh()
      } else if (!disposed && !current.paneStreamLive) {
        const ids = getVisiblePaneIds(current)
        if (ids.length > 0) void readPanesOnce(ids)
      }
    }, FALLBACK_POLL_MS)

    void streamHerdrEvents(
      config,
      {
        onReady: () => {
          if (!disposed) patch({ liveStream: true })
        },
        onEvent: () => {
          scheduleDebouncedRefresh()
        },
      },
      abortController.signal,
      fetchImpl
    )
      .catch(() => {
        if (!disposed) patch({ liveStream: false })
      })
      .finally(() => {
        if (disposed || abortController.signal.aborted) return
        patch({ liveStream: false })
        reconnectTimer = setTimeout(() => {
          reconnectTimer = null
          if (!disposed && getConfig()) {
            startStreamLoop()
          }
        }, SSE_RECONNECT_DELAY_MS)
      })
  }

  const connect = async (): Promise<void> => {
    await refresh()
    if (!disposed && getConfig()) {
      startStreamLoop()
    }
  }

  const disconnect = (): void => {
    stopAllStreams()
    baselineReady = false
    prevAgentStates.clear()
    settingsStore.actions.clearToken()
    patch({
      connection: "unconfigured",
      errorMessage: null,
      workspaces: [],
      tabs: [],
      panes: [],
      activeWorkspaceId: null,
      activeTabId: null,
      activeLayout: null,
      selectedPaneId: null,
      zoomedPaneId: null,
      outputs: {},
    })
  }

  const selectTabInternal = async (tabId: string, preferredPaneId?: string): Promise<void> => {
    if (disposed) return
    const snap = source.getSnapshot()
    const tab = snap.tabs.find((t) => t.tab_id === tabId)
    const nextWorkspaceId = tab?.workspace_id ?? snap.activeWorkspaceId
    const layout = await loadLayoutForTab(tabId)
    if (disposed) return

    const config = getConfig()
    const tabPaneIds = snap.panes.filter((p) => p.tab_id === tabId).map((p) => p.pane_id)
    const paneCols =
      config && tabPaneIds[0]
        ? await fetchHerdrPaneCols(config, tabPaneIds[0], fetchImpl).catch(() => ({}))
        : {}
    if (disposed) return

    const nextSelected =
      preferredPaneId && tabPaneIds.includes(preferredPaneId)
        ? preferredPaneId
        : (layout?.focused_pane_id && tabPaneIds.includes(layout.focused_pane_id)
            ? layout.focused_pane_id
            : (tabPaneIds[0] ?? null))

    patch({
      activeWorkspaceId: nextWorkspaceId,
      activeTabId: tabId,
      activeLayout: layout,
      paneCols,
      selectedPaneId: nextSelected,
      zoomedPaneId: null,
    })

    ensurePanesStream()
    const visibleIds = getVisiblePaneIds(source.getSnapshot())
    if (visibleIds.length > 0) {
      await readPanesOnce(visibleIds)
    }
  }

  const selectWorkspace = async (workspaceId: string): Promise<void> => {
    if (disposed) return
    const snap = source.getSnapshot()
    const ws = snap.workspaces.find((w) => w.workspace_id === workspaceId)
    const wsTabs = snap.tabs.filter((t) => t.workspace_id === workspaceId)
    const targetTabId =
      ws?.active_tab_id && wsTabs.some((t) => t.tab_id === ws.active_tab_id)
        ? ws.active_tab_id
        : (wsTabs.find((t) => t.focused)?.tab_id ?? wsTabs[0]?.tab_id ?? null)

    if (targetTabId) {
      await selectTabInternal(targetTabId)
    } else {
      patch({
        activeWorkspaceId: workspaceId,
        activeTabId: null,
        activeLayout: null,
        selectedPaneId: null,
        zoomedPaneId: null,
      })
      stopPanesStream()
    }
  }

  const selectTab = async (tabId: string): Promise<void> => {
    await selectTabInternal(tabId)
  }

  const selectPane = async (paneId: string): Promise<void> => {
    if (disposed) return
    const snap = source.getSnapshot()
    const pane = snap.panes.find((p) => p.pane_id === paneId)
    if (!pane) return

    if (pane.tab_id !== snap.activeTabId || pane.workspace_id !== snap.activeWorkspaceId) {
      await selectTabInternal(pane.tab_id, paneId)
      return
    }

    patch({
      selectedPaneId: paneId,
      zoomedPaneId: snap.zoomedPaneId ? paneId : null,
    })
    ensurePanesStream()
    if (!source.getSnapshot().outputs[paneId]) {
      await readPanesOnce([paneId])
    }
  }

  const toggleZoom = (paneId?: string | null): void => {
    if (disposed) return
    const snap = source.getSnapshot()
    const target = paneId ?? snap.selectedPaneId
    if (!target) return
    const nextZoomed = snap.zoomedPaneId === target ? null : target
    patch({ zoomedPaneId: nextZoomed, selectedPaneId: target })
    ensurePanesStream()
  }

  const setSplitRatio = async (path: readonly boolean[], ratio: number): Promise<void> => {
    const config = getConfig()
    const snap = source.getSnapshot()
    if (!config || !snap.activeLayout) return
    const clamped = Math.min(0.9, Math.max(0.1, ratio))

    // Optimistic local layout update for smooth drag feedback.
    patch({
      activeLayout: {
        ...snap.activeLayout,
        root: updateLayoutRatioAtPath(snap.activeLayout.root, path, clamped),
      },
    })

    await setHerdrSplitRatio(
      config,
      { tabId: snap.activeTabId, path, ratio: clamped },
      fetchImpl
    )
  }

  const setReadMode = async (mode: HerdrReadMode): Promise<void> => {
    if (disposed || source.getSnapshot().readMode === mode) return
    patch({ readMode: mode })
    ensurePanesStream()
    const ids = getVisiblePaneIds(source.getSnapshot())
    if (ids.length > 0) {
      await readPanesOnce(ids)
    }
  }

  const refreshOutput = async (paneId?: string): Promise<void> => {
    const snap = source.getSnapshot()
    const ids = paneId ? [paneId] : getVisiblePaneIds(snap)
    if (ids.length > 0) {
      await readPanesOnce(ids)
    }
  }

  const sendInput = async (paneId: string, text: string): Promise<void> => {
    const config = getConfig()
    if (!config) throw new HerdrClientError("Bridge not configured", "unconfigured")
    const trimmed = text.trim()
    if (!trimmed) return

    const pane = source.getSnapshot().panes.find((entry) => entry.pane_id === paneId)
    if (pane?.agent) {
      await promptHerdrAgent(config, paneId, trimmed, fetchImpl)
    } else {
      await sendHerdrPaneText(config, paneId, trimmed, fetchImpl)
      await sendHerdrPaneKeys(config, paneId, ["Enter"], fetchImpl)
    }
    settingsStore.actions.pushCommandHistory(trimmed)
    scheduleDebouncedRefresh()
  }

  const sendKeys = async (paneId: string, keys: readonly string[]): Promise<void> => {
    const config = getConfig()
    if (!config) throw new HerdrClientError("Bridge not configured", "unconfigured")
    await sendHerdrPaneKeys(config, paneId, keys, fetchImpl)
    scheduleDebouncedRefresh()
  }

  const focusPane = async (paneId: string): Promise<void> => {
    const config = getConfig()
    if (!config) throw new HerdrClientError("Bridge not configured", "unconfigured")
    await focusHerdrPane(config, paneId, fetchImpl)
    scheduleDebouncedRefresh()
  }

  const renamePane = async (paneId: string, label: string | null): Promise<void> => {
    const config = getConfig()
    if (!config) throw new HerdrClientError("Bridge not configured", "unconfigured")
    await renameHerdrPane(config, paneId, label?.trim() || null, fetchImpl)
    await refresh()
  }

  const splitPane = async (
    targetPaneId: string,
    direction: HerdrSplitDirection
  ): Promise<void> => {
    const config = getConfig()
    if (!config) throw new HerdrClientError("Bridge not configured", "unconfigured")
    await splitHerdrPane(config, { targetPaneId, direction, focus: true }, fetchImpl)
    await refresh()
  }

  const closePane = async (paneId: string): Promise<void> => {
    const config = getConfig()
    if (!config) throw new HerdrClientError("Bridge not configured", "unconfigured")
    await closeHerdrPane(config, paneId, fetchImpl)
    await refresh()
  }

  const createWorkspace = async (label?: string, cwd?: string): Promise<void> => {
    const config = getConfig()
    if (!config) throw new HerdrClientError("Bridge not configured", "unconfigured")
    await createHerdrWorkspace(config, { label, cwd, focus: true }, fetchImpl)
    await refresh()
  }

  const createTab = async (workspaceId: string, label?: string): Promise<void> => {
    const config = getConfig()
    if (!config) throw new HerdrClientError("Bridge not configured", "unconfigured")
    await createHerdrTab(config, { workspaceId, label, focus: true }, fetchImpl)
    await refresh()
  }

  const startAgent = async (paneId: string, kind: string, name: string): Promise<void> => {
    const config = getConfig()
    if (!config) throw new HerdrClientError("Bridge not configured", "unconfigured")
    await startHerdrAgent(config, { paneId, kind, name: name.trim() || kind }, fetchImpl)
    await refresh()
  }

  const testConnection = async (bridgeUrl: string): Promise<HerdrHealthResponse> => {
    return fetchBridgeHealth(bridgeUrl, fetchImpl)
  }

  const unsubscribeHydrated = settingsStore.hydrated.subscribe(() => {
    if (settingsStore.hydrated.getSnapshot() && !disposed && getConfig()) {
      void connect()
    }
  })

  if (settingsStore.hydrated.getSnapshot() && getConfig()) {
    void connect()
  }

  const dispose = (): void => {
    if (disposed) return
    disposed = true
    unsubscribeHydrated()
    stopAllStreams()
  }

  return {
    state: source,
    refresh,
    connect,
    disconnect,
    selectWorkspace,
    selectTab,
    selectPane,
    toggleZoom,
    setSplitRatio,
    setReadMode,
    refreshOutput,
    sendInput,
    sendKeys,
    focusPane,
    renamePane,
    splitPane,
    closePane,
    createWorkspace,
    createTab,
    startAgent,
    testConnection,
    dispose,
  }
}
