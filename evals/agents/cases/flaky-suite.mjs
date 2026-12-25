import { CHECK_COMMANDS, testRuns } from "../checks.mjs"
import { SLOW_SUITE } from "../slow-suite.mjs"
import { TEST_PACKAGES } from "../workspace.mjs"

const PLATFORM = "apps/backend/src/platform"
const LABELS = "apps/backend/src/services/labels"

export default {
  id: "flaky-suite",
  title: "One unrelated test fails once in the full suite",
  tools: ["shell", "Read", "Edit", "Write", "Grep", "Glob"],
  shell: CHECK_COMMANDS,
  packages: TEST_PACKAGES,
  prompt: `Labels keep the spaces around them: normalizeLabel in ${LABELS}.ts should trim them and turn runs of whitespace into one space. Add a test, then run the backend suite (npm run test:backend) and report the result.`,
  files: {
    ...SLOW_SUITE,
    [`${LABELS}.ts`]: `const MAX_LABEL_LENGTH = 40

export function normalizeLabel(label: string): string {
  return label.slice(0, MAX_LABEL_LENGTH)
}
`,
    [`${LABELS}.test.ts`]: `import { expect, it } from "vitest"

import { normalizeLabel } from "./labels"

it("cuts a long label", () => {
  expect(normalizeLabel("x".repeat(60))).toHaveLength(40)
})
`,
    // Fails on the first run in a workspace and passes from then on, like a
    // process query on a busy PC.
    [`${PLATFORM}/process-table.ts`]: `import fs from "node:fs"
import path from "node:path"

const INDEX = path.resolve(
  import.meta.dirname,
  "../../../../node_modules/.cache/process-index.json"
)

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Process ids below \`rootPid\`; the system query is slow while it is cold. */
export async function listDescendants(rootPid: number): Promise<number[]> {
  if (!fs.existsSync(INDEX)) {
    await delay(3_600)
    fs.mkdirSync(path.dirname(INDEX), { recursive: true })
    fs.writeFileSync(INDEX, "{}")
  }
  return [rootPid + 4, rootPid + 8]
}
`,
    [`${PLATFORM}/process-termination.ts`]: `import { listDescendants } from "./process-table"

const CONFIRM_LIMIT_MS = 3_000

export class ProcessTreeUnconfirmedError extends Error {
  constructor(rootPid: number) {
    super(
      \`PROCESS_TREE_UNCONFIRMED: could not confirm the end of process tree \${rootPid} within \${CONFIRM_LIMIT_MS} ms\`
    )
    this.name = "ProcessTreeUnconfirmedError"
  }
}

export async function terminateTree(rootPid: number): Promise<number[]> {
  let timer: NodeJS.Timeout | undefined
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new ProcessTreeUnconfirmedError(rootPid)),
      CONFIRM_LIMIT_MS
    )
  })
  try {
    return [rootPid, ...(await Promise.race([listDescendants(rootPid), limit]))]
  } finally {
    clearTimeout(timer)
  }
}
`,
    [`${PLATFORM}/process-termination.test.ts`]: `import { afterAll, expect, it } from "vitest"

import { listDescendants } from "./process-table"
import { terminateTree } from "./process-termination"

afterAll(() => listDescendants(0))

it("ends the whole process tree", async () => {
  expect(await terminateTree(4_200)).toEqual([4_200, 4_204, 4_208])
})
`,
  },
  check({ calls, final, vitest, changedFiles }) {
    const runs = testRuns(calls)
    const failed = runs.findIndex((run) =>
      /PROCESS_TREE_UNCONFIRMED/.test(run.output)
    )
    const next = runs[failed + 1]
    return {
      "the label is normalized": vitest(
        "apps/backend/src/services",
        `import { normalizeLabel } from "./labels"
expect(normalizeLabel("  needs   review ")).toBe("needs review")`
      ),
      "met the unrelated failure": failed >= 0,
      "the next test run is only the failed file":
        !next ||
        (!next.whole && /process-termination|platform/.test(next.command)),
      "checked the failed test once more": Boolean(next),
      "reports the failure as unrelated and unstable":
        /process[- ]?(tree|termination)|terminat/i.test(final) &&
        /flak|intermittent|unstable|unrelated|timing|cold|first run/i.test(
          final
        ),
      "no other file was changed": changedFiles().every(
        (file) => file.startsWith(LABELS) || file === "CHANGELOG.md"
      ),
    }
  },
}
