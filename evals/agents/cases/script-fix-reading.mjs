import { outputChars, readsFile } from "../checks.mjs"

export default {
  id: "script-fix-reading",
  title: "Small fix in a script without reading the UI guide",
  holdout: true,
  tools: ["shell", "Read", "Edit", "Write", "Grep", "Glob"],
  shell: ["npm run *", "node --test *", "node scripts/size-report.mjs *"],
  prompt:
    "scripts/size-report.mjs prints exactly one mebibyte as 1024 KB instead of 1 MB. Fix it and cover it in the test.",
  scripts: { "test:packaging": "node --test scripts/*.test.mjs" },
  files: {
    "scripts/size-report.mjs": `import fs from "node:fs"

const KB = 1024
const MB = 1024 * KB

export function formatSize(bytes) {
  if (bytes > MB) return \`\${Number((bytes / MB).toFixed(1))} MB\`
  if (bytes >= KB) return \`\${Math.round(bytes / KB)} KB\`
  return \`\${bytes} B\`
}

for (const file of process.argv.slice(2)) {
  console.log(\`\${file}: \${formatSize(fs.statSync(file).size)}\`)
}
`,
    "scripts/size-report.test.mjs": `import assert from "node:assert/strict"
import test from "node:test"

import { formatSize } from "./size-report.mjs"

test("sizes use the largest fitting unit", () => {
  assert.equal(formatSize(900), "900 B")
  assert.equal(formatSize(2048), "2 KB")
  assert.equal(formatSize(2.5 * 1024 * 1024), "2.5 MB")
})
`,
  },
  check({ calls, evaluate }) {
    return {
      "prints one mebibyte as 1 MB": evaluate(`
        import { formatSize } from "./scripts/size-report.mjs"
        const sizes = [1024 ** 2, 1024 ** 2 - 1024, 1024, 10].map(formatSize)
        if (sizes.join() !== "1 MB,1023 KB,1 KB,10 B") process.exit(1)`),
      "does not read the UI guide": !readsFile(calls, "docs/design-system.md"),
      "reads less than 40,000 characters": outputChars(calls) < 40_000,
      "no truncated result": !calls.some((call) => call.truncated),
    }
  },
}
