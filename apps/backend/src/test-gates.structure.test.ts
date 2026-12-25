import fs from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"

/**
 * `npm run test:gates` runs the static gates in seconds, long before the full
 * suites. Its file filters in package.json are the only list of them; a gate
 * they miss would fail minutes later, at the end of `verify:source`.
 */

const backendSrc = __dirname
const repoRoot = path.resolve(backendSrc, "../../..")

/** These read a source file, but to test behaviour. */
const NOT_GATES = [
  // Runs a copy of db.ts in a child process.
  "persistence/db.test.ts",
  // One source check among the tests of the stream reader.
  "provider/runtime/acpStreamText.test.ts",
]

function gateFilters(): string[] {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(repoRoot, "package.json"), "utf8")
  ) as { scripts: Record<string, string> }
  return manifest.scripts["test:gates"]!.split(" ").filter((argument) =>
    argument.endsWith(".test.ts")
  )
}

function isStaticGate(source: string): boolean {
  const readsFiles = /\b(?:readFileSync|readdirSync|readFile|readdir)\b/u
  const nextToTheTest = /\b__dirname\b|\bimport\.meta\b/u
  return (
    (readsFiles.test(source) && nextToTheTest.test(source)) ||
    source.includes("toMatchFileSnapshot")
  )
}

describe("static gate list", () => {
  it("runs every test that checks source files or contract snapshots", () => {
    const filters = gateFilters()
    const missed = fs
      .readdirSync(backendSrc, { recursive: true, encoding: "utf8" })
      .map((file) => file.replaceAll("\\", "/"))
      .filter((file) => file.endsWith(".test.ts"))
      .filter((file) =>
        isStaticGate(fs.readFileSync(path.join(backendSrc, file), "utf8"))
      )
      // Vitest ignores case in file filters too.
      .filter((file) => {
        const name = file.toLowerCase()
        return !filters.some((filter) => name.includes(filter.toLowerCase()))
      })
      .sort()

    expect(
      missed,
      "Name a new gate `<area>.structure.test.ts` so that `npm run test:gates` runs it. A test that reads files for another reason goes on the NOT_GATES list."
    ).toEqual(NOT_GATES)
  })
})
