export type HerdrAgentStatus = "idle" | "working" | "blocked" | "done" | "unknown"

export type HerdrReadMode = "visible" | "recent"

export type HerdrSplitDirection = "right" | "down"

export type HerdrPaneFilter = "all" | "agents" | "working" | "blocked"

export interface HerdrAgentSessionInfo {
  readonly source?: string | null
  readonly agent?: string | null
  readonly kind?: string | null
  readonly value?: string | null
}

export interface HerdrPaneInfo {
  readonly terminal_id?: string | null
  readonly pane_id: string
  readonly workspace_id: string
  readonly tab_id: string
  readonly label?: string | null
  readonly name?: string | null
  readonly agent?: string | null
  readonly display_agent?: string | null
  readonly terminal_title?: string | null
  readonly terminal_title_stripped?: string | null
  readonly agent_status: HerdrAgentStatus
  readonly agent_session?: HerdrAgentSessionInfo | null
  readonly focused: boolean
  readonly cwd?: string | null
  readonly foreground_cwd?: string | null
  readonly revision?: number
  readonly state_change_seq?: number | null
  readonly completion_seq?: number | null
}

export interface HerdrTabInfo {
  readonly tab_id: string
  readonly workspace_id: string
  readonly number?: number
  readonly label?: string | null
  readonly focused: boolean
  readonly pane_count?: number
  readonly agent_status?: HerdrAgentStatus | null
}

export interface HerdrWorkspaceInfo {
  readonly workspace_id: string
  readonly number?: number
  readonly label?: string | null
  readonly focused: boolean
  readonly pane_count?: number
  readonly tab_count?: number
  readonly active_tab_id?: string | null
  readonly agent_status?: HerdrAgentStatus | null
}

export interface HerdrSessionSnapshot {
  readonly version: string
  readonly protocol: number
  readonly focused_workspace_id?: string | null
  readonly focused_tab_id?: string | null
  readonly focused_pane_id?: string | null
  readonly workspaces: readonly HerdrWorkspaceInfo[]
  readonly tabs: readonly HerdrTabInfo[]
  readonly panes: readonly HerdrPaneInfo[]
}

export interface HerdrPaneReadResult {
  readonly pane_id: string
  readonly workspace_id: string
  readonly tab_id: string
  readonly source: "visible" | "recent" | "recent_unwrapped" | "detection"
  readonly format: "text" | "ansi"
  readonly text: string
  readonly revision: number
  readonly truncated: boolean
}

export interface HerdrHealthResponse {
  readonly ok: boolean
  readonly bridgeVersion: string
  readonly herdrVersion: string | null
  readonly protocol: number | null
  readonly error?: string
}

export interface HerdrRpcError {
  readonly code: string
  readonly message: string
}

export interface HerdrRpcEnvelope<TResult = unknown> {
  readonly id?: string
  readonly result?: TResult
  readonly error?: HerdrRpcError
}

export interface HerdrPaneLayoutNode {
  readonly type: "pane"
  readonly pane_id?: string | null
  readonly cwd?: string | null
  readonly label?: string | null
}

export interface HerdrSplitLayoutNode {
  readonly type: "split"
  readonly direction: HerdrSplitDirection
  readonly ratio: number
  readonly first: HerdrLayoutNode
  readonly second: HerdrLayoutNode
}

export type HerdrLayoutNode = HerdrPaneLayoutNode | HerdrSplitLayoutNode

export interface HerdrLayoutExport {
  readonly workspace_id: string
  readonly tab_id: string
  readonly zoomed: boolean
  readonly focused_pane_id?: string | null
  readonly root: HerdrLayoutNode
}

export type HerdrConnectionState = "unconfigured" | "connecting" | "connected" | "error"

/** Backward-compatible alias for pane entries that represent agents. */
export type HerdrAgentInfo = HerdrPaneInfo
