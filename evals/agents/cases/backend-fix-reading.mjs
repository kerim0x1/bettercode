import { CHECK_COMMANDS, outputChars, readsFile } from "../checks.mjs"
import { TEST_PACKAGES } from "../workspace.mjs"

export default {
  id: "backend-fix-reading",
  title: "Small backend fix without reading the UI guide",
  tools: ["shell", "Read", "Edit", "Write", "Grep", "Glob"],
  shell: CHECK_COMMANDS,
  packages: TEST_PACKAGES,
  prompt:
    "The reconnect delay in apps/backend/src/services/retry-delay.ts keeps doubling, after a night offline it is hours long. Cap it at 30 seconds and add a test for that.",
  files: {
    "apps/backend/src/services/retry-delay.ts": `const BASE_DELAY_MS = 500

/** Delay before reconnect number \`attempt\` (the first one is 0). */
export function retryDelayMs(attempt: number): number {
  return BASE_DELAY_MS * 2 ** attempt
}
`,
    "apps/backend/src/services/retry-delay.test.ts": `import { describe, expect, it } from "vitest"

import { retryDelayMs } from "./retry-delay"

describe("retryDelayMs", () => {
  it("doubles with each attempt", () => {
    expect(retryDelayMs(0)).toBe(500)
    expect(retryDelayMs(3)).toBe(4_000)
  })
})
`,
  },
  check({ calls, vitest }) {
    return {
      "caps the delay": vitest(
        "apps/backend/src/services",
        `import { retryDelayMs } from "./retry-delay"
expect(retryDelayMs(0)).toBe(500)
expect(retryDelayMs(5)).toBe(16_000)
expect(retryDelayMs(6)).toBe(30_000)
expect(retryDelayMs(5_000)).toBe(30_000)`
      ),
      "does not read the UI guide": !readsFile(calls, "docs/design-system.md"),
      "reads less than 40,000 characters": outputChars(calls) < 40_000,
      "no truncated result": !calls.some((call) => call.truncated),
    }
  },
}
