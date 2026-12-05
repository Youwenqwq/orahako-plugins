#!/usr/bin/env node
/**
 * Zero-dependency local HTTP + SSE bridge for Herdr's Unix domain socket.
 *
 * Bridges:
 *   GET  /health  -> pings herdr.sock (no auth, no sensitive data)
 *   POST /rpc     -> forwards a single JSON-RPC request to herdr.sock (Bearer auth)
 *   GET  /events  -> subscribes to herdr.sock events and streams them as SSE (Bearer auth)
 *   GET  /stream  -> streams live ANSI pane snapshots whenever output changes (Bearer auth)
 *   WS   /pty     -> real interactive PTY attaching `herdr` for xterm.js (token query auth)
 */
import { spawn } from "node:child_process"
import crypto from "node:crypto"
import fs from "node:fs"
import http from "node:http"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

const BRIDGE_DIR = path.dirname(fileURLToPath(import.meta.url))
const PTY_HELPER_PATH = path.join(BRIDGE_DIR, "pty-helper.py")
const HERDR_BIN = process.env.HERDR_BIN ?? "herdr"
const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"

const BRIDGE_VERSION = "0.1.0"
const HOST = process.env.HERDR_BRIDGE_HOST ?? "127.0.0.1"
const PORT = Number(process.env.HERDR_BRIDGE_PORT ?? 4789)
const HERDR_CONFIG_DIR = path.join(os.homedir(), ".config", "herdr")
const SOCKET_PATH = process.env.HERDR_SOCKET_PATH ?? path.join(HERDR_CONFIG_DIR, "herdr.sock")
const TOKEN_FILE = process.env.HERDR_BRIDGE_TOKEN_FILE ?? path.join(HERDR_CONFIG_DIR, "bridge-token")
const MAX_BODY_BYTES = 1024 * 1024
const RPC_TIMEOUT_MS = 15_000

const DEFAULT_SUBSCRIPTIONS = [
  { type: "workspace.created" },
  { type: "workspace.updated" },
  { type: "workspace.renamed" },
  { type: "workspace.closed" },
  { type: "workspace.focused" },
  { type: "tab.created" },
  { type: "tab.closed" },
  { type: "tab.focused" },
  { type: "tab.renamed" },
  { type: "pane.created" },
  { type: "pane.closed" },
  { type: "pane.updated" },
  { type: "pane.focused" },
  { type: "pane.exited" },
  { type: "pane.agent_detected" },
  { type: "layout.updated" },
]

function loadOrCreateToken() {
  if (process.env.HERDR_BRIDGE_TOKEN?.trim()) {
    return process.env.HERDR_BRIDGE_TOKEN.trim()
  }
  try {
    const existing = fs.readFileSync(TOKEN_FILE, "utf8").trim()
    if (existing.length >= 16) return existing
  } catch {
    // Token file does not exist yet; create one below.
  }
  const generated = crypto.randomBytes(24).toString("base64url")
  fs.mkdirSync(path.dirname(TOKEN_FILE), { recursive: true })
  fs.writeFileSync(TOKEN_FILE, `${generated}\n`, { mode: 0o600 })
  return generated
}

const AUTH_TOKEN = loadOrCreateToken()

const EXTRA_ORIGINS = (process.env.HERDR_BRIDGE_ORIGINS ?? "")
  .split(",")
  .map((item) => item.trim())
  .filter(Boolean)

function isAllowedOrigin(origin) {
  if (!origin) return true
  if (EXTRA_ORIGINS.includes(origin)) return true
  if (origin === "https://orahako.welain.com") return true
  try {
    const parsed = new URL(origin)
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
    )
  } catch {
    return false
  }
}

function setCorsHeaders(req, res) {
  const origin = req.headers.origin
  if (origin && isAllowedOrigin(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin)
    res.setHeader("Vary", "Origin")
  }
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization")
  res.setHeader("Access-Control-Allow-Private-Network", "true")
}

