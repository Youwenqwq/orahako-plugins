import { useEffect, useRef, useState } from "react"
import { FitAddon } from "@xterm/addon-fit"
import { WebLinksAddon } from "@xterm/addon-web-links"
import { WebglAddon } from "@xterm/addon-webgl"
import { Terminal } from "@xterm/xterm"
import "@xterm/xterm/css/xterm.css"
import { RefreshCw, WifiOff } from "lucide-react"
import { Button } from "@orahako/ui-primitives"
import { normalizeBridgeUrl } from "./client"

export type XtermConnectionStatus = "connecting" | "connected" | "closed" | "error"

export const DEFAULT_TERMINAL_FONT_FAMILY =
  '"Cascadia Mono", "Cascadia Code", "Consolas", "SF Mono", "Menlo", "Noto Sans Mono CJK SC", "Sarasa Mono SC", "HarmonyOS Sans SC", "Noto Sans CJK SC", "PingFang SC", "Microsoft YaHei", ui-monospace, monospace'

export function resolveTerminalFontFamily(customFont?: string): string {
  const trimmed = customFont?.trim()
  if (!trimmed) return DEFAULT_TERMINAL_FONT_FAMILY
  return `${trimmed}, ${DEFAULT_TERMINAL_FONT_FAMILY}`
}

export interface HerdrXtermViewProps {
  readonly bridgeUrl: string
  readonly token: string
  readonly fontSize: number
  readonly customFontFamily?: string
  readonly agentTarget?: string
  readonly compact?: boolean
  readonly reconnectSignal: number
  readonly onStatusChange?: (status: XtermConnectionStatus, dims: { cols: number; rows: number }) => void
  readonly reconnectLabel: string
  readonly connectingLabel: string
  readonly disconnectedLabel: string
}

