import type {
  HerdrHealthResponse,
  HerdrLayoutExport,
  HerdrPaneInfo,
  HerdrPaneReadResult,
  HerdrReadMode,
  HerdrRpcEnvelope,
  HerdrSessionSnapshot,
  HerdrSplitDirection,
  HerdrWorkspaceInfo,
} from "./types"

export type { HerdrReadMode }

export interface HerdrBridgeConfig {
  readonly bridgeUrl: string
  readonly token: string
}

export class HerdrClientError extends Error {
  readonly code: string
  readonly status?: number

  constructor(message: string, code = "herdr_error", status?: number) {
    super(message)
    this.name = "HerdrClientError"
    this.code = code
    this.status = status
  }
}

export function normalizeBridgeUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "")
  return trimmed || "http://127.0.0.1:4789"
}

function buildHeaders(token: string, json = false): Record<string, string> {
  const headers: Record<string, string> = {}
  if (token.trim()) {
    headers.Authorization = `Bearer ${token.trim()}`
  }
  if (json) {
    headers["Content-Type"] = "application/json"
  }
  return headers
}

export async function fetchBridgeHealth(
  bridgeUrl: string,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal
): Promise<HerdrHealthResponse> {
  const base = normalizeBridgeUrl(bridgeUrl)
  const response = await fetchImpl(`${base}/health`, {
    method: "GET",
    signal,
  })
  const payload = (await response.json().catch(() => null)) as HerdrHealthResponse | null
  if (!response.ok || !payload) {
    throw new HerdrClientError(
      payload?.error ?? `Bridge health check failed (${response.status})`,
      "health_failed",
      response.status
    )
  }
  return payload
}

export async function callHerdrRpc<TResult>(
  config: HerdrBridgeConfig,
  method: string,
  params: Record<string, unknown> = {},
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal
): Promise<TResult> {
  const base = normalizeBridgeUrl(config.bridgeUrl)
  const response = await fetchImpl(`${base}/rpc`, {
    method: "POST",
    headers: buildHeaders(config.token, true),
    body: JSON.stringify({ method, params }),
    signal,
  })
  const envelope = (await response.json().catch(() => null)) as HerdrRpcEnvelope<TResult> | null
  if (!response.ok) {
    throw new HerdrClientError(
      envelope?.error?.message ?? `Bridge returned HTTP ${response.status}`,
      envelope?.error?.code ?? "http_error",
      response.status
    )
  }
  if (envelope?.error) {
    throw new HerdrClientError(envelope.error.message, envelope.error.code, response.status)
  }
  if (!envelope || envelope.result === undefined) {
    throw new HerdrClientError("Empty RPC response from Herdr bridge", "empty_response")
  }
  return envelope.result
}

export async function getHerdrSessionSnapshot(
  config: HerdrBridgeConfig,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal
): Promise<HerdrSessionSnapshot> {
  const result = await callHerdrRpc<{ readonly snapshot?: HerdrSessionSnapshot }>(
    config,
    "session.snapshot",
    {},
    fetchImpl,
    signal
  )
  if (!result.snapshot) {
    throw new HerdrClientError("Missing snapshot payload in session.snapshot", "empty_response")
  }
  return {
    ...result.snapshot,
    workspaces: Array.isArray(result.snapshot.workspaces) ? result.snapshot.workspaces : [],
    tabs: Array.isArray(result.snapshot.tabs) ? result.snapshot.tabs : [],
    panes: Array.isArray(result.snapshot.panes) ? result.snapshot.panes : [],
  }
}

export async function listHerdrAgents(
  config: HerdrBridgeConfig,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal
): Promise<readonly HerdrPaneInfo[]> {
  const result = await callHerdrRpc<{ readonly agents?: readonly HerdrPaneInfo[] }>(
    config,
    "agent.list",
    {},
    fetchImpl,
    signal
  )
  return Array.isArray(result.agents) ? result.agents : []
}

