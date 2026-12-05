import { useRef, useState } from "react"
import {
  AlertTriangle,
  Bot,
  Columns2,
  Eye,
  Maximize,
  Maximize2,
  Minimize,
  Minimize2,
  Pencil,
  Play,
  Rows2,
  Terminal,
  TerminalSquare,
  Trash2,
} from "lucide-react"
import type { Translator } from "@orahako/sdk"
import { Button, cn } from "@orahako/ui-primitives"
import type { HerdrDictionary } from "./dictionary"
import { TerminalViewport } from "./terminal-viewport"
import type {
  HerdrAgentStatus,
  HerdrLayoutNode,
  HerdrPaneInfo,
  HerdrPaneReadResult,
  HerdrReadMode,
  HerdrSplitDirection,
} from "./types"
import { HerdrXtermView } from "./xterm-view"

type HerdrT = Translator<HerdrDictionary>

export interface SpaceLayoutProps {
  readonly root: HerdrLayoutNode
  readonly paneMap: ReadonlyMap<string, HerdrPaneInfo>
  readonly outputs: Readonly<Record<string, HerdrPaneReadResult>>
  readonly paneCols: Readonly<Record<string, number>>
  readonly selectedPaneId: string | null
  readonly zoomedPaneId: string | null
  readonly fullscreenPaneId: string | null
  readonly readMode: HerdrReadMode
  readonly fontSize: number
  readonly customFontFamily?: string
  readonly autoFitText: boolean
  readonly bridgeUrl: string
  readonly token: string
  readonly autoAttachAgents: boolean
  readonly attachedPaneIds: ReadonlySet<string>
  readonly ptyReconnectSignal: number
  readonly t: HerdrT
  readonly onSelectPane: (paneId: string) => void
  readonly onToggleZoom: (paneId: string) => void
  readonly onToggleFullscreenPane: (paneId: string) => void
  readonly onToggleAttachPane: (paneId: string) => void
  readonly onQuickApproveKeys: (paneId: string, keys: readonly string[]) => void
  readonly onStartAgentInPane: (paneId: string) => void
  readonly onSplitPane: (paneId: string, direction: HerdrSplitDirection) => void
  readonly onRenamePane: (paneId: string) => void
  readonly onFocusPane: (paneId: string) => void
  readonly onClosePane: (paneId: string) => void
  readonly onCommitSplitRatio: (path: readonly boolean[], ratio: number) => void
}