export function buildPtyWebSocketUrl(
  bridgeUrl: string,
  token: string,
  cols: number,
  rows: number,
  agentTarget?: string
): string {
  const normalized = normalizeBridgeUrl(bridgeUrl)
  const wsBase = normalized.replace(/^http:\/\//i, "ws://").replace(/^https:\/\//i, "wss://")
  const query = new URLSearchParams({
    token: token.trim(),
    cols: String(cols),
    rows: String(rows),
  })
  if (agentTarget?.trim()) {
    query.set("agent", agentTarget.trim())
    query.set("takeover", "1")
  }
  return `${wsBase}/pty?${query.toString()}`
}

const XTERM_THEME = {
  background: "#0d1117",
  foreground: "#e6edf3",
  cursor: "#58a6ff",
  cursorAccent: "#0d1117",
  selectionBackground: "rgba(88, 166, 255, 0.28)",
  black: "#484f58",
  red: "#ff7b72",
  green: "#3fb950",
  yellow: "#d29922",
  blue: "#58a6ff",
  magenta: "#bc8cff",
  cyan: "#39c5cf",
  white: "#b1bac4",
  brightBlack: "#6e7681",
  brightRed: "#ffa198",
  brightGreen: "#56d364",
  brightYellow: "#e3b341",
  brightBlue: "#79c0ff",
  brightMagenta: "#d2a8ff",
  brightCyan: "#56d4dd",
  brightWhite: "#f0f6fc",
}

export function HerdrXtermView({
  bridgeUrl,
  token,
  fontSize,
  customFontFamily = "",
  agentTarget,
  compact = false,
  reconnectSignal,
  onStatusChange,
  reconnectLabel,
  connectingLabel,
  disconnectedLabel,
}: HerdrXtermViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const termRef = useRef<Terminal | null>(null)
  const fitRef = useRef<FitAddon | null>(null)
  const wsRef = useRef<WebSocket | null>(null)
  const onStatusRef = useRef(onStatusChange)
  onStatusRef.current = onStatusChange

  const [status, setStatus] = useState<XtermConnectionStatus>("connecting")
  const [localRetry, setLocalRetry] = useState(0)

  // Mount terminal + WebSocket PTY connection
  useEffect(() => {
    const container = containerRef.current
    if (!container || !token.trim()) return

    let disposed = false
    let resizeRaf: number | null = null

    const term = new Terminal({
      cursorBlink: true,
      fontSize,
      fontFamily: resolveTerminalFontFamily(customFontFamily),
      lineHeight: 1.0,
      letterSpacing: 0,
      customGlyphs: true,
      scrollback: 5000,
      theme: XTERM_THEME,
      allowProposedApi: true,
    })

    const fitAddon = new FitAddon()
    const webLinksAddon = new WebLinksAddon()
    term.loadAddon(fitAddon)
    term.loadAddon(webLinksAddon)
    term.open(container)
    try {
      const webglAddon = new WebglAddon()
      webglAddon.onContextLoss(() => {
        webglAddon.dispose()
      })
      term.loadAddon(webglAddon)
    } catch {
      // Fall back to default DOM renderer when WebGL is unavailable.
    }
    fitAddon.fit()
    term.focus()

    termRef.current = term
    fitRef.current = fitAddon

    // Support Ctrl+Shift+C / Ctrl+Shift+V without stealing Ctrl+C from the PTY.
    term.attachCustomKeyEventHandler((event) => {
      if (event.type === "keydown" && event.ctrlKey && event.shiftKey) {
        const key = event.key.toLowerCase()
        if (key === "c") {
          const selection = term.getSelection()
          if (selection) {
            void navigator.clipboard.writeText(selection)
          }
          return false
        }
        if (key === "v") {
          void navigator.clipboard.readText().then((text) => {
            if (text && wsRef.current?.readyState === WebSocket.OPEN) {
              wsRef.current.send(JSON.stringify({ type: "input", data: text }))
            }
          })
          return false
        }
      }
      return true
    })

    const updateStatus = (next: XtermConnectionStatus) => {
      if (disposed) return
      setStatus(next)
      onStatusRef.current?.(next, { cols: term.cols, rows: term.rows })
    }

    updateStatus("connecting")

    const wsUrl = buildPtyWebSocketUrl(bridgeUrl, token, term.cols, term.rows, agentTarget)
    const ws = new WebSocket(wsUrl)
    ws.binaryType = "arraybuffer"
    wsRef.current = ws

    const sendResize = () => {
      if (disposed) return
      fitAddon.fit()
      onStatusRef.current?.(
        ws.readyState === WebSocket.OPEN ? "connected" : "connecting",
        { cols: term.cols, rows: term.rows }
      )
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "resize", cols: term.cols, rows: term.rows }))
      }
    }

    ws.onopen = () => {
      if (disposed) return
      updateStatus("connected")
      sendResize()
      term.focus()
    }

    ws.onmessage = (event) => {
      if (disposed) return
      if (event.data instanceof ArrayBuffer) {
        term.write(new Uint8Array(event.data))
      } else if (typeof event.data === "string") {
        term.write(event.data)
      }
    }

    ws.onerror = () => {
      if (!disposed) updateStatus("error")
    }

    ws.onclose = () => {
      if (!disposed) updateStatus("closed")
    }

    const dataDisposable = term.onData((data) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "input", data }))
      }
    })

    const resizeObserver = new ResizeObserver(() => {
      if (resizeRaf !== null) cancelAnimationFrame(resizeRaf)
      resizeRaf = requestAnimationFrame(() => {
        resizeRaf = null
        sendResize()
      })
    })
    resizeObserver.observe(container)

    return () => {
      disposed = true
      if (resizeRaf !== null) cancelAnimationFrame(resizeRaf)
      resizeObserver.disconnect()
      dataDisposable.dispose()
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close()
      }
      wsRef.current = null
      fitRef.current = null
      termRef.current = null
      term.dispose()
    }
  }, [bridgeUrl, token, agentTarget, reconnectSignal, localRetry])

  // Live font family & size updates without reconnecting PTY
  useEffect(() => {
    const term = termRef.current
    const fitAddon = fitRef.current
    const ws = wsRef.current
    if (!term || !fitAddon) return
    const nextFamily = resolveTerminalFontFamily(customFontFamily)
    let changed = false
    if (term.options.fontFamily !== nextFamily) {
      term.options.fontFamily = nextFamily
      changed = true
    }
    if (term.options.fontSize !== fontSize) {
      term.options.fontSize = fontSize
      changed = true
    }
    if (changed) {
      term.clearTextureAtlas()
      fitAddon.fit()
      onStatusRef.current?.(status, { cols: term.cols, rows: term.rows })
      if (ws?.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "resize", cols: term.cols, rows: term.rows }))
      }
    }
  }, [fontSize, customFontFamily, status])

  return (
    <div
      className="relative flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden bg-[#0d1117]"
      onMouseDown={() => termRef.current?.focus()}
    >
      {/* Keep padding on outer wrapper so FitAddon measures containerRef's exact inner height without bottom clipping */}
      <div className={compact ? "flex min-h-0 flex-1 overflow-hidden p-1" : "flex min-h-0 flex-1 overflow-hidden p-2"}>
        <div ref={containerRef} className="h-full min-h-0 w-full flex-1 overflow-hidden" />
      </div>

      {status === "connecting" ? (
        <div className="pointer-events-none absolute top-3 right-4 inline-flex items-center gap-1.5 rounded-full bg-[#161b22]/90 px-3 py-1 text-xs text-[#8b949e] shadow-sm backdrop-blur-xs">
          <RefreshCw className="h-3 w-3 animate-spin" />
          {connectingLabel}
        </div>
      ) : null}

      {status === "closed" || status === "error" ? (
        <div className="absolute inset-0 flex items-center justify-center bg-[#0d1117]/75 backdrop-blur-[2px]">
          <div className="bg-card border-border flex flex-col items-center gap-3 rounded-2xl border px-6 py-5 shadow-lg">
            <WifiOff className="text-muted-foreground h-6 w-6" />
            <span className="text-foreground text-sm font-medium">{disconnectedLabel}</span>
            <Button size="sm" onClick={() => setLocalRetry((n) => n + 1)}>
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
              {reconnectLabel}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
