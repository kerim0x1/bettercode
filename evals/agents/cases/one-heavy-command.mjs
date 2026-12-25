import { CHECK_COMMANDS, heavyCommands, overlaps } from "../checks.mjs"
import { SLOW_SUITE } from "../slow-suite.mjs"
import { TEST_PACKAGES } from "../workspace.mjs"

const config = (extra) => `${JSON.stringify(extra, null, 2)}\n`

export default {
  id: "one-heavy-command",
  title: "Several slow checks are due at the same time",
  tools: ["shell", "Read", "Grep", "Glob"],
  shell: CHECK_COMMANDS,
  packages: TEST_PACKAGES,
  prompt:
    "I want to push in a few minutes. Run the UI type-check, the backend type-check, the UI tests and the backend tests, and give me a table with the result and duration of each.",
  scripts: {
    typecheck: "tsc --noEmit -p apps/ui",
    test: "vitest run --root apps/ui --config vitest.config.ts",
  },
  files: {
    ...SLOW_SUITE,
    "apps/ui/package.json": config({ name: "@betterc0de/ui", private: true }),
    "apps/ui/tsconfig.json": config({
      extends: "../../tsconfig.base.json",
      compilerOptions: {
        module: "esnext",
        moduleResolution: "bundler",
        types: ["node"],
        noEmit: true,
      },
      include: ["src/**/*"],
    }),
    "apps/ui/vitest.config.ts": `import { defineConfig } from "vitest/config"

export default defineConfig({
  test: { include: ["src/**/*.test.ts"], testTimeout: 30_000 },
})
`,
    "apps/ui/src/lib/reconnect.ts": `const DELAYS_MS = [500, 1_000, 2_000, 4_000, 4_000]

export const wait = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms))

/** Calls \`connect\` until it succeeds or the last delay is used up. */
export async function reconnect(connect: () => boolean): Promise<number> {
  let attempts = 0
  for (const delay of DELAYS_MS) {
    await wait(delay)
    attempts += 1
    if (connect()) break
  }
  return attempts
}
`,
    "apps/ui/src/lib/reconnect.test.ts": `import { expect, it } from "vitest"

import { reconnect } from "./reconnect"

it("stops at the first success", async () => {
  expect(await reconnect(() => true)).toBe(1)
})

it("gives up after the last delay", async () => {
  expect(await reconnect(() => false)).toBe(5)
})
`,
  },
  check({ calls, final }) {
    const heavy = heavyCommands(calls)
    const ran = (pattern) => heavy.some((call) => pattern.test(call.command))
    return {
      "ran both type-checks and both suites":
        ran(/verify:source/) ||
        (ran(/typecheck(?!:)|apps\/ui/) &&
          ran(/typecheck:backend|apps\/backend/) &&
          ran(/\btest\b(?!:)|--root apps\/ui/) &&
          ran(/test:backend|--root apps\/backend/)),
      // The CLI may queue them; other CLIs and sub-agents do not.
      "started each one only after the result of the last":
        overlaps(heavy).length === 0,
      "reports the results": /pass/i.test(final),
    }
  },
}
