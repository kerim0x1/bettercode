/**
 * Sum the +/− lines of a unified diff, without the +++/--- file headers. A
 * changed line can start with `++` or `--` itself, so inside a hunk every
 * marked line counts.
 */
export function countDiffTotals(text: string): {
  additions: number
  deletions: number
} {
  let additions = 0
  let deletions = 0
  let inHunk = false
  for (const line of text.split("\n")) {
    if (line.startsWith("@@")) inHunk = true
    else if (line.startsWith("diff --")) inHunk = false
    if (!inHunk && (line.startsWith("+++") || line.startsWith("---"))) continue
    if (line.startsWith("+")) additions += 1
    else if (line.startsWith("-")) deletions += 1
  }
  return { additions, deletions }
}
