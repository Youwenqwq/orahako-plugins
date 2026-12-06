import type { DesktopGridCell } from "./store"
import { TASKBAR_HEIGHT, type ViewportSize } from "./window-manager"

export const DESKTOP_PADDING = 12
export const DESKTOP_CELL_WIDTH = 86
export const DESKTOP_CELL_HEIGHT = 90
export const DESKTOP_ICON_WIDTH = 80
export const DESKTOP_ICON_HEIGHT = 82

export interface DesktopGridBounds {
  readonly cols: number
  readonly rows: number
}

export interface DesktopPixelRect {
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
}

function cellKey(cell: DesktopGridCell): string {
  return `${cell.col}:${cell.row}`
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

export function getDesktopGridBounds(viewport: ViewportSize): DesktopGridBounds {
  const usableW = Math.max(DESKTOP_CELL_WIDTH, viewport.width - DESKTOP_PADDING * 2)
  const usableH = Math.max(
    DESKTOP_CELL_HEIGHT,
    viewport.height - TASKBAR_HEIGHT - DESKTOP_PADDING * 2
  )
  return {
    cols: Math.max(1, Math.floor(usableW / DESKTOP_CELL_WIDTH)),
    rows: Math.max(1, Math.floor(usableH / DESKTOP_CELL_HEIGHT)),
  }
}

export function cellToPixel(cell: DesktopGridCell): { readonly x: number; readonly y: number } {
  return {
    x: DESKTOP_PADDING + cell.col * DESKTOP_CELL_WIDTH,
    y: DESKTOP_PADDING + cell.row * DESKTOP_CELL_HEIGHT,
  }
}

export function pixelToCell(
  x: number,
  y: number,
  bounds: DesktopGridBounds
): DesktopGridCell {
  const col = clamp(Math.round((x - DESKTOP_PADDING) / DESKTOP_CELL_WIDTH), 0, bounds.cols - 1)
  const row = clamp(Math.round((y - DESKTOP_PADDING) / DESKTOP_CELL_HEIGHT), 0, bounds.rows - 1)
  return { col, row }
}

/**
 * Find the closest unoccupied cell to `target` in column-major order.
 * Falls back to extending below the grid when all bounded cells are full.
 */
export function findNearestFreeCell(
  target: DesktopGridCell,
  occupied: ReadonlySet<string>,
  bounds: DesktopGridBounds
): DesktopGridCell {
  const clamped: DesktopGridCell = {
    col: clamp(target.col, 0, bounds.cols - 1),
    row: clamp(target.row, 0, bounds.rows - 1),
  }
  if (!occupied.has(cellKey(clamped))) return clamped

  let bestCell: DesktopGridCell | null = null
  let bestDist = Number.POSITIVE_INFINITY

  for (let col = 0; col < bounds.cols; col += 1) {
    for (let row = 0; row < bounds.rows; row += 1) {
      const candidate = { col, row }
      if (occupied.has(cellKey(candidate))) continue
      const dx = col - clamped.col
      const dy = row - clamped.row
      const dist = dx * dx + dy * dy
      if (dist < bestDist) {
        bestDist = dist
        bestCell = candidate
      }
    }
  }

  if (bestCell) return bestCell

  // Overflow column if viewport is smaller than total icon count
  let overflowRow = 0
  while (true) {
    const col = bounds.cols + Math.floor(overflowRow / bounds.rows)
    const row = overflowRow % bounds.rows
    const candidate = { col, row }
    if (!occupied.has(cellKey(candidate))) return candidate
    overflowRow += 1
  }
}

function findFirstFreeColumnCell(
  occupied: ReadonlySet<string>,
  bounds: DesktopGridBounds
): DesktopGridCell {
  for (let col = 0; col < bounds.cols; col += 1) {
    for (let row = 0; row < bounds.rows; row += 1) {
      const candidate = { col, row }
      if (!occupied.has(cellKey(candidate))) return candidate
    }
  }
  return findNearestFreeCell({ col: 0, row: 0 }, occupied, bounds)
}

/**
 * Resolve visible grid coordinates without mutating saved positions for temporarily
 * narrow viewports (icons recover their saved spots once the window widens again).
 */
export function resolveDesktopLayout(
  shortcutIds: readonly string[],
  savedPositions: Readonly<Record<string, DesktopGridCell>> | undefined,
  viewport: ViewportSize
): ReadonlyMap<string, DesktopGridCell> {
  const bounds = getDesktopGridBounds(viewport)
  const resolved = new Map<string, DesktopGridCell>()
  const occupied = new Set<string>()
  const unplaced: string[] = []

  for (const id of shortcutIds) {
    const saved = savedPositions?.[id]
    if (
      saved &&
      Number.isInteger(saved.col) &&
      Number.isInteger(saved.row) &&
      saved.col >= 0 &&
      saved.row >= 0
    ) {
      const target = findNearestFreeCell(saved, occupied, bounds)
      resolved.set(id, target)
      occupied.add(cellKey(target))
    } else {
      unplaced.push(id)
    }
  }

  for (const id of unplaced) {
    const cell = findFirstFreeColumnCell(occupied, bounds)
    resolved.set(id, cell)
    occupied.add(cellKey(cell))
  }

  return resolved
}

export function buildSequentialPositions(
  shortcutIds: readonly string[],
  viewport: ViewportSize
): Record<string, DesktopGridCell> {
  const bounds = getDesktopGridBounds(viewport)
  const positions: Record<string, DesktopGridCell> = {}
  shortcutIds.forEach((id, index) => {
    positions[id] = {
      col: Math.floor(index / bounds.rows),
      row: index % bounds.rows,
    }
  })
  return positions
}

export function moveSelectedIcons(
  movedIds: readonly string[],
  allVisibleIds: readonly string[],
  currentLayout: ReadonlyMap<string, DesktopGridCell>,
  deltaX: number,
  deltaY: number,
  viewport: ViewportSize,
  existingSaved: Readonly<Record<string, DesktopGridCell>> | undefined
): Record<string, DesktopGridCell> {
  const bounds = getDesktopGridBounds(viewport)
  const movedSet = new Set(movedIds)
  const nextPositions: Record<string, DesktopGridCell> = { ...(existingSaved ?? {}) }
  const occupied = new Set<string>()

  // Seed with every visible icon's resolved cell first so unmoved icons keep stable coordinates
  for (const id of allVisibleIds) {
    const cell = currentLayout.get(id)
    if (!cell) continue
    if (!movedSet.has(id)) {
      nextPositions[id] = cell
      occupied.add(cellKey(cell))
    }
  }

  // Compute clamped group delta in grid units so multi-selected icons preserve relative offsets
  const movedCells = movedIds
    .map((id) => ({ id, cell: currentLayout.get(id) }))
    .filter((item): item is { id: string; cell: DesktopGridCell } => Boolean(item.cell))

  if (movedCells.length === 0) return nextPositions

  const rawColDelta = Math.round(deltaX / DESKTOP_CELL_WIDTH)
  const rawRowDelta = Math.round(deltaY / DESKTOP_CELL_HEIGHT)

  let minCol = Number.POSITIVE_INFINITY
  let maxCol = Number.NEGATIVE_INFINITY
  let minRow = Number.POSITIVE_INFINITY
  let maxRow = Number.NEGATIVE_INFINITY
  for (const { cell } of movedCells) {
    minCol = Math.min(minCol, cell.col)
    maxCol = Math.max(maxCol, cell.col)
    minRow = Math.min(minRow, cell.row)
    maxRow = Math.max(maxRow, cell.row)
  }

  const colDelta = clamp(rawColDelta, -minCol, Math.max(-minCol, bounds.cols - 1 - maxCol))
  const rowDelta = clamp(rawRowDelta, -minRow, Math.max(-minRow, bounds.rows - 1 - maxRow))

  for (const { id, cell } of movedCells) {
    const desired: DesktopGridCell = {
      col: cell.col + colDelta,
      row: cell.row + rowDelta,
    }
    const target = findNearestFreeCell(desired, occupied, bounds)
    nextPositions[id] = target
    occupied.add(cellKey(target))
  }

  return nextPositions
}

export function intersectMarquee(
  marquee: DesktopPixelRect,
  layout: ReadonlyMap<string, DesktopGridCell>
): string[] {
  const left = Math.min(marquee.left, marquee.right)
  const right = Math.max(marquee.left, marquee.right)
  const top = Math.min(marquee.top, marquee.bottom)
  const bottom = Math.max(marquee.top, marquee.bottom)

  const hits: string[] = []
  for (const [id, cell] of layout.entries()) {
    const pos = cellToPixel(cell)
    const iconRight = pos.x + DESKTOP_ICON_WIDTH
    const iconBottom = pos.y + DESKTOP_ICON_HEIGHT
    if (pos.x <= right && iconRight >= left && pos.y <= bottom && iconBottom >= top) {
      hits.push(id)
    }
  }
  return hits
}