export async function listHerdrWorkspaces(
  config: HerdrBridgeConfig,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal
): Promise<readonly HerdrWorkspaceInfo[]> {
  const result = await callHerdrRpc<{ readonly workspaces?: readonly HerdrWorkspaceInfo[] }>(
    config,
    "workspace.list",
    {},
    fetchImpl,
    signal
  )
  return Array.isArray(result.workspaces) ? result.workspaces : []
}

export async function readHerdrPaneOutput(
  config: HerdrBridgeConfig,
  paneId: string,
  lines = 200,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
  source: HerdrReadMode = "visible"
): Promise<HerdrPaneReadResult> {
  const params: Record<string, unknown> =
    source === "visible"
      ? {
          pane_id: paneId,
          source,
          format: "ansi",
          strip_ansi: false,
        }
      : {
          pane_id: paneId,
          source,
          format: "ansi",
          strip_ansi: false,
          lines,
        }
  const result = await callHerdrRpc<{ readonly read?: HerdrPaneReadResult }>(
    config,
    "pane.read",
    params,
    fetchImpl,
    signal
  )
  if (!result.read) {
    throw new HerdrClientError("Missing read payload in pane.read response", "empty_response")
  }
  return result.read
}

export async function promptHerdrAgent(
  config: HerdrBridgeConfig,
  target: string,
  text: string,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal
): Promise<unknown> {
  return callHerdrRpc(config, "agent.prompt", { target, text }, fetchImpl, signal)
}

export async function sendHerdrPaneText(
  config: HerdrBridgeConfig,
  paneId: string,
  text: string,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal
): Promise<unknown> {
  return callHerdrRpc(config, "pane.send_text", { pane_id: paneId, text }, fetchImpl, signal)
}

export async function sendHerdrPaneKeys(
  config: HerdrBridgeConfig,
  paneId: string,
  keys: readonly string[],
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal
): Promise<unknown> {
  return callHerdrRpc(config, "pane.send_keys", { pane_id: paneId, keys }, fetchImpl, signal)
}

export async function focusHerdrPane(
  config: HerdrBridgeConfig,
  paneId: string,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal
): Promise<unknown> {
  return callHerdrRpc(config, "pane.focus", { pane_id: paneId }, fetchImpl, signal)
}

export async function renameHerdrPane(
  config: HerdrBridgeConfig,
  paneId: string,
  label: string | null,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal
): Promise<unknown> {
  return callHerdrRpc(config, "pane.rename", { pane_id: paneId, label }, fetchImpl, signal)
}

export async function splitHerdrPane(
  config: HerdrBridgeConfig,
  options: {
    readonly targetPaneId: string
    readonly direction: HerdrSplitDirection
    readonly focus?: boolean
  },
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal
): Promise<unknown> {
  return callHerdrRpc(
    config,
    "pane.split",
    {
      target_pane_id: options.targetPaneId,
      direction: options.direction,
      focus: options.focus ?? true,
    },
    fetchImpl,
    signal
  )
}

export async function closeHerdrPane(
  config: HerdrBridgeConfig,
  paneId: string,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal
): Promise<unknown> {
  return callHerdrRpc(config, "pane.close", { pane_id: paneId }, fetchImpl, signal)
}

export async function fetchHerdrPaneCols(
  config: HerdrBridgeConfig,
  paneId?: string | null,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal
): Promise<Readonly<Record<string, number>>> {
  const result = await callHerdrRpc<{
    readonly layout?: {
      readonly panes?: readonly {
        readonly pane_id?: string
        readonly rect?: { readonly width?: number }
      }[]
    }
  }>(config, "pane.layout", paneId ? { pane_id: paneId } : {}, fetchImpl, signal)
  const cols: Record<string, number> = {}
  const panes = result.layout?.panes
  if (Array.isArray(panes)) {
    for (const entry of panes) {
      if (entry.pane_id && typeof entry.rect?.width === "number" && entry.rect.width > 0) {
        cols[entry.pane_id] = entry.rect.width
      }
    }
  }
  return cols
}

