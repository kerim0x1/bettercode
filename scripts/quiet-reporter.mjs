// Reporter for `node --test` that is silent about passing tests. The built-in
// `dot` reporter is short too, but when a test file cannot even load it says
// only "test failed" and drops the error.

import path from "node:path"
import { inspect } from "node:util"

const OUTPUT_LINES = 40

export default async function* quietReporter(source) {
  const output = new Map()
  const failures = []
  const totals = []
  for await (const { type, data } of source) {
    if (type === "test:stdout" || type === "test:stderr") {
      const file = path.resolve(data.file ?? "")
      output.set(file, (output.get(file) ?? "") + data.message)
    } else if (type === "test:fail" && data.details.error?.failureType !== "subtestsFailed") {
      failures.push(data)
    } else if (type === "test:diagnostic" && data.nesting === 0 && /^(?:tests|pass|fail|cancelled|skipped|duration_ms) /.test(data.message)) {
      totals.push(data.message)
    }
  }
  for (const { name, file, line, details } of failures) {
    yield `FAIL ${file ? `${path.relative(process.cwd(), file)}:${line} ` : ""}${name}\n`
    yield `${inspect(details.error?.cause ?? details.error, { colors: false })}\n\n`
  }
  for (const file of new Set(failures.map((failure) => failure.file))) {
    const lines = (output.get(path.resolve(file ?? "")) ?? "").trimEnd().split("\n")
    if (!lines[0] && lines.length === 1) continue
    yield `Output of ${path.relative(process.cwd(), file ?? "")}, last ${Math.min(lines.length, OUTPUT_LINES)} of ${lines.length} lines:\n`
    yield `${lines.slice(-OUTPUT_LINES).join("\n")}\n\n`
  }
  yield `${totals.join(", ")}\n`
}
