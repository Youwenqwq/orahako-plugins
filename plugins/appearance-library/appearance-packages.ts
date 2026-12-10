import type { InstalledPluginSummary } from "@orahako/sdk"

export function listAppearancePackages(
  packages: readonly InstalledPluginSummary[],
  kind: "shell" | "theme",
  options: readonly { readonly pluginId: string }[]
): readonly InstalledPluginSummary[] {
  const contributors = new Set(options.map(({ pluginId }) => pluginId))
  return packages.filter(
    ({ manifest }) =>
      manifest.kind === kind ||
      manifest.categories?.includes(kind) ||
      (kind === "theme" &&
        manifest.kind === "feature" &&
        manifest.categories?.includes("appearance")) ||
      contributors.has(manifest.id)
  )
}