export async function exportHerdrLayout(
  config: HerdrBridgeConfig,
  tabId?: string | null,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal
): Promise<HerdrLayoutExport> {
  const result = await callHerdrRpc<{ readonly layout?: HerdrLayoutExport }>(
    config,
    "layout.export",
    tabId ? { tab_id: tabId } : {},
    fetchImpl,
    signal
  )
  if (!result.layout) {
    throw new HerdrClientError("Missing layout payload in layout.export", "empty_response")
  }
  return result.layout
}

export async function setHerdrSplitRatio(
  config: HerdrBridgeConfig,
  options: {
    readonly tabId?: string | null
    readonly path: readonly boolean[]
    readonly ratio: number
  },
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal
): Promise<unknown> {
  return callHerdrRpc(
    config,
    "layout.set_split_ratio",
    {
      ...(options.tabId ? { tab_id: options.tabId } : {}),
      path: options.path,
      ratio: Math.min(0.9, Math.max(0.1, options.ratio)),
    },
    fetchImpl,
    signal
  )
}

export async function focusHerdrWorkspace(
  config: HerdrBridgeConfig,
  workspaceId: string,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal
): Promise<unknown> {
  return callHerdrRpc(config, "workspace.focus", { workspace_id: workspaceId }, fetchImpl, signal)
}

export async function focusHerdrTab(
  config: HerdrBridgeConfig,
  tabId: string,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal
): Promise<unknown> {
  return callHerdrRpc(config, "tab.focus", { tab_id: tabId }, fetchImpl, signal)
}

export async function createHerdrTab(
  config: HerdrBridgeConfig,
  options: {
    readonly workspaceId: string
    readonly label?: string | null
    readonly focus?: boolean
  },
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal
): Promise<unknown> {
  return callHerdrRpc(
    config,
    "tab.create",
    {
      workspace_id: options.workspaceId,
      ...(options.label?.trim() ? { label: options.label.trim() } : {}),
      focus: options.focus ?? true,
    },
    fetchImpl,
    signal
  )
}

export async function closeHerdrTab(
  config: HerdrBridgeConfig,
  tabId: string,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal
): Promise<unknown> {
  return callHerdrRpc(config, "tab.close", { tab_id: tabId }, fetchImpl, signal)
}

export async function zoomHerdrPane(
  config: HerdrBridgeConfig,
  paneId: string,
  mode: "toggle" | "on" | "off" = "toggle",
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal
): Promise<unknown> {
  return callHerdrRpc(config, "pane.zoom", { pane_id: paneId, mode }, fetchImpl, signal)
}

export async function listHerdrAgentManifests(
  config: HerdrBridgeConfig,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal
): Promise<readonly string[]> {
  const result = await callHerdrRpc<{
    readonly manifests?: readonly { readonly agent?: string }[]
  }>(config, "server.agent_manifests", {}, fetchImpl, signal)
  if (!Array.isArray(result.manifests)) return []
  return Array.from(
    new Set(
      result.manifests
        .map((entry) => entry.agent?.trim() ?? "")
        .filter(Boolean)
    )
  ).sort()
}

export async function startHerdrAgent(
  config: HerdrBridgeConfig,
  options: {
    readonly paneId: string
    readonly kind: string
    readonly name: string
    readonly args?: readonly string[]
  },
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal
): Promise<unknown> {
  return callHerdrRpc(
    config,
    "agent.start",
    {
      pane_id: options.paneId,
      kind: options.kind,
      name: options.name,
      ...(options.args && options.args.length > 0 ? { args: options.args } : {}),
    },
    fetchImpl,
    signal
  )
}

export async function createHerdrWorkspace(
  config: HerdrBridgeConfig,
  options: {
    readonly label?: string | null
    readonly cwd?: string | null
    readonly focus?: boolean
  },
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal
): Promise<unknown> {
  return callHerdrRpc(
    config,
    "workspace.create",
    {
      ...(options.label?.trim() ? { label: options.label.trim() } : {}),
      ...(options.cwd?.trim() ? { cwd: options.cwd.trim() } : {}),
      focus: options.focus ?? true,
    },
    fetchImpl,
    signal
  )
}

