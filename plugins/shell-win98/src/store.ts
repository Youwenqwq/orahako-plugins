import { defineStore } from "@orahako/sdk"

export type Win98WallpaperId = "teal" | "clouds" | "grid" | "ocean" | "forest"

export type Win98SchemeId = "standard" | "rainy" | "rose" | "spruce" | "plum"

export interface DesktopGridCell {
  readonly col: number
  readonly row: number
}

export interface Win98StoreState {
  readonly wallpaper: Win98WallpaperId
  readonly scheme: Win98SchemeId
  readonly explorerView: "icons" | "list"
  readonly pinnedShortcutIds: readonly string[]
  readonly hiddenShortcutIds: readonly string[]
  readonly iconPositions: Readonly<Record<string, DesktopGridCell>>
}

function uniqueIds(ids: readonly string[]): string[] {
  return Array.from(new Set(ids))
}

export const win98Store = defineStore({
  init: (): Win98StoreState => ({
    wallpaper: "teal",
    scheme: "standard",
    explorerView: "icons",
    pinnedShortcutIds: [],
    hiddenShortcutIds: [],
    iconPositions: {},
  }),
  persist: {
    key: "desktop",
    mode: "local",
    version: 1,
  },
  actions: {
    setWallpaper(ctx, wallpaper: Win98WallpaperId) {
      ctx.set((prev) => ({ ...prev, wallpaper }))
    },
    setScheme(ctx, scheme: Win98SchemeId) {
      ctx.set((prev) => ({ ...prev, scheme }))
    },
    setExplorerView(ctx, explorerView: "icons" | "list") {
      ctx.set((prev) => ({ ...prev, explorerView }))
    },
    setIconPositions(ctx, iconPositions: Readonly<Record<string, DesktopGridCell>>) {
      ctx.set((prev) => ({ ...prev, iconPositions }))
    },
    addDesktopShortcut(ctx, shortcutId: string) {
      ctx.set((prev) => ({
        ...prev,
        hiddenShortcutIds: (prev.hiddenShortcutIds ?? []).filter((id) => id !== shortcutId),
        pinnedShortcutIds: uniqueIds([...(prev.pinnedShortcutIds ?? []), shortcutId]),
      }))
    },
    removeDesktopShortcuts(ctx, shortcutIds: readonly string[]) {
      if (shortcutIds.length === 0) return
      const removeSet = new Set(shortcutIds)
      ctx.set((prev) => {
        const nextPositions: Record<string, DesktopGridCell> = {}
        for (const [id, cell] of Object.entries(prev.iconPositions ?? {})) {
          if (!removeSet.has(id)) {
            nextPositions[id] = cell
          }
        }
        return {
          ...prev,
          pinnedShortcutIds: (prev.pinnedShortcutIds ?? []).filter((id) => !removeSet.has(id)),
          hiddenShortcutIds: uniqueIds([...(prev.hiddenShortcutIds ?? []), ...shortcutIds]),
          iconPositions: nextPositions,
        }
      })
    },
    resetDesktopIcons(ctx) {
      ctx.set((prev) => ({
        ...prev,
        pinnedShortcutIds: [],
        hiddenShortcutIds: [],
        iconPositions: {},
      }))
    },
  },
})

export type Win98StoreInstance = ReturnType<typeof win98Store.create>
