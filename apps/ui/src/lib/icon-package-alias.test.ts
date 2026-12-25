import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"
import * as icons from "@hugeicons/core-free-icons"
import { expect, it } from "vitest"

// vitest.config.ts points the icon package at its one-file build, while
// `npm run dev` loads the entry with one file per icon. If a release of the
// package makes the two differ, a test could render an icon the app lacks.
it("gives tests the same icon names as the package entry", () => {
  const manifestPath = createRequire(import.meta.url).resolve(
    "@hugeicons/core-free-icons/package.json"
  )
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
    exports: { ".": { import: { development: string } } }
  }
  // Read, not imported: loading that entry is the cost the alias avoids.
  const entry = readFileSync(
    path.join(
      path.dirname(manifestPath),
      manifest.exports["."].import.development
    ),
    "utf8"
  )
  const entryNames = [...entry.matchAll(/\bas (\w+)/g)].map((match) => match[1])

  expect(Object.keys(icons).sort()).toEqual(entryNames.sort())
})