function statusDotClass(status: HerdrAgentStatus): string {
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

export function formatPaneTitle(pane: HerdrPaneInfo): string {
  return (
    pane.label?.trim() ||
    pane.name?.trim() ||
    pane.display_agent?.trim() ||
    pane.agent?.trim() ||
    pane.terminal_title_stripped?.trim() ||
    pane.pane_id
  )
}

export function formatShortCwd(cwd?: string | null): string {
  if (!cwd) return ""
  const parts = cwd.split("/").filter(Boolean)
  if (parts.length <= 2) return cwd
  return `…/${parts.slice(-2).join("/")}`
}

interface PaneTileProps {
  readonly paneId: string
  readonly pane: HerdrPaneInfo | undefined
  readonly output: HerdrPaneReadResult | null
  readonly selected: boolean
  readonly zoomed: boolean
  readonly isPaneFullscreen: boolean
  readonly isAttachedPty: boolean
  readonly bridgeUrl: string
  readonly token: string
  readonly ptyReconnectSignal: number
  readonly readMode: HerdrReadMode
  readonly fontSize: number
  readonly customFontFamily?: string
  readonly autoFitText: boolean
  readonly paneCols?: number
  readonly t: HerdrT
  readonly onSelect: () => void
  readonly onToggleZoom: () => void
  readonly onToggleFullscreen: () => void
  readonly onToggleAttach: () => void
  readonly onQuickKeys: (keys: readonly string[]) => void
  readonly onStartAgent: () => void
  readonly onSplit: (direction: HerdrSplitDirection) => void
  readonly onRename: () => void
  readonly onFocus: () => void
  readonly onClose: () => void
}

function PaneTile({
  paneId,
  pane,
  output,
  selected,
  zoomed,
  isPaneFullscreen,
  isAttachedPty,
  bridgeUrl,
  token,
  ptyReconnectSignal,
  readMode,
  fontSize,
  customFontFamily,
  autoFitText,
  paneCols,
  t,
  onSelect,
  onToggleZoom,
  onToggleFullscreen,
  onToggleAttach,
  onQuickKeys,
  onStartAgent,
  onSplit,
  onRename,
  onFocus,
  onClose,
}: PaneTileProps) {
  const isAgent = Boolean(pane?.agent)
  const isBlocked = pane?.agent_status === "blocked"
  const title = pane ? formatPaneTitle(pane) : paneId
  const cwd = formatShortCwd(pane?.foreground_cwd ?? pane?.cwd)

  return (
    <div
      onMouseDown={onSelect}
      className={cn(
        "group/pane relative flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden bg-[#0d1117]",
        isBlocked
          ? "ring-amber-500/80 z-10 ring-1 ring-inset"
          : selected
            ? "ring-primary/80 z-10 ring-1 ring-inset"
            : "ring-border/60 ring-1 ring-inset"
      )}
    >
      {/* Compact 28px pane title bar */}
      <div
        className={cn(
          "flex h-7 shrink-0 items-center justify-between gap-2 border-b px-2.5 text-[11px] select-none transition-colors",
          selected
            ? "border-primary/40 bg-[#161b22] text-[#e6edf3]"
            : "border-[#21262d] bg-[#11151b] text-[#8b949e]"
        )}
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <span
            className={cn(
              "h-2 w-2 shrink-0 rounded-full",
              statusDotClass(pane?.agent_status ?? "unknown")
            )}
          />
          {isAgent ? (
            <Bot className="text-primary h-3 w-3 shrink-0" />
          ) : (
            <Terminal className="h-3 w-3 shrink-0 opacity-75" />
          )}
          <span className="truncate font-medium">{title}</span>
          <span className="shrink-0 font-mono text-[10px] opacity-60">{paneId}</span>
          {isAttachedPty ? (
            <span className="rounded bg-emerald-500/15 px-1.5 py-0.2 font-mono text-[9px] font-medium text-emerald-400">
              PTY
            </span>
          ) : null}
          {cwd ? (
            <span className="hidden truncate font-mono text-[10px] opacity-55 xl:inline">
              {cwd}
            </span>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {/* Per-agent interactive PTY attach toggle (always visible on Agent panes) */}
          {isAgent ? (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation()
                onToggleAttach()
              }}
              className={cn(
                "rounded p-1 transition-colors",
                isAttachedPty
                  ? "bg-emerald-500/20 text-emerald-400 hover:bg-emerald-500/30"
                  : "hover:bg-white/10"
              )}
              title={
                isAttachedPty ? t("herdr.detail.detachAgentPty") : t("herdr.detail.attachAgentPty")
              }
              aria-label={
                isAttachedPty ? t("herdr.detail.detachAgentPty") : t("herdr.detail.attachAgentPty")
              }
            >
              <TerminalSquare className="h-3 w-3" />
            </button>
          ) : (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation()
                onStartAgent()
              }}
              className={cn(
                "rounded p-1 transition-opacity hover:bg-white/10",
                selected ? "opacity-100" : "opacity-0 group-hover/pane:opacity-100"
              )}
              title={t("herdr.detail.startAgent")}
              aria-label={t("herdr.detail.startAgent")}
            >
              <Play className="h-3 w-3" />
            </button>
          )}

          <div
            className={cn(
              "flex shrink-0 items-center gap-0.5 transition-opacity",
              selected ? "opacity-100" : "opacity-0 group-hover/pane:opacity-100"
            )}
          >
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation()
                onToggleFullscreen()
              }}
              className={cn(
                "rounded p-1 hover:bg-white/10",
                isPaneFullscreen && "bg-primary/25 text-primary"
              )}
              title={
                isPaneFullscreen
                  ? t("herdr.detail.exitFullscreen")
                  : t("herdr.detail.fullscreenPane")
              }
              aria-label={
                isPaneFullscreen
                  ? t("herdr.detail.exitFullscreen")
                  : t("herdr.detail.fullscreenPane")
              }
            >
              {isPaneFullscreen ? (
                <Minimize className="h-3 w-3" />
              ) : (
                <Maximize className="h-3 w-3" />
              )}
            </button>
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation()
                onToggleZoom()
              }}
              className="rounded p-1 hover:bg-white/10"
              title={zoomed ? t("herdr.detail.unzoomPane") : t("herdr.detail.zoomPane")}
              aria-label={zoomed ? t("herdr.detail.unzoomPane") : t("herdr.detail.zoomPane")}
            >
              {zoomed ? <Minimize2 className="h-3 w-3" /> : <Maximize2 className="h-3 w-3" />}
            </button>
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation()
                onSplit("right")
              }}
              className="rounded p-1 hover:bg-white/10"
              title={t("herdr.detail.splitRight")}
              aria-label={t("herdr.detail.splitRight")}
            >
              <Columns2 className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation()
                onSplit("down")
              }}
              className="rounded p-1 hover:bg-white/10"
              title={t("herdr.detail.splitDown")}
              aria-label={t("herdr.detail.splitDown")}
            >
              <Rows2 className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation()
                onRename()
              }}
              className="rounded p-1 hover:bg-white/10"
              title={t("herdr.detail.renamePane")}
              aria-label={t("herdr.detail.renamePane")}
            >
              <Pencil className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation()
                onFocus()
              }}
              className="rounded p-1 hover:bg-white/10"
              title={t("herdr.detail.focusInTui")}
              aria-label={t("herdr.detail.focusInTui")}
            >
              <Eye className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation()
                onClose()
              }}
              className="rounded p-1 text-red-400 hover:bg-red-500/20"
              title={t("herdr.detail.closePane")}
              aria-label={t("herdr.detail.closePane")}
            >
              <Trash2 className="h-3 w-3" />
            </button>
          </div>
        </div>
      </div>

      {/* Pane body: either live interactive xterm.js PTY or streaming ANSI preview */}
      {isAgent && isAttachedPty && token ? (
        <HerdrXtermView
          bridgeUrl={bridgeUrl}
          token={token}
          fontSize={fontSize}
          customFontFamily={customFontFamily}
          agentTarget={paneId}
          compact
          reconnectSignal={ptyReconnectSignal}
          reconnectLabel={t("herdr.detail.ptyReconnect")}
          connectingLabel={t("herdr.detail.ptyConnecting")}
          disconnectedLabel={t("herdr.detail.ptyDisconnected")}
        />
      ) : (
        <TerminalViewport
          output={output}
          paneId={paneId}
          readMode={readMode}
          fontSize={fontSize}
          customFontFamily={customFontFamily}
          autoFitText={autoFitText}
          paneCols={paneCols}
          emptyLabel={t("herdr.detail.emptyOutput")}
          scrollToBottomLabel={t("herdr.detail.scrollToBottom")}
          truncatedLabel={t("herdr.detail.truncated")}
        />
      )}

      {/* In-place approval bar whenever an Agent is blocked waiting for confirmation */}
      {isBlocked ? (
        <div
          onMouseDown={(event) => event.stopPropagation()}
          className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-amber-500/35 bg-amber-500/12 px-3 py-1.5 text-xs"
        >
          <span className="inline-flex items-center gap-1.5 font-medium text-amber-300">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            {t("herdr.detail.blockedBanner")}
          </span>
          <div className="flex flex-wrap items-center gap-1">
            <Button
              size="sm"
              className="h-6 px-2 text-[11px]"
              onClick={() => onQuickKeys(["Enter"])}
            >
              {t("herdr.detail.approveEnter")}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              className="h-6 px-2 text-[11px]"
              onClick={() => onQuickKeys(["y", "Enter"])}
            >
              {t("herdr.detail.approveYes")}
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-6 px-2 text-[11px]"
              onClick={() => onQuickKeys(["n", "Enter"])}
            >
              {t("herdr.detail.rejectNo")}
            </Button>
            <Button
              size="sm"
              variant="destructive"
              className="h-6 px-2 text-[11px]"
              onClick={() => onQuickKeys(["C-c"])}
            >
              {t("herdr.detail.interruptCtrlC")}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  )
}

