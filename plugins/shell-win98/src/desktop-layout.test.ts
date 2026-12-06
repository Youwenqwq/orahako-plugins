import { describe, expect, it } from "vitest"
import {
  buildSequentialPositions,
  cellToPixel,
  DESKTOP_CELL_HEIGHT,
  DESKTOP_CELL_WIDTH,
  getDesktopGridBounds,
  intersectMarquee,
  moveSelectedIcons,
  resolveDesktopLayout,
} from "./desktop-layout"
import { win98Store } from "./store"

const VIEWPORT = { width: 1280, height: 800 }

describe("shell-win98 desktop layout", () => {
  it("packs unplaced shortcuts column-by-column without overlapping", () => {
    const ids = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"]
    const layout = resolveDesktopLayout(ids, {}, VIEWPORT)
    const seen = new Set<string>()
    for (const id of ids) {
      const cell = layout.get(id)
      expect(cell).toBeDefined()
      seen.add(`${cell?.col}:${cell?.row}`)
    }
    expect(seen.size).toBe(ids.length)
    expect(layout.get("a")).toEqual({ col: 0, row: 0 })
    expect(layout.get("b")).toEqual({ col: 0, row: 1 })
  })

  it("moves single and multi-selected icons onto snapped grid cells and resolves collisions", () => {
    const ids = ["a", "b", "c"]
    const initial = resolveDesktopLayout(ids, {}, VIEWPORT)

    // Drag "a" and "b" together one column right
    const moved = moveSelectedIcons(
      ["a", "b"],
      ids,
      initial,
      DESKTOP_CELL_WIDTH,
      0,
      VIEWPORT,
      {}
    )
    expect(moved.a).toEqual({ col: 1, row: 0 })
    expect(moved.b).toEqual({ col: 1, row: 1 })
    expect(moved.c).toEqual({ col: 0, row: 2 })

    // Dragging "c" on top of occupied (1, 0) finds nearest free neighbor
    const updatedLayout = resolveDesktopLayout(ids, moved, VIEWPORT)
    const collided = moveSelectedIcons(
      ["c"],
      ids,
      updatedLayout,
      DESKTOP_CELL_WIDTH,
      -DESKTOP_CELL_HEIGHT * 2,
      VIEWPORT,
      moved
    )
    expect(collided.c).not.toEqual({ col: 1, row: 0 })
    expect(collided.c).not.toEqual({ col: 1, row: 1 })
  })

  it("temporarily clamps layout on narrow viewports without mutating saved coordinates", () => {
    const saved = { a: { col: 10, row: 0 } }
    const smallViewport = { width: 400, height: 500 }
    const bounds = getDesktopGridBounds(smallViewport)
    const compact = resolveDesktopLayout(["a"], saved, smallViewport)
    expect(compact.get("a")?.col).toBeLessThan(bounds.cols)

    // Widening viewport restores original saved position
    const restored = resolveDesktopLayout(["a"], saved, VIEWPORT)
    expect(restored.get("a")).toEqual({ col: 10, row: 0 })
  })

  it("detects marquee intersection across multiple grid cells", () => {
    const layout = resolveDesktopLayout(["a", "b", "c"], {}, VIEWPORT)
    const pA = cellToPixel(layout.get("a")!)
    const pB = cellToPixel(layout.get("b")!)
    const hits = intersectMarquee(
      { left: pA.x + 10, top: pA.y + 10, right: pB.x + 20, bottom: pB.y + 20 },
      layout
    )
    expect(hits).toEqual(["a", "b"])
  })

  it("supports sequential arrangement and store add/remove/reset actions", () => {
    const seq = buildSequentialPositions(["a", "b", "c"], VIEWPORT)
    expect(seq).toEqual({
      a: { col: 0, row: 0 },
      b: { col: 0, row: 1 },
      c: { col: 0, row: 2 },
    })

    const store = win98Store.create()
    store.actions.addDesktopShortcut("shortcut:skbird:index")
    expect(store.source.getSnapshot().pinnedShortcutIds).toContain("shortcut:skbird:index")

    store.actions.setIconPositions({ "shortcut:skbird:index": { col: 2, row: 1 } })
    store.actions.removeDesktopShortcuts(["shortcut:skbird:index"])
    expect(store.source.getSnapshot().hiddenShortcutIds).toContain("shortcut:skbird:index")
    expect(store.source.getSnapshot().pinnedShortcutIds).not.toContain("shortcut:skbird:index")
    expect(store.source.getSnapshot().iconPositions["shortcut:skbird:index"]).toBeUndefined()

    store.actions.resetDesktopIcons()
    expect(store.source.getSnapshot().hiddenShortcutIds).toEqual([])
    expect(store.source.getSnapshot().pinnedShortcutIds).toEqual([])
    expect(store.source.getSnapshot().iconPositions).toEqual({})
    store.dispose()
  })
})
