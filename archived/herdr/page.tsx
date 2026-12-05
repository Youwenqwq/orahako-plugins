import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import {
  AlertTriangle,
  Bell,
  BellOff,
  Bot,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  CornerDownLeft,
  FolderKanban,
  Maximize,
  Minimize,
  Minus,
  PanelLeftClose,
  PanelLeftOpen,
  Plug,
  Plus,
  RefreshCw,
  Scaling,
  Search,
  Send,
  SlidersHorizontal,
  Terminal,
  TerminalSquare,
  X,
} from "lucide-react"
import { toast } from "sonner"
import {
  isRouteActive,
  type DerivedComponentProps,
  type ObservableSource,
  type RouteLocation,
  type SlotComponent,
} from "@orahako/sdk"
import {
  Badge,
  Button,
  cn,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Input,
  Skeleton,
  Textarea,
  useHaptics,
} from "@orahako/ui-primitives"
import { stripAnsi } from "./ansi"
import type { HerdrDictionary } from "./dictionary"
import {
  ClosePaneDialog,
  ConnectionModal,
  NewWorkspaceModal,
  RenamePaneModal,
  StartAgentModal,
} from "./modals"
import { formatPaneTitle, formatShortCwd, SpaceLayout } from "./space-layout"
import type { HerdrConsoleSnapshot, HerdrSettingsStoreInstance } from "./store"
import { HerdrXtermView, type XtermConnectionStatus } from "./xterm-view"
import type {
  HerdrAgentStatus,
  HerdrHealthResponse,
  HerdrLayoutNode,
  HerdrPaneInfo,
  HerdrReadMode,
  HerdrSplitDirection,
  HerdrTabInfo,
  HerdrWorkspaceInfo,
} from "./types"

const BRIDGE_START_COMMAND = "node archived/herdr/bridge/herdr-bridge.mjs"

const QUICK_KEY_PRESETS: readonly { readonly label: string; readonly keys: readonly string[] }[] = [
  { label: "Enter", keys: ["Enter"] },
  { label: "y + Enter", keys: ["y", "Enter"] },
  { label: "n + Enter", keys: ["n", "Enter"] },
  { label: "Tab", keys: ["Tab"] },
  { label: "Esc", keys: ["Escape"] },
  { label: "Ctrl+C", keys: ["C-c"] },
  { label: "Ctrl+D", keys: ["C-d"] },
]

const QUICK_SNIPPETS: readonly { readonly label: string; readonly text: string }[] = [
  { label: "git status", text: "git status" },
  { label: "跑测试", text: "请运行项目测试并汇报结果" },
  { label: "总结进度", text: "请简明总结当前进度和下一步计划" },
]

export interface HerdrPageInject {
  readonly hooks: {
    readonly storeHydrated: ObservableSource<boolean>
    readonly console: ObservableSource<HerdrConsoleSnapshot>
    readonly settingsOpen: ObservableSource<boolean>
  }
  readonly setSettingsOpen: (open: boolean) => void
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
}

export type HerdrPageProps = DerivedComponentProps<
  Record<string, never>,
  HerdrDictionary,
  undefined,
  HerdrSettingsStoreInstance,
  HerdrPageInject
>

export interface HerdrHeaderActionsInject {
  readonly hooks: {
    readonly location: ObservableSource<RouteLocation>
    readonly console: ObservableSource<HerdrConsoleSnapshot>
  }
  readonly pluginId: string
  readonly openConsole: () => void
  readonly openSettings: () => void
}

export type HerdrHeaderActionsProps = DerivedComponentProps<
  Record<string, never>,
  HerdrDictionary,
  undefined,
  undefined,
  HerdrHeaderActionsInject
>

function statusDotClass(status?: HerdrAgentStatus | null): string {
  switch (status) {
    case "working":
      return "bg-emerald-500 animate-pulse"
    case "blocked":
      return "bg-amber-500 animate-pulse"
    case "done":
      return "bg-sky-500"
    case "idle":
      return "bg-muted-foreground/50"
    default:
      return "bg-muted-foreground/30"
  }
}

function statusBadgeVariant(
  status: HerdrAgentStatus
): "default" | "secondary" | "destructive" | "outline" {
  switch (status) {
    case "blocked":
      return "destructive"
    case "working":
      return "default"
    default:
      return "secondary"
  }
}

/** Fallback balanced horizontal layout if layout.export hasn't returned yet. */
function buildFallbackLayout(panes: readonly HerdrPaneInfo[]): HerdrLayoutNode | null {
  if (panes.length === 0) return null
  const build = (slice: readonly HerdrPaneInfo[]): HerdrLayoutNode => {
    if (slice.length === 1) {
      return { type: "pane", pane_id: slice[0]?.pane_id }
    }
    const mid = Math.ceil(slice.length / 2)
    return {
      type: "split",
      direction: "right",
      ratio: mid / slice.length,
      first: build(slice.slice(0, mid)),
      second: build(slice.slice(mid)),
    }
  }
  return build(panes)
}

export const HerdrHeaderActions: SlotComponent<HerdrHeaderActionsProps> = ({
  t,
  useLocation,
  useConsole,
  pluginId,
  openConsole,
  openSettings,
}) => {
  const location = useLocation((state) => state)
  const panes = useConsole((state) => state.panes)
  const isHerdrPage = isRouteActive(location, "herdr", pluginId, "index")
  const blockedCount = useMemo(
    () => panes.filter((pane) => pane.agent_status === "blocked").length,
    [panes]
  )

  if (isHerdrPage) {
    return (
      <Button
        variant="ghost"
        size="icon"
        onClick={openSettings}
        aria-label={t("herdr.header.settingsTooltip")}
        title={t("herdr.header.settingsTooltip")}
      >
        <SlidersHorizontal className="h-4 w-4" />
      </Button>
    )
  }

  if (blockedCount > 0) {
    return (
      <Button
        variant="ghost"
        size="sm"
        onClick={openConsole}
        className="h-8 gap-1.5 rounded-full bg-amber-500/15 px-2.5 text-xs font-medium text-amber-700 hover:bg-amber-500/25 dark:text-amber-300"
      >
        <AlertTriangle className="h-3.5 w-3.5" />
        <span>
          {blockedCount} {t("herdr.header.blockedBadge")}
        </span>
      </Button>
    )
  }

  return null
}

