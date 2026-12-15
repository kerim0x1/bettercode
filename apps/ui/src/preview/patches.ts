import { examples, type Example } from "./demo"

// Excerpts from the sample PRs. Counts in the header cover the whole file.
type Hunk = [context: string, removed: string, added: string, tail: string]
const samples: Record<string, [Hunk, Hunk]> = {
  usage: [
    [
      "function UsageChart({ days }) {",
      "  const series = loadTotal()",
      "  const data = useUsage(days)\n  const series = groupByDay(data)",
      "  return <Bars data={series} />\n}",
    ],
    [
      "function ModelBreakdown({ rows }) {",
      "  const top = rows.slice(0, 1)",
      "  const top = byTokens(rows)\n    .slice(0, 3)",
      "  return <ModelList items={top} />\n}",
    ],
  ],
  keyboard: [
    [
      "function selectRange(index) {",
      "  setRange(ranges[index])",
      "  const next = wrap(index, ranges.length)\n  setRange(ranges[next])\n  tabs[next].focus()",
      "}",
    ],
    [
      'it("moves to the next range", () => {',
      "  click(next)",
      '  focus(first)\n  press("ArrowRight")',
      "  expect(next).toHaveFocus()\n})",
    ],
  ],
  charts: [
    [
      "function ActivityChart({ data }) {",
      "  const points = group(data)",
      "  const points = useSeries(data)",
      "  return <Chart points={points} />\n}",
    ],
    [
      "function useSeries(data) {",
      "  return group(data)",
      "  return useMemo(\n    () => group(data), [data]\n  )",
      "}",
    ],
  ],
  exports: [
    [
      "function downloadReport() {",
      "  const csv = usageCsv(allRows)",
      "  const rows = byRange(allRows, range)\n  const csv = usageCsv(rows)",
      "  download(csv)\n}",
    ],
    [
      "function usageCsv(rows) {",
      '  const header = "date,tokens"',
      '  const header = "date,model,tokens"',
      "  return serialize(header, rows)\n}",
    ],
  ],
  dates: [
    [
      "function startOfRange(date) {",
      "  return date.toISOString()",
      "  return startOfLocalDay(date)",
      "}",
    ],
    [
      "function dailyTotals(rows) {",
      "  const key = utcDate",
      "  const key = localDate",
      "  return groupBy(rows, key)\n}",
    ],
  ],
  welcome: [
    [
      "function Welcome() {",
      "  return <Home />",
      "  const seen = useTourState()\n  return seen ? <Home /> : <Tour />",
      "}",
    ],
    [
      "const steps = [",
      '  "Open settings",',
      '  "View token usage",\n  "Compare models",',
      "]",
    ],
  ],
}
export function changesFor(chat: Example) {
  const task = chat.research || chat.draft ? examples[0]! : chat
  const hunks = samples[task.test] ?? samples.usage!
  return [task.file, task.second].map((name, i) => ({
    name,
    path: "src/" + name,
    added: i ? 16 : task.additions - 16,
    removed: i ? 2 : task.removed - 2,
    start: i ? 12 : 24,
    hunk: hunks[i]!,
  }))
}
export type Patch = ReturnType<typeof changesFor>[number]
export function diffLines(file: Patch) {
  const [before, removed, added, after] = file.hunk
  let left = file.start,
    right = file.start
  const lines = (value: string, type: "context" | "remove" | "add") =>
    value.split("\n").map((text) => ({
      type,
      text,
      oldNo: type === "add" ? null : left++,
      newNo: type === "remove" ? null : right++,
    }))
  return [
    ...lines(before, "context"),
    ...lines(removed, "remove"),
    ...lines(added, "add"),
    ...lines(after, "context"),
  ]
}
