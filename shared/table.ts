export interface TableData {
  headers: string[]
  rows: string[][]
  badges: string[][][]
}

const WS_RE = /\s+/g
const NAMED_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0" }

function decodeEntities(text: string): string {
  return text.replace(/&(#x?[0-9a-fA-F]+|\w+);/g, (match, body: string) => {
    if (body.startsWith("#")) {
      const isHex = body[1] === "x" || body[1] === "X"
      const code = parseInt(body.slice(isHex ? 2 : 1), isHex ? 16 : 10)
      if (Number.isNaN(code)) return match
      try { return String.fromCodePoint(code) } catch { return match }
    }
    return NAMED_ENTITIES[body] ?? match
  })
}

interface Token { type: "start" | "end" | "text"; name?: string; attrs?: Record<string, string>; data?: string }
const TABLE_OPEN_RE = /<table(?=[\s>/]|$)/gi

function extractClassAttr(attrText: string): Record<string, string> {
  const match = /\bclass\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrText)
  return match ? { class: decodeEntities(match[1] ?? match[2] ?? match[3] ?? "") } : {}
}

function isTagNameChar(code: number): boolean {
  return (code >= 97 && code <= 122) || (code >= 65 && code <= 90) || (code >= 48 && code <= 57) || code === 45
}

function tokenize(html: string): Token[] {
  const tokens: Token[] = []
  let lowerHtml: string | null = null
  let i = 0
  let depth = 0
  while (i < html.length) {
    if (depth === 0) {
      TABLE_OPEN_RE.lastIndex = i
      const match = TABLE_OPEN_RE.exec(html)
      if (!match) break
      i = match.index
    }
    const lt = html.indexOf("<", i)
    if (lt === -1) {
      if (depth > 0) {
        const text = decodeEntities(html.slice(i))
        if (text) tokens.push({ type: "text", data: text })
      }
      break
    }
    if (lt > i && depth > 0) {
      const text = decodeEntities(html.slice(i, lt))
      if (text) tokens.push({ type: "text", data: text })
    }
    if (html.startsWith("<!--", lt)) {
      const end = html.indexOf("-->", lt + 4)
      i = end === -1 ? html.length : end + 3
      continue
    }
    if (html.startsWith("<!", lt) || html.startsWith("<?", lt)) {
      const end = html.indexOf(">", lt + 2)
      i = end === -1 ? html.length : end + 1
      continue
    }
    const isEnd = html[lt + 1] === "/"
    let j = lt + (isEnd ? 2 : 1)
    const nameStart = j
    while (j < html.length && isTagNameChar(html.charCodeAt(j))) j++
    const name = html.slice(nameStart, j).toLowerCase()
    let gt = j
    let quote: string | null = null
    while (gt < html.length) {
      const ch = html[gt]!
      if (quote) { if (ch === quote) quote = null }
      else if (ch === '"' || ch === "'") quote = ch
      else if (ch === ">") break
      gt++
    }
    if (!isEnd && (name === "script" || name === "style")) {
      lowerHtml ??= html.toLowerCase()
      const closeIdx = lowerHtml.indexOf(`</${name}`, gt + 1)
      if (closeIdx === -1) break
      const closeEnd = html.indexOf(">", closeIdx + name.length + 2)
      i = closeEnd === -1 ? html.length : closeEnd + 1
      continue
    }
    if (isEnd) {
      if (name === "table" && depth > 0) depth -= 1
      tokens.push({ type: "end", name })
    } else {
      if (name === "table") depth += 1
      tokens.push({ type: "start", name, attrs: name === "span" ? extractClassAttr(html.slice(j, gt)) : {} })
    }
    i = gt + 1
  }
  return tokens
}

class TableExtractor {
  readonly tables: TableData[] = []
  private tableDepth = 0
  private cur: TableData | null = null
  private inHeader = false
  private curRow: string[] | null = null
  private curBadges: string[][] | null = null
  private cellText: string[] | null = null
  private cellBadges: string[] | null = null
  private inBadge = false

  handleStart(name: string, attrs: Record<string, string>): void {
    if (name === "table") {
      this.tableDepth += 1
      if (this.tableDepth === 1) this.cur = { headers: [], rows: [], badges: [] }
      return
    }
    if (this.tableDepth !== 1 || this.cur === null) return
    if (name === "tr") { this.curRow = []; this.curBadges = [] }
    else if (name === "th" || name === "td") { this.cellText = []; this.cellBadges = []; this.inHeader = name === "th" }
    else if (name === "span" && this.cellText !== null && (attrs.class ?? "").includes("m-badge")) this.inBadge = true
  }

  handleData(data: string): void {
    if (this.tableDepth !== 1 || this.cellText === null) return
    if (this.inBadge) this.cellBadges!.push(data)
    else this.cellText.push(data)
  }

  handleEnd(name: string): void {
    if (name === "table") {
      if (this.tableDepth === 1 && this.cur !== null) { this.tables.push(this.cur); this.cur = null }
      this.tableDepth = Math.max(0, this.tableDepth - 1)
      return
    }
    if (this.tableDepth !== 1 || this.cur === null) return
    if (name === "span") this.inBadge = false
    else if ((name === "th" || name === "td") && this.cellText !== null) {
      let text = this.cellText.join("").replace(WS_RE, " ").trim()
      const badges = (this.cellBadges ?? []).map((badge) => badge.replace(WS_RE, " ").trim()).filter(Boolean)
      if (!text && badges.length > 0) text = badges.join(" ")
      if (this.inHeader) this.cur.headers.push(text)
      else if (this.curRow !== null) { this.curRow.push(text); this.curBadges!.push(badges) }
      this.cellText = null
      this.cellBadges = null
    } else if (name === "tr" && this.curRow !== null) {
      if (this.curRow.some(Boolean)) { this.cur.rows.push(this.curRow); this.cur.badges.push(this.curBadges ?? []) }
      this.curRow = null
      this.curBadges = null
    }
  }
}

export function parseTables(html: string): TableData[] {
  const extractor = new TableExtractor()
  for (const token of tokenize(html)) {
    if (token.type === "start") extractor.handleStart(token.name!, token.attrs!)
    else if (token.type === "end") extractor.handleEnd(token.name!)
    else extractor.handleData(token.data!)
  }
  return extractor.tables
}
