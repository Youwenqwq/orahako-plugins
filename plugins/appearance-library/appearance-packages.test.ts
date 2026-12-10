import type { InstalledPluginSummary, PluginManifest } from "@orahako/sdk"
import { expect, it } from "vitest"
import { listAppearancePackages } from "./appearance-packages"

function installed(
  id: string,
  kind: PluginManifest["kind"],
  categories?: string[]
): InstalledPluginSummary {
  return {
    manifest: {
      id,
      kind,
      categories,
      apiVersion: 1,
      name: id,
      version: "1.0.0",
      entry: "dist/index.js",
    },
    installedAt: 0,
    fileCount: 2,
    byteSize: 100,
  }
}

it("includes downloaded skin packages and both contributions from a combined shell and theme", () => {
  const yuna = installed("community.theme.yuna", "theme")
  const miuix = installed("community.shell.miuix", "shell", ["appearance"])
  const stylePlugin = installed("example.styling", "feature", ["appearance"])
  const unrelated = installed("example.grades", "feature")
  const packages = [yuna, miuix, stylePlugin, unrelated]

  expect(
    listAppearancePackages(packages, "theme", [
      { pluginId: miuix.manifest.id },
      { pluginId: miuix.manifest.id },
      { pluginId: "builtin.theme" },
    ])
  ).toEqual([yuna, miuix, stylePlugin])
  expect(listAppearancePackages(packages, "shell", [])).toEqual([miuix])
})