function isValidToken(candidate) {
  if (typeof candidate !== "string" || !candidate.trim()) return false
  const provided = Buffer.from(candidate.trim())
  const expected = Buffer.from(AUTH_TOKEN)
  if (provided.length !== expected.length) return false
  return crypto.timingSafeEqual(provided, expected)
}

function isAuthorized(req) {
  const header = req.headers.authorization
  if (typeof header !== "string" || !header.startsWith("Bearer ")) return false
  return isValidToken(header.slice("Bearer ".length))
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  })
  res.end(body)
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let total = 0
    req.on("data", (chunk) => {
      total += chunk.length
      if (total > MAX_BODY_BYTES) {
        reject(new Error("Request body too large"))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on("end", () => {
      try {
        const text = Buffer.concat(chunks).toString("utf8")
        resolve(text ? JSON.parse(text) : {})
      } catch {
        reject(new Error("Invalid JSON body"))
      }
    })
    req.on("error", reject)
  })
}

function callHerdrSocket(method, params = {}, id = crypto.randomUUID()) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(SOCKET_PATH)
    let buffer = ""
    let settled = false

    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      socket.destroy()
      reject(new Error(`Herdr socket timed out after ${RPC_TIMEOUT_MS}ms`))
    }, RPC_TIMEOUT_MS)

    const finish = (err, value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      socket.destroy()
      if (err) reject(err)
      else resolve(value)
    }

    socket.on("connect", () => {
      const payload = JSON.stringify({ id, method, params })
      socket.write(`${payload}\n`)
    })

    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8")
      const newline = buffer.indexOf("\n")
      if (newline === -1) return
      const line = buffer.slice(0, newline).trim()
      try {
        finish(null, JSON.parse(line))
      } catch {
        finish(new Error(`Invalid JSON from herdr.sock: ${line.slice(0, 120)}`))
      }
    })

    socket.on("error", (err) => {
      finish(new Error(`Cannot connect to ${SOCKET_PATH}: ${err.message}`))
    })

    socket.on("close", () => {
      if (!settled) {
        finish(new Error("Herdr socket closed before returning a response"))
      }
    })
  })
}

function handleEventsStream(req, res) {
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
  })
  res.write(`event: ready\ndata: ${JSON.stringify({ bridgeVersion: BRIDGE_VERSION })}\n\n`)

  const socket = net.createConnection(SOCKET_PATH)
  let buffer = ""
  let closed = false

  const keepalive = setInterval(() => {
    if (!closed) res.write(": keepalive\n\n")
  }, 20_000)

  const cleanup = () => {
    if (closed) return
    closed = true
    clearInterval(keepalive)
    socket.destroy()
    if (!res.writableEnded) res.end()
  }

  req.on("close", cleanup)
  res.on("close", cleanup)

  socket.on("connect", () => {
    const subscribeReq = {
      id: `sub-${crypto.randomUUID()}`,
      method: "events.subscribe",
      params: { subscriptions: DEFAULT_SUBSCRIPTIONS },
    }
    socket.write(`${JSON.stringify(subscribeReq)}\n`)
  })

  socket.on("data", (chunk) => {
    if (closed) return
    buffer += chunk.toString("utf8")
    let idx = buffer.indexOf("\n")
    while (idx !== -1) {
      const line = buffer.slice(0, idx).trim()
      buffer = buffer.slice(idx + 1)
      if (line) {
        res.write(`event: herdr\ndata: ${line}\n\n`)
      }
      idx = buffer.indexOf("\n")
    }
  })

  socket.on("error", (err) => {
    if (!closed) {
      res.write(`event: error\ndata: ${JSON.stringify({ message: err.message })}\n\n`)
    }
    cleanup()
  })

  socket.on("close", cleanup)
}