interface SplitNodeViewProps
  extends Omit<SpaceLayoutProps, "root" | "zoomedPaneId" | "fullscreenPaneId"> {
  readonly node: HerdrLayoutNode
  readonly path: readonly boolean[]
}

function SplitNodeView(props: SplitNodeViewProps) {
  const { node, path, onCommitSplitRatio } = props
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [draggingRatio, setDraggingRatio] = useState<number | null>(null)
  const activePointerId = useRef<number | null>(null)

  if (node.type === "pane") {
    const paneId = node.pane_id ?? ""
    if (!paneId) return null
    const pane = props.paneMap.get(paneId)
    const isAttachedPty =
      Boolean(pane?.agent) && (props.autoAttachAgents || props.attachedPaneIds.has(paneId))
    return (
      <PaneTile
        paneId={paneId}
        pane={pane}
        output={props.outputs[paneId] ?? null}
        selected={paneId === props.selectedPaneId}
        zoomed={false}
        isPaneFullscreen={false}
        isAttachedPty={isAttachedPty}
        bridgeUrl={props.bridgeUrl}
        token={props.token}
        ptyReconnectSignal={props.ptyReconnectSignal}
        readMode={props.readMode}
        fontSize={props.fontSize}
        customFontFamily={props.customFontFamily}
        autoFitText={props.autoFitText}
        paneCols={props.paneCols[paneId]}
        t={props.t}
        onSelect={() => props.onSelectPane(paneId)}
        onToggleZoom={() => props.onToggleZoom(paneId)}
        onToggleFullscreen={() => props.onToggleFullscreenPane(paneId)}
        onToggleAttach={() => props.onToggleAttachPane(paneId)}
        onQuickKeys={(keys) => props.onQuickApproveKeys(paneId, keys)}
        onStartAgent={() => props.onStartAgentInPane(paneId)}
        onSplit={(dir) => props.onSplitPane(paneId, dir)}
        onRename={() => props.onRenamePane(paneId)}
        onFocus={() => props.onFocusPane(paneId)}
        onClose={() => props.onClosePane(paneId)}
      />
    )
  }

  const isHorizontal = node.direction === "right"
  const effectiveRatio = Math.min(0.9, Math.max(0.1, draggingRatio ?? node.ratio))

  const computeRatioFromPointer = (clientX: number, clientY: number): number | null => {
    const el = containerRef.current
    if (!el) return null
    const rect = el.getBoundingClientRect()
    if (isHorizontal) {
      if (rect.width <= 0) return null
      return Math.min(0.9, Math.max(0.1, (clientX - rect.left) / rect.width))
    }
    if (rect.height <= 0) return null
    return Math.min(0.9, Math.max(0.1, (clientY - rect.top) / rect.height))
  }

  const finishDrag = (commit: boolean, finalRatio: number | null): void => {
    activePointerId.current = null
    setDraggingRatio(null)
    if (commit && finalRatio != null) {
      onCommitSplitRatio(path, finalRatio)
    }
  }

  return (
    <div
      ref={containerRef}
      className={cn(
        "flex h-full min-h-0 w-full min-w-0",
        isHorizontal ? "flex-row" : "flex-col"
      )}
    >
      <div
        className="flex min-h-0 min-w-0"
        style={{ flexGrow: effectiveRatio, flexShrink: 1, flexBasis: 0 }}
      >
        <SplitNodeView {...props} node={node.first} path={[...path, false]} />
      </div>

      {/* Draggable split divider */}
      <div
        role="separator"
        aria-orientation={isHorizontal ? "vertical" : "horizontal"}
        onPointerDown={(event) => {
          event.preventDefault()
          activePointerId.current = event.pointerId
          event.currentTarget.setPointerCapture(event.pointerId)
          const next = computeRatioFromPointer(event.clientX, event.clientY)
          if (next != null) setDraggingRatio(next)
        }}
        onPointerMove={(event) => {
          if (activePointerId.current !== event.pointerId) return
          const next = computeRatioFromPointer(event.clientX, event.clientY)
          if (next != null) setDraggingRatio(next)
        }}
        onPointerUp={(event) => {
          if (activePointerId.current !== event.pointerId) return
          const next = computeRatioFromPointer(event.clientX, event.clientY)
          finishDrag(true, next ?? draggingRatio)
        }}
        onLostPointerCapture={() => {
          if (activePointerId.current !== null) {
            finishDrag(false, null)
          }
        }}
        className={cn(
          "bg-[#21262d] hover:bg-primary/60 shrink-0 transition-colors",
          draggingRatio != null && "bg-primary",
          isHorizontal ? "w-1 cursor-col-resize" : "h-1 cursor-row-resize"
        )}
      />

      <div
        className="flex min-h-0 min-w-0"
        style={{ flexGrow: 1 - effectiveRatio, flexShrink: 1, flexBasis: 0 }}
      >
        <SplitNodeView {...props} node={node.second} path={[...path, true]} />
      </div>
    </div>
  )
}

