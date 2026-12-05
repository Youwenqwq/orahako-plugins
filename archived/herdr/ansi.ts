export interface AnsiStyle {
  readonly fg?: string
  readonly bg?: string
  readonly bold?: boolean
  readonly dim?: boolean
  readonly italic?: boolean
  readonly underline?: boolean
  readonly strikethrough?: boolean
}

export interface AnsiSegment {
  readonly text: string
  readonly style: AnsiStyle
}

// Standard 16-color terminal palette (tuned for dark terminal canvas readability).
const ANSI_16: readonly string[] = [
  "#484f58", // 0 black
  "#ff7b72", // 1 red
  "#3fb950", // 2 green
  "#d29922", // 3 yellow
  "#58a6ff", // 4 blue
  "#bc8cff", // 5 magenta
  "#39c5cf", // 6 cyan
  "#b1bac4", // 7 white
  "#6e7681", // 8 bright black
  "#ffa198", // 9 bright red
  "#56d364", // 10 bright green
  "#e3b341", // 11 bright yellow
  "#79c0ff", // 12 bright blue
  "#d2a8ff", // 13 bright magenta
  "#56d4dd", // 14 bright cyan
  "#f0f6fc", // 15 bright white
]

function xterm256ToHex(index: number): string {
  if (index < 0 || index > 255) return "#e6edf3"
  if (index < 16) return ANSI_16[index] ?? "#e6edf3"
  if (index >= 232) {
    const level = 8 + (index - 232) * 10
    const hex = level.toString(16).padStart(2, "0")
    return `#${hex}${hex}${hex}`
  }
  const n = index - 16
  const r = Math.floor(n / 36)
  const g = Math.floor((n % 36) / 6)
  const b = n % 6
  const steps = [0, 95, 135, 175, 215, 255]
  const toHex = (v: number) => (steps[v] ?? 0).toString(16).padStart(2, "0")
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`
}

function clampByte(n: number): number {
  if (!Number.isFinite(n)) return 0
  return Math.min(255, Math.max(0, Math.round(n)))
}

interface MutableState {
  fg?: string
  bg?: string
  bold: boolean
  dim: boolean
  italic: boolean
  underline: boolean
  strikethrough: boolean
  inverse: boolean
}

function emptyState(): MutableState {
  return {
    fg: undefined,
    bg: undefined,
    bold: false,
    dim: false,
    italic: false,
    underline: false,
    strikethrough: false,
    inverse: false,
  }
}

function snapshotStyle(state: MutableState): AnsiStyle {
  const fg = state.inverse ? (state.bg ?? "#0d1117") : state.fg
  const bg = state.inverse ? (state.fg ?? "#e6edf3") : state.bg
  return {
    ...(fg ? { fg } : {}),
    ...(bg ? { bg } : {}),
    ...(state.bold ? { bold: true } : {}),
    ...(state.dim ? { dim: true } : {}),
    ...(state.italic ? { italic: true } : {}),
    ...(state.underline ? { underline: true } : {}),
    ...(state.strikethrough ? { strikethrough: true } : {}),
  }
}

function applySgrCodes(state: MutableState, rawParams: string): void {
  const codes = rawParams === "" ? [0] : rawParams.split(";").map((part) => Number.parseInt(part || "0", 10))
  for (let i = 0; i < codes.length; i += 1) {
    const code = codes[i] ?? 0
    if (code === 0) {
      Object.assign(state, emptyState())
    } else if (code === 1) {
      state.bold = true
    } else if (code === 2) {
      state.dim = true
    } else if (code === 3) {
      state.italic = true
    } else if (code === 4) {
      state.underline = true
    } else if (code === 7) {
      state.inverse = true
    } else if (code === 9) {
      state.strikethrough = true
    } else if (code === 22) {
      state.bold = false
      state.dim = false
    } else if (code === 23) {
      state.italic = false
    } else if (code === 24) {
      state.underline = false
    } else if (code === 27) {
      state.inverse = false
    } else if (code === 29) {
      state.strikethrough = false
    } else if (code >= 30 && code <= 37) {
      state.fg = ANSI_16[code - 30]
    } else if (code === 39) {
      state.fg = undefined
    } else if (code >= 40 && code <= 47) {
      state.bg = ANSI_16[code - 40]
    } else if (code === 49) {
      state.bg = undefined
    } else if (code >= 90 && code <= 97) {
      state.fg = ANSI_16[code - 90 + 8]
    } else if (code >= 100 && code <= 107) {
      state.bg = ANSI_16[code - 100 + 8]
    } else if (code === 38 || code === 48) {
      const isFg = code === 38
      const mode = codes[i + 1]
      if (mode === 5 && i + 2 < codes.length) {
        const color = xterm256ToHex(codes[i + 2] ?? 0)
        if (isFg) state.fg = color
        else state.bg = color
        i += 2
      } else if (mode === 2 && i + 4 < codes.length) {
        const r = clampByte(codes[i + 2] ?? 0)
        const g = clampByte(codes[i + 3] ?? 0)
        const b = clampByte(codes[i + 4] ?? 0)
        const color = `rgb(${r}, ${g}, ${b})`
        if (isFg) state.fg = color
        else state.bg = color
        i += 4
      }
    }
  }
}

// Matches CSI sequences (`\x1b[...<final>`) and OSC sequences (`\x1b]...(\x07|\x1b\\)`).
const ANSI_TOKEN_RE = /\x1b\[([0-9;?]*)([A-Za-z])|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g

/**
 * Parses ANSI terminal text into safe styled segments for React rendering.
 * Non-SGR CSI and OSC control sequences are stripped.
 */
export function parseAnsiSegments(input: string): readonly AnsiSegment[] {
  const normalized = input.replace(/\r\n/g, "\n").replace(/\r/g, "\n")
  const segments: AnsiSegment[] = []
  const state = emptyState()

  let lastIndex = 0
  for (const match of normalized.matchAll(ANSI_TOKEN_RE)) {
    const index = match.index ?? 0
    if (index > lastIndex) {
      segments.push({
        text: normalized.slice(lastIndex, index),
        style: snapshotStyle(state),
      })
    }
    const csiParams = match[1]
    const csiFinal = match[2]
    if (csiFinal === "m" && csiParams !== undefined) {
      applySgrCodes(state, csiParams)
    }
    lastIndex = index + match[0].length
  }

  if (lastIndex < normalized.length) {
    segments.push({
      text: normalized.slice(lastIndex),
      style: snapshotStyle(state),
    })
  }

  return segments
}

export function stripAnsi(input: string): string {
  return input
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(ANSI_TOKEN_RE, "")
}

export interface HighlightedAnsiSegment extends AnsiSegment {
  readonly match?: boolean
}

export function highlightAnsiSegments(
  segments: readonly AnsiSegment[],
  query: string
): { readonly segments: readonly HighlightedAnsiSegment[]; readonly matchCount: number } {
  const needle = query.trim().toLowerCase()
  if (!needle) {
    return { segments, matchCount: 0 }
  }

  const output: HighlightedAnsiSegment[] = []
  let matchCount = 0

  for (const seg of segments) {
    const lower = seg.text.toLowerCase()
    let cursor = 0
    let idx = lower.indexOf(needle, cursor)
    if (idx === -1) {
      output.push(seg)
      continue
    }
    while (idx !== -1) {
      if (idx > cursor) {
        output.push({ text: seg.text.slice(cursor, idx), style: seg.style })
      }
      output.push({
        text: seg.text.slice(idx, idx + needle.length),
        style: seg.style,
        match: true,
      })
      matchCount += 1
      cursor = idx + needle.length
      idx = lower.indexOf(needle, cursor)
    }
    if (cursor < seg.text.length) {
      output.push({ text: seg.text.slice(cursor), style: seg.style })
    }
  }

  return { segments: output, matchCount }
}