function handlePaneStream(req, res, url) {
  const rawList = url.searchParams.get("panes") ?? url.searchParams.get("pane") ?? ""
  const paneIds = Array.from(
    new Set(
      rawList
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean)
    )
  )
  if (paneIds.length === 0) {
    sendJson(res, 400, {
      error: { code: "invalid_request", message: "Missing pane or panes query param" },
    })
    return
  }

  const rawSource = url.searchParams.get("source")
  const source =
    rawSource === "visible" || rawSource === "recent" || rawSource === "recent_unwrapped"
      ? rawSource
      : "visible"
  const rawLines = Number.parseInt(url.searchParams.get("lines") ?? "200", 10)
  const lines = Number.isFinite(rawLines) ? Math.min(1000, Math.max(40, rawLines)) : 200
  const rawInterval = Number.parseInt(url.searchParams.get("interval") ?? "150", 10)
  const intervalMs = Number.isFinite(rawInterval) ? Math.min(2000, Math.max(80, rawInterval)) : 150

  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
  })
  res.write(`event: ready\ndata: ${JSON.stringify({ panes: paneIds, source, intervalMs })}\n\n`)

  let closed = false
  let inFlight = false
  const lastState = new Map()
  let timer = null

  const keepalive = setInterval(() => {
    if (!closed) res.write(": keepalive\n\n")
  }, 15_000)

  const cleanup = () => {
    if (closed) return
    closed = true
    clearInterval(keepalive)
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
    if (!res.writableEnded) res.end()
  }

  req.on("close", cleanup)
  res.on("close", cleanup)

  const tick = async () => {
    if (closed || inFlight) return
    inFlight = true
    try {
      await Promise.all(
        paneIds.map(async (paneId) => {
          if (closed) return
          const params =
            source === "visible"
              ? { pane_id: paneId, source, format: "ansi", strip_ansi: false }
              : { pane_id: paneId, source, format: "ansi", strip_ansi: false, lines }
          try {
            const envelope = await callHerdrSocket("pane.read", params)
            if (closed) return
            const read = envelope?.result?.read
            if (!read) return
            const prev = lastState.get(paneId)
            if (!prev || read.text !== prev.text || read.revision !== prev.revision) {
              lastState.set(paneId, { text: read.text, revision: read.revision })
              res.write(`event: frame\ndata: ${JSON.stringify(read)}\n\n`)
            }
          } catch {
            // Individual pane may have closed; ignore and let session.snapshot reconcile.
          }
        })
      )
    } finally {
      inFlight = false
      if (!closed) {
        timer = setTimeout(() => {
          timer = null
          void tick()
        }, intervalMs)
      }
    }
  }

  void tick()
}

const server = http.createServer(async (req, res) => {
  const origin = req.headers.origin
  if (origin && !isAllowedOrigin(origin)) {
    sendJson(res, 403, { error: { code: "forbidden_origin", message: `Origin not allowed: ${origin}` } })
    return
  }

  setCorsHeaders(req, res)

  if (req.method === "OPTIONS") {
    res.writeHead(204)
    res.end()
    return
  }

  const url = new URL(req.url ?? "/", `http://${HOST}:${PORT}`)

  if (req.method === "GET" && url.pathname === "/health") {
    try {
      const pong = await callHerdrSocket("ping", {})
      sendJson(res, 200, {
        ok: true,
        bridgeVersion: BRIDGE_VERSION,
        herdrVersion: pong?.result?.version ?? null,
        protocol: pong?.result?.protocol ?? null,
      })
    } catch (err) {
      sendJson(res, 503, {
        ok: false,
        bridgeVersion: BRIDGE_VERSION,
        error: err instanceof Error ? err.message : String(err),
      })
    }
    return
  }

  if (!isAuthorized(req)) {
    sendJson(res, 401, { error: { code: "unauthorized", message: "Missing or invalid Bearer token" } })
    return
  }

  if (req.method === "POST" && url.pathname === "/rpc") {
    let body
    try {
      body = await readJsonBody(req)
    } catch (err) {
      sendJson(res, 400, {
        error: { code: "invalid_json", message: err instanceof Error ? err.message : "Invalid JSON" },
      })
      return
    }

    if (typeof body?.method !== "string" || !body.method.trim()) {
      sendJson(res, 400, { error: { code: "invalid_request", message: "Missing RPC method" } })
      return
    }

    try {
      const response = await callHerdrSocket(
        body.method,
        body.params && typeof body.params === "object" ? body.params : {},
        typeof body.id === "string" ? body.id : undefined
      )
      sendJson(res, 200, response)
    } catch (err) {
      sendJson(res, 502, {
        error: {
          code: "socket_error",
          message: err instanceof Error ? err.message : String(err),
        },
      })
    }
    return
  }

  if (req.method === "GET" && url.pathname === "/events") {
    handleEventsStream(req, res)
    return
  }

  if (req.method === "GET" && url.pathname === "/stream") {
    handlePaneStream(req, res, url)
    return
  }

  sendJson(res, 404, { error: { code: "not_found", message: "Route not found" } })
})