export function HerdrPage({
  t,
  useStore,
  actions,
  useStoreHydrated,
  useConsole,
  useSettingsOpen,
  setSettingsOpen,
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
}: HerdrPageProps) {
  const haptics = useHaptics()
  const hydrated = useStoreHydrated((value) => value)
  const consoleState = useConsole((value) => value)
  const settingsOpen = useSettingsOpen((value) => value)

  const savedBridgeUrl = useStore((state) => state.bridgeUrl)
  const savedToken = useStore((state) => state.token)
  const savedReadLines = useStore((state) => state.readLines)
  const fontSize = useStore((state) => state.fontSize)
  const customFontFamily = useStore((state) => state.fontFamily)
  const autoFitText = useStore((state) => state.autoFitText)
  const notifyOnComplete = useStore((state) => state.notifyOnComplete)
  const autoAttachAgents = useStore((state) => state.autoAttachAgents)
  const sidebarCollapsed = useStore((state) => state.sidebarCollapsed)
  const commandHistory = useStore((state) => state.commandHistory)

  const [testing, setTesting] = useState(false)
  const [viewMode, setViewMode] = useState<"xterm" | "preview">("xterm")
  const [ptyStatus, setPtyStatus] = useState<XtermConnectionStatus>("connecting")
  const [ptyDims, setPtyDims] = useState<{ cols: number; rows: number }>({ cols: 0, rows: 0 })
  const [ptyReconnectSeq, setPtyReconnectSeq] = useState(0)
  const [attachedPaneIds, setAttachedPaneIds] = useState<ReadonlySet<string>>(() => new Set())
  const [sidebarSearch, setSidebarSearch] = useState("")
  const [composerCollapsed, setComposerCollapsed] = useState(false)
  const [promptText, setPromptText] = useState("")
  const [historyIndex, setHistoryIndex] = useState(-1)
  const [sending, setSending] = useState(false)
  const [copiedCmd, setCopiedCmd] = useState(false)

  // Modal targets (supports acting on any pane tile in the Space)
  const [renameTargetId, setRenameTargetId] = useState<string | null>(null)
  const [closeTargetId, setCloseTargetId] = useState<string | null>(null)
  const [startAgentTargetId, setStartAgentTargetId] = useState<string | null>(null)
  const [newWorkspaceOpen, setNewWorkspaceOpen] = useState(false)
  const [lockedHeight, setLockedHeight] = useState<number | null>(null)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [fallbackFullscreen, setFallbackFullscreen] = useState(false)
  const [fullscreenPaneId, setFullscreenPaneId] = useState<string | null>(null)

  const rootRef = useRef<HTMLDivElement | null>(null)

  const fullscreenActive = isFullscreen || fallbackFullscreen

  // Use documentElement.requestFullscreen() + fixed overlay so Radix Portals (Modals/Dialogs/Toasts) remain visible above fullscreen!
  useEffect(() => {
    const onFullscreenChange = (): void => {
      const active = document.fullscreenElement === document.documentElement
      setIsFullscreen(active)
      if (!active) {
        setFallbackFullscreen(false)
        setFullscreenPaneId(null)
      }
    }
    document.addEventListener("fullscreenchange", onFullscreenChange)
    return () => document.removeEventListener("fullscreenchange", onFullscreenChange)
  }, [])

  const enterFullscreen = useCallback(async (): Promise<void> => {
    if (document.fullscreenElement === document.documentElement) {
      setIsFullscreen(true)
      return
    }
    if (typeof document.documentElement.requestFullscreen === "function") {
      try {
        await document.documentElement.requestFullscreen()
        return
      } catch {
        // Fall back to viewport-covering fixed overlay if Fullscreen API is blocked.
      }
    }
    setFallbackFullscreen(true)
  }, [])

  const exitFullscreen = useCallback(async (): Promise<void> => {
    setFullscreenPaneId(null)
    setFallbackFullscreen(false)
    if (document.fullscreenElement === document.documentElement) {
      try {
        await document.exitFullscreen()
      } catch {
        // ignore
      }
    }
  }, [])

  const handleToggleFullscreen = useCallback(async (): Promise<void> => {
    if (fullscreenActive) {
      await exitFullscreen()
    } else {
      await enterFullscreen()
    }
  }, [enterFullscreen, exitFullscreen, fullscreenActive])

  const handleToggleFullscreenPane = useCallback(
    async (paneId: string): Promise<void> => {
      if (fullscreenPaneId === paneId && fullscreenActive) {
        await exitFullscreen()
      } else {
        setFullscreenPaneId(paneId)
        void selectPane(paneId)
        await enterFullscreen()
      }
    },
    [enterFullscreen, exitFullscreen, fullscreenActive, fullscreenPaneId, selectPane]
  )

  // Lock root container to exact remaining viewport height so outer shell <main> never scrolls.
  useLayoutEffect(() => {
    if (fullscreenActive) {
      setLockedHeight(null)
      return
    }
    const updateHeight = (): void => {
      const el = rootRef.current
      if (!el) return
      const top = Math.max(0, Math.ceil(el.getBoundingClientRect().top))
      const next = Math.max(320, Math.floor(window.innerHeight - top))
      setLockedHeight((prev) => (prev === next ? prev : next))
    }

    updateHeight()
    window.addEventListener("resize", updateHeight)
    const ro = new ResizeObserver(updateHeight)
    ro.observe(document.documentElement)
    return () => {
      window.removeEventListener("resize", updateHeight)
      ro.disconnect()
    }
  }, [hydrated, fullscreenActive])

  const workspaceMap = useMemo(() => {
    const map = new Map<string, HerdrWorkspaceInfo>()
    for (const ws of consoleState.workspaces) map.set(ws.workspace_id, ws)
    return map
  }, [consoleState.workspaces])

  const tabMap = useMemo(() => {
    const map = new Map<string, HerdrTabInfo>()
    for (const tab of consoleState.tabs) map.set(tab.tab_id, tab)
    return map
  }, [consoleState.tabs])

  const paneMap = useMemo(() => {
    const map = new Map<string, HerdrPaneInfo>()
    for (const pane of consoleState.panes) map.set(pane.pane_id, pane)
    return map
  }, [consoleState.panes])

  const activeTabs = useMemo(
    () => consoleState.tabs.filter((tab) => tab.workspace_id === consoleState.activeWorkspaceId),
    [consoleState.tabs, consoleState.activeWorkspaceId]
  )

  const activeTabPanes = useMemo(
    () => consoleState.panes.filter((pane) => pane.tab_id === consoleState.activeTabId),
    [consoleState.panes, consoleState.activeTabId]
  )

  const agentPanes = useMemo(() => {
    const query = sidebarSearch.trim().toLowerCase()
    return consoleState.panes.filter((pane) => {
      if (!pane.agent) return false
      if (!query) return true
      const wsLabel = workspaceMap.get(pane.workspace_id)?.label ?? pane.workspace_id
      const tabLabel = tabMap.get(pane.tab_id)?.label ?? pane.tab_id
      return [
        formatPaneTitle(pane),
        pane.pane_id,
        pane.agent,
        pane.foreground_cwd ?? pane.cwd ?? "",
        wsLabel,
        tabLabel,
      ]
        .join(" ")
        .toLowerCase()
        .includes(query)
    })
  }, [consoleState.panes, sidebarSearch, workspaceMap, tabMap])

  const filteredWorkspaces = useMemo(() => {
    const query = sidebarSearch.trim().toLowerCase()
    if (!query) return consoleState.workspaces
    return consoleState.workspaces.filter((ws) =>
      `${ws.label ?? ""} ${ws.workspace_id}`.toLowerCase().includes(query)
    )
  }, [consoleState.workspaces, sidebarSearch])

  const selectedPane = useMemo(
    () => (consoleState.selectedPaneId ? paneMap.get(consoleState.selectedPaneId) ?? null : null),
    [consoleState.selectedPaneId, paneMap]
  )

  const renameTargetPane = useMemo(
    () => (renameTargetId ? paneMap.get(renameTargetId) ?? null : null),
    [renameTargetId, paneMap]
  )

  const closeTargetPane = useMemo(
    () => (closeTargetId ? paneMap.get(closeTargetId) ?? null : null),
    [closeTargetId, paneMap]
  )

  const layoutRoot = useMemo(
    () => consoleState.activeLayout?.root ?? buildFallbackLayout(activeTabPanes),
    [consoleState.activeLayout?.root, activeTabPanes]
  )

  const counts = useMemo(() => {
    let working = 0
    let blocked = 0
    for (const pane of consoleState.panes) {
      if (pane.agent_status === "working") working += 1
      if (pane.agent_status === "blocked") blocked += 1
    }
    return { total: consoleState.panes.length, working, blocked }
  }, [consoleState.panes])

  const selectedOutputLineCount = useMemo(() => {
    const text = selectedPane ? consoleState.outputs[selectedPane.pane_id]?.text : null
    if (!text) return 0
    return text.replace(/\r\n/g, "\n").split("\n").length
  }, [selectedPane, consoleState.outputs])

  // Keyboard shortcuts (preview mode only, and never when typing inside an attached xterm pane)
  useEffect(() => {
    if (viewMode === "xterm") return
    const onKeyDown = (event: KeyboardEvent): void => {
      const targetEl = event.target as HTMLElement | null
      if (targetEl?.closest?.(".xterm")) return
      if (event.altKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
        if (activeTabs.length <= 1) return
        event.preventDefault()
        const idx = activeTabs.findIndex((tab) => tab.tab_id === consoleState.activeTabId)
        const delta = event.key === "ArrowRight" ? 1 : -1
        const nextTab = activeTabs[(idx + delta + activeTabs.length) % activeTabs.length]
        if (nextTab) void selectTab(nextTab.tab_id)
        return
      }
      if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
        if (activeTabPanes.length <= 1) return
        event.preventDefault()
        const idx = activeTabPanes.findIndex((p) => p.pane_id === consoleState.selectedPaneId)
        const delta = event.key === "ArrowDown" ? 1 : -1
        const nextPane = activeTabPanes[(idx + delta + activeTabPanes.length) % activeTabPanes.length]
        if (nextPane) void selectPane(nextPane.pane_id)
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [
    viewMode,
    activeTabs,
    activeTabPanes,
    consoleState.activeTabId,
    consoleState.selectedPaneId,
    selectedPane,
    selectTab,
    selectPane,
  ])

  const handleToggleNotifications = useCallback(async (): Promise<void> => {
    const nextEnabled = !notifyOnComplete
    actions.toggleNotifications()
    haptics(nextEnabled ? "toggleOn" : "toggleOff")
    if (!nextEnabled) {
      toast.message(t("herdr.detail.notifyDisabled"))
      return
    }
    if (typeof Notification !== "undefined" && Notification.permission === "default") {
      try {
        const result = await Notification.requestPermission()
        if (result === "denied") {
          toast.message(t("herdr.detail.notifyPermissionDenied"))
          return
        }
      } catch {
        // ignore
      }
    }
    toast.success(t("herdr.detail.notifyEnabled"))
  }, [actions, haptics, notifyOnComplete, t])

  const handleCopyCommand = useCallback(async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(BRIDGE_START_COMMAND)
      setCopiedCmd(true)
      toast.success(t("herdr.empty.commandCopied"))
      setTimeout(() => setCopiedCmd(false), 1800)
    } catch {
      toast.error(BRIDGE_START_COMMAND)
    }
  }, [t])

  const handleCopyOutput = useCallback(async (): Promise<void> => {
    if (!selectedPane) return
    const raw = consoleState.outputs[selectedPane.pane_id]?.text
    if (!raw) return
    try {
      await navigator.clipboard.writeText(stripAnsi(raw))
      toast.success(t("herdr.detail.outputCopied"))
    } catch {
      toast.error(t("herdr.modal.testFailed"))
    }
  }, [consoleState.outputs, selectedPane, t])

  const handleTest = useCallback(
    async (bridgeUrl: string): Promise<void> => {
      setTesting(true)
      try {
        const health = await testConnection(bridgeUrl)
        haptics("confirm")
        toast.success(
          `${t("herdr.modal.testSuccess")}${health.herdrVersion ? ` (herdr ${health.herdrVersion})` : ""}`
        )
      } catch (err) {
        haptics("reject")
        toast.error(err instanceof Error ? err.message : t("herdr.modal.testFailed"))
      } finally {
        setTesting(false)
      }
    },
    [haptics, t, testConnection]
  )

  const handleSaveSettings = useCallback(
    async (next: {
      readonly bridgeUrl: string
      readonly token: string
      readonly readLines: number
      readonly fontFamily: string
    }): Promise<void> => {
      actions.saveConfig(next)
      setSettingsOpen(false)
      haptics("confirm")
      toast.success(t("herdr.modal.saved"))
      await connect()
    },
    [actions, connect, haptics, setSettingsOpen, t]
  )

  const handleSendInput = useCallback(async (): Promise<void> => {
    if (!selectedPane || !promptText.trim() || sending) return
    setSending(true)
    try {
      await sendInput(selectedPane.pane_id, promptText)
      setPromptText("")
      setHistoryIndex(-1)
      haptics("confirm")
      toast.success(t("herdr.detail.promptSent"))
    } catch (err) {
      haptics("reject")
      toast.error(err instanceof Error ? err.message : t("herdr.modal.testFailed"))
    } finally {
      setSending(false)
    }
  }, [haptics, promptText, selectedPane, sendInput, sending, t])

  const handleSendKeys = useCallback(
    async (keys: readonly string[]): Promise<void> => {
      if (!selectedPane || sending) return
      setSending(true)
      try {
        await sendKeys(selectedPane.pane_id, keys)
        haptics("confirm")
        toast.success(t("herdr.detail.keysSent"))
      } catch (err) {
        haptics("reject")
        toast.error(err instanceof Error ? err.message : t("herdr.modal.testFailed"))
      } finally {
        setSending(false)
      }
    },
    [haptics, selectedPane, sendKeys, sending, t]
  )

  const handleQuickApproveKeys = useCallback(
    async (paneId: string, keys: readonly string[]): Promise<void> => {
      try {
        await sendKeys(paneId, keys)
        haptics("confirm")
        toast.success(t("herdr.detail.keysSent"))
      } catch (err) {
        haptics("reject")
        toast.error(err instanceof Error ? err.message : t("herdr.modal.testFailed"))
      }
    },
    [haptics, sendKeys, t]
  )

  const handleToggleAttachPane = useCallback((paneId: string): void => {
    setAttachedPaneIds((prev) => {
      const next = new Set(prev)
      if (next.has(paneId)) next.delete(paneId)
      else next.add(paneId)
      return next
    })
  }, [])

  const handleStartAgent = useCallback(
    async (kind: string, name: string): Promise<void> => {
      if (!startAgentTargetId) return
      try {
        await startAgent(startAgentTargetId, kind, name)
        haptics("confirm")
        toast.success(t("herdr.detail.startAgentStarted"))
      } catch (err) {
        haptics("reject")
        toast.error(err instanceof Error ? err.message : t("herdr.modal.testFailed"))
      }
    },
    [haptics, startAgent, startAgentTargetId, t]
  )

  const handleSendSnippet = useCallback(
    async (text: string): Promise<void> => {
      if (!selectedPane || sending) return
      setSending(true)
      try {
        await sendInput(selectedPane.pane_id, text)
        haptics("confirm")
        toast.success(t("herdr.detail.promptSent"))
      } catch (err) {
        haptics("reject")
        toast.error(err instanceof Error ? err.message : t("herdr.modal.testFailed"))
      } finally {
        setSending(false)
      }
    },
    [haptics, selectedPane, sendInput, sending, t]
  )

  const handleFocus = useCallback(
    async (paneId: string): Promise<void> => {
      try {
        await focusPane(paneId)
        toast.success(t("herdr.detail.focused"))
      } catch (err) {
        toast.error(err instanceof Error ? err.message : t("herdr.modal.testFailed"))
      }
    },
    [focusPane, t]
  )

  const handleSplit = useCallback(
    async (paneId: string, direction: HerdrSplitDirection): Promise<void> => {
      try {
        await splitPane(paneId, direction)
        haptics("confirm")
        toast.success(t("herdr.modal.paneSplit"))
      } catch (err) {
        haptics("reject")
        toast.error(err instanceof Error ? err.message : t("herdr.modal.testFailed"))
      }
    },
    [haptics, splitPane, t]
  )

  const handleRename = useCallback(
    async (label: string): Promise<void> => {
      if (!renameTargetId) return
      try {
        await renamePane(renameTargetId, label)
        haptics("confirm")
        toast.success(t("herdr.modal.renameSaved"))
      } catch (err) {
        haptics("reject")
        toast.error(err instanceof Error ? err.message : t("herdr.modal.testFailed"))
      }
    },
    [haptics, renamePane, renameTargetId, t]
  )

  const handleClosePane = useCallback(async (): Promise<void> => {
    if (!closeTargetId) return
    try {
      await closePane(closeTargetId)
      haptics("confirm")
      toast.success(t("herdr.modal.paneClosed"))
    } catch (err) {
      haptics("reject")
      toast.error(err instanceof Error ? err.message : t("herdr.modal.testFailed"))
    }
  }, [closePane, closeTargetId, haptics, t])

  const handleCreateWorkspace = useCallback(
    async (label: string, cwd: string): Promise<void> => {
      try {
        await createWorkspace(label, cwd)
        haptics("confirm")
        toast.success(t("herdr.modal.workspaceCreated"))
      } catch (err) {
        haptics("reject")
        toast.error(err instanceof Error ? err.message : t("herdr.modal.testFailed"))
      }
    },
    [createWorkspace, haptics, t]
  )

  const handleCreateTab = useCallback(async (): Promise<void> => {
    if (!consoleState.activeWorkspaceId) return
    try {
      await createTab(consoleState.activeWorkspaceId)
      haptics("confirm")
      toast.success(t("herdr.detail.tabCreated"))
    } catch (err) {
      haptics("reject")
      toast.error(err instanceof Error ? err.message : t("herdr.modal.testFailed"))
    }
  }, [consoleState.activeWorkspaceId, createTab, haptics, t])

  const handleCommitSplitRatio = useCallback(
    (path: readonly boolean[], ratio: number): void => {
      void setSplitRatio(path, ratio).catch((err) => {
        toast.error(err instanceof Error ? err.message : t("herdr.modal.testFailed"))
      })
    },
    [setSplitRatio, t]
  )

  if (!hydrated) {
    return (
      <div className="flex h-full min-h-0 w-full flex-1 gap-4 p-4">
        <Skeleton className="h-full w-64 shrink-0 rounded-xl" />
        <Skeleton className="h-full flex-1 rounded-xl" />
      </div>
    )
  }

  return (
    <div
      ref={rootRef}
      style={
        !fullscreenActive && lockedHeight != null
          ? { height: `${lockedHeight}px`, maxHeight: `${lockedHeight}px` }
          : undefined
      }
      className={cn(
        "bg-background flex min-h-0 w-full flex-1 flex-col overflow-hidden",
        fullscreenActive && "fixed inset-0 z-40 h-dvh w-screen"
      )}
    >
      {/* Error banner */}
      {consoleState.connection === "error" && consoleState.errorMessage ? (
        <div className="border-b border-destructive/20 flex shrink-0 items-center justify-between gap-3 bg-destructive/10 px-5 py-2 text-sm text-destructive">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span className="break-all">{consoleState.errorMessage}</span>
          </div>
          <Button variant="outline" size="sm" onClick={() => void connect()}>
            {t("herdr.detail.refreshOutput")}
          </Button>
        </div>
      ) : null}

      {consoleState.connection === "unconfigured" ? (
        <div className="flex flex-1 items-center justify-center p-8">
          <Empty className="max-w-lg">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Terminal className="h-5 w-5" />
              </EmptyMedia>
              <EmptyTitle>{t("herdr.empty.unconfiguredTitle")}</EmptyTitle>
              <EmptyDescription>{t("herdr.empty.unconfiguredDesc")}</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <div className="bg-muted/60 text-foreground flex w-full max-w-md items-center justify-between gap-2 rounded-xl px-3 py-2 font-mono text-xs">
                <span className="truncate">{BRIDGE_START_COMMAND}</span>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 shrink-0"
                  onClick={() => void handleCopyCommand()}
                  aria-label={t("herdr.empty.copyCommand")}
                >
                  {copiedCmd ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                </Button>
              </div>
              <Button onClick={() => setSettingsOpen(true)}>
                <Plug className="mr-1.5 h-4 w-4" />
                {t("herdr.empty.configureButton")}
              </Button>
            </EmptyContent>
          </Empty>
        </div>
      ) : viewMode === "xterm" ? (
        <div className="flex min-h-0 w-full flex-1 flex-col overflow-hidden">
          {/* Ultra-compact top bar for 100% full-bleed xterm.js */}
          <div className="border-border bg-card/40 flex h-9 shrink-0 items-center justify-between gap-2 border-b px-3">
            <div className="flex items-center gap-2.5">
              <div className="bg-muted/70 inline-flex items-center rounded-md p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setViewMode("xterm")}
                  className="bg-primary text-primary-foreground rounded px-2.5 py-0.5 font-medium shadow-2xs"
                >
                  {t("herdr.detail.viewXterm")}
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode("preview")}
                  className="text-muted-foreground hover:text-foreground rounded px-2.5 py-0.5 font-medium transition-colors"
                >
                  {t("herdr.detail.viewPreview")}
                </button>
              </div>

              <span
                className={cn(
                  "h-2 w-2 rounded-full",
                  ptyStatus === "connected"
                    ? "bg-emerald-500"
                    : ptyStatus === "connecting"
                      ? "bg-amber-500 animate-pulse"
                      : "bg-destructive"
                )}
                title={
                  ptyStatus === "connected"
                    ? t("herdr.detail.ptyConnected")
                    : ptyStatus === "connecting"
                      ? t("herdr.detail.ptyConnecting")
                      : t("herdr.detail.ptyDisconnected")
                }
              />

              {ptyDims.cols > 0 && ptyDims.rows > 0 ? (
                <span className="text-muted-foreground font-mono text-[11px]">
                  {ptyDims.cols}×{ptyDims.rows}
                </span>
              ) : null}

              {counts.blocked > 0 ? (
                <Badge variant="destructive" className="h-5 px-1.5 text-[10px]">
                  {counts.blocked} {t("herdr.summary.blocked")}
                </Badge>
              ) : null}
            </div>

            <div className="flex items-center gap-1.5">
              <div className="border-border inline-flex items-center rounded-md border">
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-6.5 w-6.5 rounded-none"
                  onClick={() => actions.setFontSize(fontSize - 1)}
                  aria-label={t("herdr.detail.fontSmaller")}
                  title={t("herdr.detail.fontSmaller")}
                >
                  <Minus className="h-3 w-3" />
                </Button>
                <span className="text-muted-foreground px-1 font-mono text-[11px]">
                  {fontSize}
                </span>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-6.5 w-6.5 rounded-none"
                  onClick={() => actions.setFontSize(fontSize + 1)}
                  aria-label={t("herdr.detail.fontLarger")}
                  title={t("herdr.detail.fontLarger")}
                >
                  <Plus className="h-3 w-3" />
                </Button>
              </div>

              <Button
                variant={notifyOnComplete ? "secondary" : "outline"}
                size="icon"
                className="h-7 w-7"
                onClick={() => void handleToggleNotifications()}
                aria-label={
                  notifyOnComplete
                    ? t("herdr.detail.notifyDisableTooltip")
                    : t("herdr.detail.notifyEnableTooltip")
                }
                title={
                  notifyOnComplete
                    ? t("herdr.detail.notifyDisableTooltip")
                    : t("herdr.detail.notifyEnableTooltip")
                }
              >
                {notifyOnComplete ? (
                  <Bell className="h-3.5 w-3.5" />
                ) : (
                  <BellOff className="text-muted-foreground h-3.5 w-3.5" />
                )}
              </Button>

              <Button
                variant="outline"
                size="icon"
                className="h-7 w-7"
                onClick={() => setPtyReconnectSeq((n) => n + 1)}
                aria-label={t("herdr.detail.ptyReconnect")}
                title={t("herdr.detail.ptyReconnect")}
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </Button>

              <Button
                variant={fullscreenActive ? "secondary" : "outline"}
                size="icon"
                className="h-7 w-7"
                onClick={() => void handleToggleFullscreen()}
                aria-label={
                  fullscreenActive
                    ? t("herdr.detail.exitFullscreen")
                    : t("herdr.detail.enterFullscreen")
                }
                title={
                  fullscreenActive
                    ? t("herdr.detail.exitFullscreen")
                    : t("herdr.detail.enterFullscreen")
                }
              >
                {fullscreenActive ? (
                  <Minimize className="h-3.5 w-3.5" />
                ) : (
                  <Maximize className="h-3.5 w-3.5" />
                )}
              </Button>

              <Button
                variant="outline"
                size="icon"
                className="h-7 w-7"
                onClick={() => setSettingsOpen(true)}
                aria-label={t("herdr.settings")}
                title={t("herdr.settings")}
              >
                <Plug className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>

          <HerdrXtermView
            bridgeUrl={savedBridgeUrl}
            token={savedToken}
            fontSize={fontSize}
            customFontFamily={customFontFamily}
            reconnectSignal={ptyReconnectSeq}
            onStatusChange={(nextStatus, dims) => {
              setPtyStatus(nextStatus)
              setPtyDims(dims)
            }}
            reconnectLabel={t("herdr.detail.ptyReconnect")}
            connectingLabel={t("herdr.detail.ptyConnecting")}
            disconnectedLabel={t("herdr.detail.ptyDisconnected")}
          />
        </div>
      ) : (
        <div className="flex min-h-0 w-full flex-1 overflow-hidden">
          {/* Collapsible Herdr-style sidebar: AGENTS + SPACES (hidden in single-pane fullscreen) */}
          {!sidebarCollapsed && !fullscreenPaneId ? (
            <aside className="border-border bg-card/40 flex w-60 shrink-0 flex-col border-r xl:w-68">
              {/* Sidebar search */}
              <div className="border-border shrink-0 border-b px-2.5 py-2">
                <div className="relative">
                  <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2" />
                  <Input
                    value={sidebarSearch}
                    onChange={(event) => setSidebarSearch(event.target.value)}
                    placeholder={t("herdr.filter.searchPlaceholder")}
                    className="h-7 pr-7 pl-8 text-xs"
                  />
                  {sidebarSearch ? (
                    <button
                      type="button"
                      onClick={() => setSidebarSearch("")}
                      className="text-muted-foreground hover:text-foreground absolute top-1/2 right-2 -translate-y-1/2"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  ) : null}
                </div>
              </div>

              {/* Scrollable AGENTS + SPACES sections */}
              <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {/* AGENTS section */}
                <div className="mb-4">
                  <div className="text-muted-foreground mb-1.5 flex items-center justify-between px-2 text-[11px] font-semibold tracking-wider">
                    <span>{t("herdr.detail.agentsSection")}</span>
                    <span>{agentPanes.length}</span>
                  </div>

                  {agentPanes.length === 0 ? (
                    <p className="text-muted-foreground px-2 py-1.5 text-xs">
                      {t("herdr.detail.noAgentsInSidebar")}
                    </p>
                  ) : (
                    <div className="flex flex-col gap-0.5">
                      {agentPanes.map((agent) => {
                        const selected = agent.pane_id === consoleState.selectedPaneId
                        const wsLabel =
                          workspaceMap.get(agent.workspace_id)?.label?.trim() || agent.workspace_id
                        const tabLabel = tabMap.get(agent.tab_id)?.label?.trim()
                        return (
                          <button
                            key={agent.pane_id}
                            type="button"
                            onClick={() => void selectPane(agent.pane_id)}
                            className={cn(
                              "flex w-full items-start justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition-colors",
                              selected
                                ? "bg-primary/12 text-foreground dark:bg-primary/18"
                                : "hover:bg-muted/60"
                            )}
                          >
                            <div className="flex min-w-0 items-start gap-2">
                              <span
                                className={cn(
                                  "mt-1.5 h-2 w-2 shrink-0 rounded-full",
                                  statusDotClass(agent.agent_status)
                                )}
                              />
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <Bot className="text-primary/80 h-3.5 w-3.5 shrink-0" />
                                  <span className="truncate text-xs font-medium">
                                    {formatPaneTitle(agent)}
                                  </span>
                                </div>
                                <div className="text-muted-foreground mt-0.5 truncate text-[11px]">
                                  {wsLabel}
                                  {tabLabel ? ` / ${tabLabel}` : ""}
                                </div>
                                {agent.foreground_cwd || agent.cwd ? (
                                  <div className="text-muted-foreground/80 truncate font-mono text-[10px]">
                                    {formatShortCwd(agent.foreground_cwd ?? agent.cwd)}
                                  </div>
                                ) : null}
                              </div>
                            </div>
                            <Badge
                              variant={statusBadgeVariant(agent.agent_status)}
                              className="h-4.5 shrink-0 px-1.5 text-[10px]"
                            >
                              {t(`herdr.agentStatus.${agent.agent_status}`)}
                            </Badge>
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>

                {/* SPACES section */}
                <div>
                  <div className="text-muted-foreground mb-1.5 flex items-center justify-between px-2 text-[11px] font-semibold tracking-wider">
                    <span>{t("herdr.detail.spacesSection")}</span>
                    <button
                      type="button"
                      onClick={() => setNewWorkspaceOpen(true)}
                      className="hover:text-foreground rounded p-0.5 transition-colors"
                      title={t("herdr.detail.newWorkspace")}
                      aria-label={t("herdr.detail.newWorkspace")}
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <div className="flex flex-col gap-0.5">
                    {filteredWorkspaces.map((ws) => {
                      const active = ws.workspace_id === consoleState.activeWorkspaceId
                      const label = ws.label?.trim() || ws.workspace_id
                      return (
                        <button
                          key={ws.workspace_id}
                          type="button"
                          onClick={() => void selectWorkspace(ws.workspace_id)}
                          className={cn(
                            "flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition-colors",
                            active
                              ? "bg-primary text-primary-foreground"
                              : "hover:bg-muted/60 text-foreground"
                          )}
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <span
                              className={cn(
                                "h-2 w-2 shrink-0 rounded-full",
                                active
                                  ? "bg-primary-foreground/90"
                                  : statusDotClass(ws.agent_status)
                              )}
                            />
                            <FolderKanban className="h-3.5 w-3.5 shrink-0 opacity-80" />
                            <span className="truncate text-xs font-medium">
                              {ws.number != null ? `${ws.number} ` : ""}
                              {label}
                            </span>
                          </div>
                          {ws.pane_count != null ? (
                            <span
                              className={cn(
                                "shrink-0 font-mono text-[10px]",
                                active ? "opacity-85" : "text-muted-foreground"
                              )}
                            >
                              {ws.pane_count}p
                            </span>
                          ) : null}
                        </button>
                      )
                    })}
                  </div>
                </div>
              </div>
            </aside>
          ) : null}

          {/* Right main Space screen */}
          <section className="flex min-h-0 min-w-0 flex-1 flex-col">
            {/* Compact Space Tab bar + essential global controls (hidden in single-pane fullscreen) */}
            {!fullscreenPaneId ? (
            <div className="border-border bg-card/30 flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-2.5 py-1.5">
              {/* Left: Sidebar toggle + Tabs strip */}
              <div className="flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 shrink-0"
                  onClick={() => actions.toggleSidebar()}
                  aria-label={
                    sidebarCollapsed
                      ? t("herdr.detail.expandSidebar")
                      : t("herdr.detail.collapseSidebar")
                  }
                  title={
                    sidebarCollapsed
                      ? t("herdr.detail.expandSidebar")
                      : t("herdr.detail.collapseSidebar")
                  }
                >
                  {sidebarCollapsed ? (
                    <PanelLeftOpen className="h-3.5 w-3.5" />
                  ) : (
                    <PanelLeftClose className="h-3.5 w-3.5" />
                  )}
                </Button>

                {activeTabs.map((tab) => {
                  const active = tab.tab_id === consoleState.activeTabId
                  const label = tab.label?.trim() || tab.tab_id
                  return (
                    <button
                      key={tab.tab_id}
                      type="button"
                      onClick={() => void selectTab(tab.tab_id)}
                      className={cn(
                        "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors",
                        active
                          ? "bg-primary/14 text-primary dark:bg-primary/20"
                          : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                      )}
                    >
                      <span
                        className={cn(
                          "h-1.5 w-1.5 shrink-0 rounded-full",
                          statusDotClass(tab.agent_status)
                        )}
                      />
                      <span>
                        {tab.number != null ? `${tab.number} ` : ""}
                        {label}
                      </span>
                      {tab.pane_count != null && tab.pane_count > 1 ? (
                        <span className="font-mono text-[10px] opacity-65">
                          ({tab.pane_count})
                        </span>
                      ) : null}
                    </button>
                  )
                })}
                {consoleState.activeWorkspaceId ? (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7 shrink-0"
                    onClick={() => void handleCreateTab()}
                    aria-label={t("herdr.detail.newTab")}
                    title={t("herdr.detail.newTab")}
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </Button>
                ) : null}
              </div>

              {/* Right: Streamlined controls (no duplicates with pane headers or shell header) */}
              <div className="flex flex-wrap items-center gap-1.5">
                <div className="bg-muted/70 inline-flex items-center rounded-md p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setViewMode("xterm")}
                    className="text-muted-foreground hover:text-foreground rounded px-2 py-0.5 font-medium transition-colors"
                  >
                    {t("herdr.detail.viewXterm")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode("preview")}
                    className="bg-primary text-primary-foreground rounded px-2 py-0.5 font-medium shadow-2xs"
                  >
                    {t("herdr.detail.viewPreview")}
                  </button>
                </div>

                <Button
                  variant={autoAttachAgents ? "secondary" : "outline"}
                  size="sm"
                  className={cn(
                    "h-7 gap-1 px-2 text-[11px]",
                    autoAttachAgents && "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                  )}
                  onClick={() => {
                    actions.toggleAutoAttachAgents()
                    haptics(autoAttachAgents ? "toggleOff" : "toggleOn")
                  }}
                >
                  <TerminalSquare className="h-3.5 w-3.5" />
                  {autoAttachAgents
                    ? t("herdr.detail.autoAttachOn")
                    : t("herdr.detail.autoAttachOff")}
                </Button>

                <Button
                  variant={autoFitText ? "secondary" : "outline"}
                  size="icon"
                  className="h-7 w-7"
                  onClick={() => actions.toggleAutoFitText()}
                  aria-label={
                    autoFitText ? t("herdr.detail.autoFitOn") : t("herdr.detail.autoFitOff")
                  }
                  title={
                    autoFitText ? t("herdr.detail.autoFitOn") : t("herdr.detail.autoFitOff")
                  }
                >
                  <Scaling className="h-3.5 w-3.5" />
                </Button>

                <div className="border-border inline-flex items-center rounded-md border">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-6.5 w-6.5 rounded-none"
                    onClick={() => actions.setFontSize(fontSize - 1)}
                    aria-label={t("herdr.detail.fontSmaller")}
                    title={t("herdr.detail.fontSmaller")}
                  >
                    <Minus className="h-3 w-3" />
                  </Button>
                  <span className="text-muted-foreground px-1 font-mono text-[11px]">
                    {fontSize}
                  </span>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-6.5 w-6.5 rounded-none"
                    onClick={() => actions.setFontSize(fontSize + 1)}
                    aria-label={t("herdr.detail.fontLarger")}
                    title={t("herdr.detail.fontLarger")}
                  >
                    <Plus className="h-3 w-3" />
                  </Button>
                </div>

                <Button
                  variant={notifyOnComplete ? "secondary" : "outline"}
                  size="icon"
                  className="h-7 w-7"
                  onClick={() => void handleToggleNotifications()}
                  aria-label={
                    notifyOnComplete
                      ? t("herdr.detail.notifyDisableTooltip")
                      : t("herdr.detail.notifyEnableTooltip")
                  }
                  title={
                    notifyOnComplete
                      ? t("herdr.detail.notifyDisableTooltip")
                      : t("herdr.detail.notifyEnableTooltip")
                  }
                >
                  {notifyOnComplete ? (
                    <Bell className="h-3.5 w-3.5" />
                  ) : (
                    <BellOff className="text-muted-foreground h-3.5 w-3.5" />
                  )}
                </Button>

                <Button
                  variant="outline"
                  size="icon"
                  className="h-7 w-7"
                  onClick={() => void handleCopyOutput()}
                  disabled={!selectedPane}
                  aria-label={t("herdr.detail.copyOutput")}
                  title={t("herdr.detail.copyOutput")}
                >
                  <Copy className="h-3.5 w-3.5" />
                </Button>

                <Button
                  variant={fullscreenActive ? "secondary" : "outline"}
                  size="icon"
                  className="h-7 w-7"
                  onClick={() => void handleToggleFullscreen()}
                  aria-label={
                    fullscreenActive
                      ? t("herdr.detail.exitFullscreen")
                      : t("herdr.detail.enterFullscreen")
                  }
                  title={
                    fullscreenActive
                      ? t("herdr.detail.exitFullscreen")
                      : t("herdr.detail.enterFullscreen")
                  }
                >
                  {fullscreenActive ? (
                    <Minimize className="h-3.5 w-3.5" />
                  ) : (
                    <Maximize className="h-3.5 w-3.5" />
                  )}
                </Button>
              </div>
            </div>
            ) : null}

            {/* Real Herdr Space split layout canvas */}
            <div className="flex min-h-0 flex-1 overflow-hidden bg-[#0d1117]">
              {layoutRoot ? (
                <SpaceLayout
                  root={layoutRoot}
                  paneMap={paneMap}
                  outputs={consoleState.outputs}
                  paneCols={consoleState.paneCols}
                  selectedPaneId={consoleState.selectedPaneId}
                  zoomedPaneId={consoleState.zoomedPaneId}
                  fullscreenPaneId={fullscreenPaneId}
                  readMode={consoleState.readMode}
                  fontSize={fontSize}
                  customFontFamily={customFontFamily}
                  autoFitText={autoFitText}
                  bridgeUrl={savedBridgeUrl}
                  token={savedToken}
                  autoAttachAgents={autoAttachAgents}
                  attachedPaneIds={attachedPaneIds}
                  ptyReconnectSignal={ptyReconnectSeq}
                  t={t}
                  onSelectPane={(paneId) => void selectPane(paneId)}
                  onToggleZoom={(paneId) => toggleZoom(paneId)}
                  onToggleFullscreenPane={(paneId) => void handleToggleFullscreenPane(paneId)}
                  onToggleAttachPane={handleToggleAttachPane}
                  onQuickApproveKeys={(paneId, keys) => void handleQuickApproveKeys(paneId, keys)}
                  onStartAgentInPane={(paneId) => setStartAgentTargetId(paneId)}
                  onSplitPane={(paneId, dir) => void handleSplit(paneId, dir)}
                  onRenamePane={(paneId) => setRenameTargetId(paneId)}
                  onFocusPane={(paneId) => void handleFocus(paneId)}
                  onClosePane={(paneId) => setCloseTargetId(paneId)}
                  onCommitSplitRatio={handleCommitSplitRatio}
                />
              ) : (
                <div className="text-muted-foreground flex flex-1 items-center justify-center text-sm">
                  {t("herdr.empty.noAgentsTitle")}
                </div>
              )}
            </div>

            {/* Bottom composer dock targeting the selected pane */}
            {selectedPane ? (
              <div className="border-border bg-card/40 flex shrink-0 flex-col border-t px-4 py-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="bg-primary/12 text-primary inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-mono text-[11px] font-medium">
                      {selectedPane.agent ? (
                        <Bot className="h-3 w-3" />
                      ) : (
                        <Terminal className="h-3 w-3" />
                      )}
                      {formatPaneTitle(selectedPane)} · {selectedPane.pane_id}
                    </span>
                    {QUICK_KEY_PRESETS.map((preset) => (
                      <Button
                        key={preset.label}
                        variant="secondary"
                        size="sm"
                        className="h-6.5 px-2 font-mono text-[11px]"
                        disabled={sending}
                        onClick={() => void handleSendKeys(preset.keys)}
                      >
                        <CornerDownLeft className="mr-1 h-2.5 w-2.5" />
                        {preset.label}
                      </Button>
                    ))}
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-muted-foreground font-mono text-[11px]">
                      {t("herdr.detail.linesCount", { count: selectedOutputLineCount })}
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-6.5 gap-1 px-2 text-xs"
                      onClick={() => setComposerCollapsed((prev) => !prev)}
                    >
                      {composerCollapsed ? (
                        <>
                          <ChevronUp className="h-3.5 w-3.5" />
                          {t("herdr.detail.showComposer")}
                        </>
                      ) : (
                        <>
                          <ChevronDown className="h-3.5 w-3.5" />
                          {t("herdr.detail.hideComposer")}
                        </>
                      )}
                    </Button>
                  </div>
                </div>

                {!composerCollapsed ? (
                  <div className="mt-2 flex flex-col gap-1.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-muted-foreground text-[11px]">
                        {t("herdr.detail.snippetsLabel")}
                      </span>
                      {QUICK_SNIPPETS.map((snippet) => (
                        <button
                          key={snippet.label}
                          type="button"
                          disabled={sending}
                          onClick={() => void handleSendSnippet(snippet.text)}
                          className="bg-muted/70 text-muted-foreground hover:bg-muted hover:text-foreground rounded-full px-2.5 py-0.5 text-[11px] transition-colors disabled:opacity-50"
                        >
                          {snippet.label}
                        </button>
                      ))}
                    </div>
                    <div className="flex items-end gap-2">
                      <Textarea
                      value={promptText}
                      onChange={(event) => {
                        setPromptText(event.target.value)
                        setHistoryIndex(-1)
                      }}
                      onKeyDown={(event) => {
                        if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                          event.preventDefault()
                          void handleSendInput()
                          return
                        }
                        if (
                          event.key === "ArrowUp" &&
                          !event.shiftKey &&
                          commandHistory.length > 0 &&
                          (promptText === "" || event.currentTarget.selectionStart === 0)
                        ) {
                          event.preventDefault()
                          const nextIdx = Math.min(historyIndex + 1, commandHistory.length - 1)
                          setHistoryIndex(nextIdx)
                          setPromptText(commandHistory[nextIdx] ?? "")
                          return
                        }
                        if (
                          event.key === "ArrowDown" &&
                          !event.shiftKey &&
                          historyIndex >= 0
                        ) {
                          event.preventDefault()
                          const nextIdx = historyIndex - 1
                          setHistoryIndex(nextIdx)
                          setPromptText(nextIdx >= 0 ? (commandHistory[nextIdx] ?? "") : "")
                        }
                      }}
                      placeholder={
                        selectedPane.agent
                          ? t("herdr.detail.promptPlaceholderAgent")
                          : t("herdr.detail.promptPlaceholderShell")
                      }
                      rows={2}
                      className="min-h-[54px] flex-1 resize-none text-sm"
                    />
                    <Button
                      className="h-10 shrink-0 px-4"
                      onClick={() => void handleSendInput()}
                      disabled={sending || !promptText.trim()}
                    >
                      <Send className="mr-1.5 h-3.5 w-3.5" />
                      {sending ? t("herdr.detail.sending") : t("herdr.detail.sendPrompt")}
                    </Button>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
          </section>
        </div>
      )}

      {/* Modals & Dialogs */}
      <ConnectionModal
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        t={t}
        savedBridgeUrl={savedBridgeUrl}
        savedToken={savedToken}
        savedReadLines={savedReadLines}
        savedFontFamily={customFontFamily}
        testing={testing}
        onTest={handleTest}
        onSave={handleSaveSettings}
        onDisconnect={disconnect}
      />

      <RenamePaneModal
        open={renameTargetId !== null}
        onOpenChange={(open) => {
          if (!open) setRenameTargetId(null)
        }}
        t={t}
        initialLabel={renameTargetPane?.label ?? renameTargetPane?.name ?? ""}
        onConfirm={handleRename}
      />

      <NewWorkspaceModal
        open={newWorkspaceOpen}
        onOpenChange={setNewWorkspaceOpen}
        t={t}
        onConfirm={handleCreateWorkspace}
      />

      <ClosePaneDialog
        open={closeTargetId !== null}
        onOpenChange={(open) => {
          if (!open) setCloseTargetId(null)
        }}
        t={t}
        paneLabel={
          closeTargetPane ? `${formatPaneTitle(closeTargetPane)} (${closeTargetPane.pane_id})` : ""
        }
        onConfirm={handleClosePane}
      />

      <StartAgentModal
        open={startAgentTargetId !== null}
        onOpenChange={(open) => {
          if (!open) setStartAgentTargetId(null)
        }}
        t={t}
        availableAgents={consoleState.availableAgents}
        onConfirm={handleStartAgent}
      />
    </div>
  )
}