export function SpaceLayout(props: SpaceLayoutProps) {
  const { zoomedPaneId, fullscreenPaneId } = props
  const singlePaneId = fullscreenPaneId ?? zoomedPaneId

  if (singlePaneId) {
    const pane = props.paneMap.get(singlePaneId)
    const isAttachedPty =
      Boolean(pane?.agent) && (props.autoAttachAgents || props.attachedPaneIds.has(singlePaneId))
    return (
      <PaneTile
        paneId={singlePaneId}
        pane={pane}
        output={props.outputs[singlePaneId] ?? null}
        selected={true}
        zoomed={Boolean(zoomedPaneId)}
        isPaneFullscreen={Boolean(fullscreenPaneId)}
        isAttachedPty={isAttachedPty}
        bridgeUrl={props.bridgeUrl}
        token={props.token}
        ptyReconnectSignal={props.ptyReconnectSignal}
        readMode={props.readMode}
        fontSize={props.fontSize}
        customFontFamily={props.customFontFamily}
        autoFitText={props.autoFitText}
        paneCols={props.paneCols[singlePaneId]}
        t={props.t}
        onSelect={() => props.onSelectPane(singlePaneId)}
        onToggleZoom={() => props.onToggleZoom(singlePaneId)}
        onToggleFullscreen={() => props.onToggleFullscreenPane(singlePaneId)}
        onToggleAttach={() => props.onToggleAttachPane(singlePaneId)}
        onQuickKeys={(keys) => props.onQuickApproveKeys(singlePaneId, keys)}
        onStartAgent={() => props.onStartAgentInPane(singlePaneId)}
        onSplit={(dir) => props.onSplitPane(singlePaneId, dir)}
        onRename={() => props.onRenamePane(singlePaneId)}
        onFocus={() => props.onFocusPane(singlePaneId)}
        onClose={() => props.onClosePane(singlePaneId)}
      />
    )
  }

  return <SplitNodeView {...props} node={props.root} path={[]} />
}
