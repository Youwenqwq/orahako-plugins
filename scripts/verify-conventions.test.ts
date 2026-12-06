import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it } from "vitest"
// @ts-expect-error ESM script module without separate declaration file
import { listPlugins } from "./plugins.mjs"
// @ts-expect-error ESM script module without separate declaration file
import { verifyPluginConventions } from "./verify-conventions.mjs"

const temporaryDirs: string[] = []

afterEach(async () => {
  await Promise.all(
    temporaryDirs.splice(0).map((directory) => rm(directory, { recursive: true, force: true }))
  )
})

async function createTempPlugin(manifest: Record<string, unknown>, files: Record<string, string>) {
  const dir = await mkdtemp(path.join(tmpdir(), "orahako-plugin-conv-"))
  temporaryDirs.push(dir)
  await writeFile(
    path.join(dir, "manifest.json"),
    JSON.stringify({
      id: "community.sample",
      name: "Sample",
      version: "1.0.0",
      apiVersion: 1,
      kind: "feature",
      entry: "dist/index.js",
      ...manifest,
    })
  )
  for (const [rel, content] of Object.entries(files)) {
    const target = path.join(dir, rel)
    await mkdir(path.dirname(target), { recursive: true })
    await writeFile(target, content)
  }
  return { id: String(manifest.id ?? "community.sample"), version: "1.0.0", directory: dir }
}

describe("verifyPluginConventions", () => {
  it("verifies all workspace plugins import manifest.json cleanly and disclose direct transport", async () => {
    const plugins = await listPlugins()
    expect(plugins.length).toBeGreaterThan(0)
    const issues = await verifyPluginConventions(plugins)
    expect(issues).toEqual([])
  })

  it("flags transport: direct when neither customHosts nor hosts is declared", async () => {
    const plugin = await createTempPlugin(
      {},
      {
        "src/index.ts": [
          'import manifest from "../manifest.json"',
          "export default { manifest, apply(ctx: any) { return ctx.http.send({ url: 'https://a.example', transport: 'direct' }) } }",
        ].join("\n"),
      }
    )
    const issues = await verifyPluginConventions([plugin])
    expect(issues).toHaveLength(1)
    expect(issues[0]).toContain('transport: "direct"')
  })

  it("passes when customHosts: true pairs with transport: direct and manifest.json import", async () => {
    const plugin = await createTempPlugin(
      { customHosts: true, hosts: ["music.163.com"] },
      {
        "src/index.ts": [
          'import manifest from "../manifest.json"',
          "export default { manifest, apply(ctx: any) { return ctx.http.send({ url: 'https://user.example', transport: 'direct' }) } }",
        ].join("\n"),
      }
    )
    const issues = await verifyPluginConventions([plugin])
    expect(issues).toEqual([])
  })
})
