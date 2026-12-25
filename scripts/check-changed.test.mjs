import assert from "node:assert/strict"
import test from "node:test"

import { affectedTests } from "./check-changed.mjs"

function reached(changed, sources) {
  const files = [...new Set([...Object.keys(sources), ...changed])]
  return affectedTests(changed, files, (file) => sources[file] ?? "")
}

test("follows imports to the tests, nearest first", () => {
  const sources = {
    "apps/ui/src/lib/store.ts": "",
    "apps/ui/src/lib/store.test.ts": 'import { a } from "./store"',
    "apps/ui/src/hooks/index.ts": 'export * from "@/lib/store"',
    "apps/ui/src/app.tsx": 'const hooks = await import("./hooks")',
    "apps/ui/src/app.test.tsx": 'vi.mock("@/app", () => ({}))',
    "apps/ui/src/other.test.ts": 'import { b } from "./other"',
  }
  assert.deepEqual(reached(["apps/ui/src/lib/store.ts"], sources), [
    ["apps/ui/src/lib/store.test.ts", 1],
    ["apps/ui/src/app.test.tsx", 3],
  ])
})

test("ignores imports that are only types", () => {
  const sources = {
    "apps/ui/src/a.ts": "",
    "apps/ui/src/a.test.ts": 'import type { A } from "./a"',
  }
  assert.deepEqual(reached(["apps/ui/src/a.ts"], sources), [])
})

test("finds the importers of a deleted file", () => {
  const sources = { "apps/backend/src/x.test.ts": 'import { gone } from "./gone.js"' }
  assert.deepEqual(reached(["apps/backend/src/gone.ts"], sources), [["apps/backend/src/x.test.ts", 1]])
})

test("reaches the apps from the shared schema", () => {
  const sources = {
    "packages/schema/src/kinds.ts": "",
    "packages/schema/src/index.ts": 'export * from "./kinds"',
    "apps/mobile/src/a.test.ts": 'import { kind } from "@betterc0de/schema"',
    "apps/backend/src/b.test.ts": 'import { kind } from "@betterc0de/schema/kinds"',
  }
  assert.deepEqual(reached(["packages/schema/src/kinds.ts"], sources), [
    ["apps/backend/src/b.test.ts", 1],
    ["apps/mobile/src/a.test.ts", 2],
  ])
})

test("follows workers, asset queries and the original of a mock", () => {
  const sources = {
    "apps/ui/src/speech.worker.ts": 'import url from "./sound.ts?worker&url"',
    "apps/ui/src/sound.ts": "",
    "apps/ui/src/speech.ts": 'new Worker(new URL("./speech.worker.ts", import.meta.url))',
    "apps/ui/src/speech.test.ts": 'jest.requireActual("./speech")',
  }
  assert.deepEqual(reached(["apps/ui/src/sound.ts"], sources), [["apps/ui/src/speech.test.ts", 3]])
})

test("counts the files a test names as text", () => {
  const sources = {
    "apps/shell/shared/report.cjs": "",
    "docs/remote-access.md": "",
    "scripts/report.test.mjs": 'createRequire(import.meta.url)("../apps/shell/shared/report.cjs")',
    "scripts/docs.test.mjs": 'readFileSync(path.join(root, "docs", "remote-access.md"))',
  }
  assert.deepEqual(reached(["apps/shell/shared/report.cjs"], sources), [["scripts/report.test.mjs", 1]])
  assert.deepEqual(reached(["docs/remote-access.md"], sources), [["scripts/docs.test.mjs", 1]])
})

test("puts a changed test and one that scans the folder first", () => {
  const sources = {
    "apps/ui/src/lib/a.ts": "",
    "apps/ui/src/lib/a.test.ts": 'import { a } from "./a"',
    "apps/ui/src/lib/names.test.ts": 'readdirSync(join(import.meta.dirname, ".."), { recursive: true })',
    "apps/ui/src/lib/temp.test.ts": 'readdirSync(join(tmpdir(), ".."))',
    "apps/ui/src/lib/edited.test.ts": "",
  }
  assert.deepEqual(reached(["apps/ui/src/lib/a.ts", "apps/ui/src/lib/edited.test.ts"], sources), [
    ["apps/ui/src/lib/edited.test.ts", 0],
    ["apps/ui/src/lib/names.test.ts", 0],
    ["apps/ui/src/lib/a.test.ts", 1],
  ])
})