export interface ParsedSseEvent {
  readonly event: string
  readonly data: string
}

/**
 * Incrementally extracts SSE frames separated by a blank line (`\n\n`).
 * Returns extracted events along with any incomplete trailing buffer.
 */
export function extractSseEvents(buffer: string): {
  readonly events: readonly ParsedSseEvent[]
  readonly rest: string
} {
  const normalized = buffer.replace(/\r\n/g, "\n")
  const parts = normalized.split("\n\n")
  const rest = parts.pop() ?? ""
  const events: ParsedSseEvent[] = []

  for (const frame of parts) {
    if (!frame.trim()) continue
    let eventName = "message"
    const dataLines: string[] = []
    for (const line of frame.split("\n")) {
      if (line.startsWith(":")) continue
      if (line.startsWith("event:")) {
        eventName = line.slice("event:".length).trim()
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice("data:".length).trimStart())
      }
    }
    if (dataLines.length > 0) {
      events.push({ event: eventName, data: dataLines.join("\n") })
    }
  }

  return { events, rest }
}

export async function streamHerdrEvents(
  config: HerdrBridgeConfig,
  handlers: {
    readonly onReady?: () => void
    readonly onEvent: (payload: unknown) => void
  },
  signal: AbortSignal,
  fetchImpl: typeof fetch = fetch
): Promise<void> {
  const base = normalizeBridgeUrl(config.bridgeUrl)
  const response = await fetchImpl(`${base}/events`, {
    method: "GET",
    headers: buildHeaders(config.token, false),
    signal,
  })
  if (!response.ok || !response.body) {
    throw new HerdrClientError(
      `Event stream failed (${response.status})`,
      "stream_failed",
      response.status
    )
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""

  try {
    while (!signal.aborted) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const parsed = extractSseEvents(buffer)
      buffer = parsed.rest
      for (const frame of parsed.events) {
        if (frame.event === "ready") {
          handlers.onReady?.()
          continue
        }
        if (frame.event === "herdr") {
          try {
            handlers.onEvent(JSON.parse(frame.data))
          } catch {
            // Ignore malformed JSON frames.
          }
        }
      }
    }
  } finally {
    reader.releaseLock()
  }
}

export async function streamHerdrPanesOutput(
  config: HerdrBridgeConfig,
  options: {
    readonly paneIds: readonly string[]
    readonly source: HerdrReadMode
    readonly lines: number
    readonly intervalMs?: number
  },
  handlers: {
    readonly onReady?: () => void
    readonly onFrame: (frame: HerdrPaneReadResult) => void
    readonly onError?: (message: string) => void
  },
  signal: AbortSignal,
  fetchImpl: typeof fetch = fetch
): Promise<void> {
  const base = normalizeBridgeUrl(config.bridgeUrl)
  const query = new URLSearchParams({
    panes: options.paneIds.join(","),
    source: options.source,
    lines: String(options.lines),
    interval: String(options.intervalMs ?? 150),
  })
  const response = await fetchImpl(`${base}/stream?${query.toString()}`, {
    method: "GET",
    headers: buildHeaders(config.token, false),
    signal,
  })
  if (!response.ok || !response.body) {
    throw new HerdrClientError(
      `Pane stream failed (${response.status})`,
      "stream_failed",
      response.status
    )
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""

  try {
    while (!signal.aborted) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const parsed = extractSseEvents(buffer)
      buffer = parsed.rest
      for (const frame of parsed.events) {
        if (frame.event === "ready") {
          handlers.onReady?.()
          continue
        }
        if (frame.event === "frame") {
          try {
            handlers.onFrame(JSON.parse(frame.data) as HerdrPaneReadResult)
          } catch {
            // Ignore malformed JSON frames.
          }
          continue
        }
        if (frame.event === "error") {
          try {
            const parsedErr = JSON.parse(frame.data) as { message?: string }
            if (parsedErr.message) handlers.onError?.(parsedErr.message)
          } catch {
            // Ignore malformed error payload.
          }
        }
      }
    }
  } finally {
    reader.releaseLock()
  }
}