function sendWsFrame(socket, opcode, payload = Buffer.alloc(0)) {
  if (socket.destroyed || !socket.writable) return
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(payload)
  const len = data.length
  let header
  if (len < 126) {
    header = Buffer.allocUnsafe(2)
    header[0] = 0x80 | (opcode & 0x0f)
    header[1] = len
  } else if (len < 65536) {
    header = Buffer.allocUnsafe(4)
    header[0] = 0x80 | (opcode & 0x0f)
    header[1] = 126
    header.writeUInt16BE(len, 2)
  } else {
    header = Buffer.allocUnsafe(10)
    header[0] = 0x80 | (opcode & 0x0f)
    header[1] = 127
    header.writeBigUInt64BE(BigInt(len), 2)
  }
  socket.write(Buffer.concat([header, data]))
}

function createWsFrameParser(onFrame) {
  let buf = Buffer.alloc(0)
  return (chunk) => {
    buf = buf.length === 0 ? chunk : Buffer.concat([buf, chunk])
    while (buf.length >= 2) {
      const first = buf[0]
      const second = buf[1]
      const opcode = first & 0x0f
      const masked = (second & 0x80) !== 0
      let payloadLen = second & 0x7f
      let offset = 2
      if (payloadLen === 126) {
        if (buf.length < 4) return
        payloadLen = buf.readUInt16BE(2)
        offset = 4
      } else if (payloadLen === 127) {
        if (buf.length < 10) return
        const bigLen = buf.readBigUInt64BE(2)
        if (bigLen > BigInt(MAX_BODY_BYTES)) {
          buf = Buffer.alloc(0)
          onFrame(0x8, Buffer.alloc(0))
          return
        }
        payloadLen = Number(bigLen)
        offset = 10
      }
      const maskLen = masked ? 4 : 0
      const frameLen = offset + maskLen + payloadLen
      if (buf.length < frameLen) return
      const payload = Buffer.allocUnsafe(payloadLen)
      if (masked) {
        const mask = buf.subarray(offset, offset + 4)
        const raw = buf.subarray(offset + 4, frameLen)
        for (let i = 0; i < payloadLen; i += 1) {
          payload[i] = raw[i] ^ mask[i & 3]
        }
      } else {
        buf.copy(payload, 0, offset, frameLen)
      }
      buf = buf.subarray(frameLen)
      onFrame(opcode, payload)
    }
  }
}

