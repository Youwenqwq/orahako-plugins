import { describe, expect, it } from "vitest"
import { highlightAnsiSegments, parseAnsiSegments, stripAnsi } from "./ansi"

describe("ansi utilities", () => {
  it("parses standard SGR styles, 256-color, and 24-bit RGB sequences", () => {
    const input =
      "plain \x1b[1;38;5;12mblue-bold\x1b[0m \x1b[4;38;2;10;20;30mrgb-ul\x1b[0m\r\nnext"
    const segments = parseAnsiSegments(input)

    expect(segments).toEqual([
      { text: "plain ", style: {} },
      { text: "blue-bold", style: { bold: true, fg: "#79c0ff" } },
      { text: " ", style: {} },
      { text: "rgb-ul", style: { underline: true, fg: "rgb(10, 20, 30)" } },
      { text: "\nnext", style: {} },
    ])
  })

  it("strips non-SGR CSI and OSC sequences safely", () => {
    const input = "\x1b]0;Window Title\x07\x1b[2Khello\x1b[?25h world"
    const segments = parseAnsiSegments(input)
    expect(segments.map((s) => s.text).join("")).toBe("hello world")
    expect(stripAnsi(input)).toBe("hello world")
  })

  it("highlights case-insensitive search matches across segments", () => {
    const segments = parseAnsiSegments("Error: \x1b[31merror\x1b[0m happened")
    const highlighted = highlightAnsiSegments(segments, "error")
    expect(highlighted.matchCount).toBe(2)
    expect(highlighted.segments.filter((seg) => seg.match).map((seg) => seg.text)).toEqual([
      "Error",
      "error",
    ])
  })
})
