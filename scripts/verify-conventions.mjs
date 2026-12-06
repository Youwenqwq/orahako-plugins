import { existsSync } from "node:fs"
import { readdir, readFile } from "node:fs/promises"
import path from "node:path"
import { validatePluginManifest } from "@orahako/sdk"

const ENTRY_CANDIDATES = ["src/index.tsx", "src/index.ts", "index.tsx", "index.ts"]

function stripJavaScriptCommentsPreservingStrings(source) {
  let result = ""
  let quote
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i]
    const next = source[i + 1]
    if (quote) {
      result += ch
      if (ch === "\\" && i + 1 < source.length) {
        result += source[i + 1]
        i += 1
      } else if (ch === quote) {
        quote = undefined
      }
      continue
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch
      result += ch
      continue
    }
    if (ch === "/" && next === "/") {
      i += 2
      while (i < source.length && source[i] !== "\n") i += 1
      result += "\n"
      continue
    }
    if (ch === "/" && next === "*") {
      i += 2
      while (i + 1 < source.length && !(source[i] === "*" && source[i + 1] === "/")) i += 1
      i += 1
      result += " "
      continue
    }
    result += ch
  }
  return result
}

async function collectPluginSourceFiles(directory) {
  const results = []
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist" || entry.name.startsWith(".")) {
      continue
    }
    const full = path.join(directory, entry.name)
    if (entry.isDirectory()) {
      results.push(...(await collectPluginSourceFiles(full)))
    } else if (
      entry.isFile() &&
      /\.(?:[cm]?[jt]sx?)$/.test(entry.name) &&
      !/(?:\.test|\.spec|\.d)\.[^.]+$/.test(entry.name)
    ) {
      results.push(full)
    }
  }
  return results.sort()
}

/**
 * Verify single-source manifest conventions and network disclosure consistency
 * for a list of plugins (`{ id, version, directory }`).
 */
export async function verifyPluginConventions(plugins) {
  const issues = []

  for (const plugin of plugins) {
    const manifestPath = path.join(plugin.directory, "manifest.json")
    const raw = JSON.parse(await readFile(manifestPath, "utf8"))
    const manifest = validatePluginManifest(raw)

    if (raw.customHosts !== undefined && typeof raw.customHosts !== "boolean") {
      issues.push(`${plugin.id}: customHosts in manifest.json must be a boolean`)
    }

    const entryRelative = ENTRY_CANDIDATES.find((candidate) =>
      existsSync(path.join(plugin.directory, candidate))
    )
    if (!entryRelative) {
      issues.push(`${plugin.id}: missing plugin entry file (${ENTRY_CANDIDATES.join(", ")})`)
      continue
    }

    const entryContent = stripJavaScriptCommentsPreservingStrings(
      await readFile(path.join(plugin.directory, entryRelative), "utf8")
    )
    const expectedImport = entryRelative.startsWith("src/") ? "../manifest.json" : "./manifest.json"
    if (
      !entryContent.includes(`"${expectedImport}"`) &&
      !entryContent.includes(`'${expectedImport}'`)
    ) {
      issues.push(
        `${plugin.id}: ${entryRelative} should import "${expectedImport}" as the single source of truth instead of duplicating manifest metadata`
      )
    }

    const sourceFiles = await collectPluginSourceFiles(plugin.directory)
    let usesDirectTransport = false
    for (const file of sourceFiles) {
      const stripped = stripJavaScriptCommentsPreservingStrings(await readFile(file, "utf8"))
      if (/\btransport\s*:\s*["']direct["']/.test(stripped)) {
        usesDirectTransport = true
        break
      }
    }

    const hasCustomHosts = raw.customHosts === true
    const hasFixedHosts = Array.isArray(manifest.hosts) && manifest.hosts.length > 0

    if (usesDirectTransport && !hasCustomHosts && !hasFixedHosts) {
      issues.push(
        `${plugin.id}: source uses transport: "direct" without declaring customHosts: true or hosts in manifest.json`
      )
    }
    if (hasCustomHosts && !usesDirectTransport) {
      issues.push(
        `${plugin.id}: manifest.json declares customHosts: true, but source does not set transport: "direct"`
      )
    }
  }

  return issues
}