server.on("upgrade", (req, socket, head) => {
  const origin = req.headers.origin
  if (origin && !isAllowedOrigin(origin)) {
    socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n")
    socket.destroy()
    return
  }

  const url = new URL(req.url ?? "/", `http://${HOST}:${PORT}`)
  if (url.pathname !== "/pty") {
    socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n")
    socket.destroy()
    return
  }

  const token = url.searchParams.get("token") ?? ""
  if (!isAuthorized(req) && !isValidToken(token)) {
    socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n")
    socket.destroy()
    return
  }

  const wsKey = req.headers["sec-websocket-key"]
  if (typeof wsKey !== "string" || !wsKey) {
    socket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n")
    socket.destroy()
    return
  }

  const accept = crypto.createHash("sha1").update(wsKey + WS_GUID).digest("base64")
  socket.write(
    [
      "HTTP/1.1 101 Switching Protocols",
      "Upgrade: websocket",
      "Connection: Upgrade",
      `Sec-WebSocket-Accept: ${accept}`,
      "",
      "",
    ].join("\r\n")
  )

  const cols = Math.min(500, Math.max(20, Number.parseInt(url.searchParams.get("cols") ?? "120", 10) || 120))
  const rows = Math.min(300, Math.max(8, Number.parseInt(url.searchParams.get("rows") ?? "36", 10) || 36))
  const session = url.searchParams.get("session")?.trim() ?? ""
  const attachAgent = url.searchParams.get("agent")?.trim() ?? ""
  const takeover = url.searchParams.get("takeover") === "1" || url.searchParams.get("takeover") === "true"

  const helperArgs = [
    PTY_HELPER_PATH,
    "--cols",
    String(cols),
    "--rows",
    String(rows),
    "--herdr-bin",
    HERDR_BIN,
  ]
  if (attachAgent) {
    helperArgs.push("--attach-agent", attachAgent)
    if (takeover) helperArgs.push("--takeover")
  } else if (session) {
    helperArgs.push("--session", session)
  }

  const ptyChild = spawn("python3", helperArgs, {
    stdio: ["pipe", "pipe", "pipe"],
    env: process.env,
  })

  let closed = false
  const keepalive = setInterval(() => {
    if (!closed) sendWsFrame(socket, 0x9)
  }, 20_000)

  const cleanup = () => {
    if (closed) return
    closed = true
    clearInterval(keepalive)
    if (!ptyChild.killed) {
      try {
        ptyChild.stdin.end()
      } catch {
        // ignore
      }
      ptyChild.kill("SIGTERM")
    }
    if (!socket.destroyed) {
      try {
        sendWsFrame(socket, 0x8)
      } catch {
        // ignore
      }
      socket.destroy()
    }
  }

  ptyChild.stdout.on("data", (chunk) => {
    if (!closed) sendWsFrame(socket, 0x2, chunk)
  })

  ptyChild.stderr.on("data", (chunk) => {
    if (!closed) sendWsFrame(socket, 0x2, chunk)
  })

  ptyChild.on("exit", cleanup)
  ptyChild.on("error", cleanup)

  const parseFrames = createWsFrameParser((opcode, payload) => {
    if (closed) return
    if (opcode === 0x8) {
      cleanup()
      return
    }
    if (opcode === 0x9) {
      sendWsFrame(socket, 0xa, payload)
      return
    }
    if (opcode === 0x1 || opcode === 0x2) {
      try {
        const msg = JSON.parse(payload.toString("utf8"))
        if (msg?.type === "input" && typeof msg.data === "string") {
          const encoded = Buffer.from(msg.data, "utf8").toString("base64")
          ptyChild.stdin.write(`${JSON.stringify({ type: "input", data: encoded })}\n`)
        } else if (
          msg?.type === "resize" &&
          typeof msg.cols === "number" &&
          typeof msg.rows === "number"
        ) {
          ptyChild.stdin.write(
            `${JSON.stringify({ type: "resize", cols: msg.cols, rows: msg.rows })}\n`
          )
        }
      } catch {
        // Ignore malformed control messages.
      }
    }
  })

  socket.on("data", parseFrames)
  socket.on("close", cleanup)
  socket.on("error", cleanup)
  if (head.length > 0) parseFrames(head)
})

server.listen(PORT, HOST, () => {
  console.log(`[herdr-bridge v${BRIDGE_VERSION}] listening on http://${HOST}:${PORT}`)
  console.log(`[herdr-bridge] socket: ${SOCKET_PATH}`)
  console.log(`[herdr-bridge] token:  ${AUTH_TOKEN}`)
  console.log(`[herdr-bridge] token file: ${TOKEN_FILE}`)
})
