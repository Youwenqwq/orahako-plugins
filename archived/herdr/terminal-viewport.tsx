import { Fragment, useEffect, useMemo, useRef, useState } from "react"
import { ArrowDown } from "lucide-react"
import { Button, cn } from "@orahako/ui-primitives"
import { parseAnsiSegments, stripAnsi } from "./ansi"
import type { HerdrPaneReadResult } from "./types"
import { resolveTerminalFontFamily } from "./xterm-view"

const URL_TOKEN_RE = /(https?:\/\/[^\s<>"'`)\]]+)/g

function renderTextWithLinks(text: string): React.ReactNode {
  if (!text.includes("http://") && !text.includes("https://")) return text
  const parts = text.split(URL_TOKEN_RE)
  if (parts.length <= 1) return text
  return parts.map((part, i) =>
    i % 2 === 1 ? (
      <a
        key={i}
        href={part}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(event) => event.stopPropagation()}
        className="underline decoration-sky-400/70 underline-offset-2 hover:text-sky-300"
      >
        {part}
      </a>
    ) : (
      <Fragment key={i}>{part}</Fragment>
    )
  )
}

/** Approximates terminal display columns (CJK wide chars count as 2). */
function estimateMaxDisplayCols(raw: string): number {
  const plain = stripAnsi(raw)
  let maxCols = 40
  for (const line of plain.split("\n")) {
    let cols = 0
    for (let i = 0; i < line.length; i += 1) {
      cols += line.charCodeAt(i) > 0x2e7f ? 2 : 1
    }
    if (cols > maxCols) maxCols = cols
  }
  return maxCols
}

export interface TerminalViewportProps {
  readonly output: HerdrPaneReadResult | null
  readonly paneId: string
  readonly readMode: string
  readonly fontSize: number
  readonly customFontFamily?: string
  readonly autoFitText: boolean
  readonly paneCols?: number
  readonly emptyLabel: string
  readonly scrollToBottomLabel: string
  readonly truncatedLabel?: string
}

export function TerminalViewport({
  output,
  paneId,
  readMode,
  fontSize,
  customFontFamily,
  autoFitText,
  paneCols,
  emptyLabel,
  scrollToBottomLabel,
  truncatedLabel,
}: TerminalViewportProps) {
  const [followBottom, setFollowBottom] = useState(true)
  const [viewportWidth, setViewportWidth] = useState(0)
  const viewportRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    setFollowBottom(true)
  }, [paneId, readMode])

  useEffect(() => {
    const el = viewportRef.current
    if (!el) return
    const update = () => setViewportWidth(el.clientWidth)
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const segments = useMemo(
    () => (output?.text ? parseAnsiSegments(output.text) : []),
    [output?.text]
  )

  const targetCols = useMemo(() => {
    if (typeof paneCols === "number" && paneCols >= 20) return paneCols
    if (!output?.text) return 80
    return Math.min(200, estimateMaxDisplayCols(output.text))
  }, [paneCols, output?.text])

  const computedFontSize = useMemo(() => {
    if (!autoFitText || viewportWidth <= 48) return fontSize
    // Horizontal padding is px-3.5 (28px); monospace char width ratio ~0.61 of fontSize.
    const availablePx = Math.max(80, viewportWidth - 28)
    const ideal = availablePx / (targetCols * 0.61)
    return Number(Math.min(fontSize, Math.max(8.5, ideal)).toFixed(2))
  }, [autoFitText, viewportWidth, targetCols, fontSize])

  useEffect(() => {
    if (followBottom && viewportRef.current) {
      viewportRef.current.scrollTop = viewportRef.current.scrollHeight
    }
  }, [output?.text, output?.revision, paneId, followBottom])

  const handleScroll = (): void => {
    const el = viewportRef.current
    if (!el) return
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight
    setFollowBottom(distanceFromBottom <= 48)
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col bg-[#0d1117]">
      <div
        ref={viewportRef}
        onScroll={handleScroll}
        style={{
          fontSize: `${computedFontSize}px`,
          fontFamily: resolveTerminalFontFamily(customFontFamily),
        }}
        className="min-h-0 flex-1 overflow-auto px-3.5 py-3 font-mono leading-[1.45] text-[#e6edf3] select-text [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {segments.length > 0 ? (
          <pre
            className={cn(
              "m-0 font-mono",
              autoFitText ? "whitespace-pre" : "whitespace-pre-wrap break-words"
            )}
          >
            {segments.map((seg, idx) => (
              <span
                key={idx}
                style={{
                  color: seg.style.fg,
                  backgroundColor: seg.style.bg,
                  fontWeight: seg.style.bold ? 600 : undefined,
                  opacity: seg.style.dim ? 0.65 : undefined,
                  fontStyle: seg.style.italic ? "italic" : undefined,
                  textDecoration:
                    [
                      seg.style.underline ? "underline" : "",
                      seg.style.strikethrough ? "line-through" : "",
                    ]
                      .filter(Boolean)
                      .join(" ") || undefined,
                }}
              >
                {renderTextWithLinks(seg.text)}
              </span>
            ))}
          </pre>
        ) : (
          <span className="text-[#8b949e]">{emptyLabel}</span>
        )}
      </div>

      {output?.truncated && truncatedLabel ? (
        <div className="pointer-events-none absolute top-2 right-3 rounded-md bg-[#161b22]/90 px-2 py-0.5 text-[11px] text-[#8b949e] backdrop-blur-xs">
          {truncatedLabel}
        </div>
      ) : null}

      {!followBottom && segments.length > 0 ? (
        <Button
          size="sm"
          variant="secondary"
          onClick={() => {
            setFollowBottom(true)
            if (viewportRef.current) {
              viewportRef.current.scrollTo({
                top: viewportRef.current.scrollHeight,
                behavior: "smooth",
              })
            }
          }}
          className="absolute right-4 bottom-3 h-7.5 gap-1 rounded-full px-3 text-xs shadow-md"
        >
          <ArrowDown className="h-3.5 w-3.5" />
          {scrollToBottomLabel}
        </Button>
      ) : null}
    </div>
  )
}
