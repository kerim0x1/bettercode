/** Sum the +/− lines of a unified diff, without the +++/--- file headers. */
export function countDiffTotals(text: string): {
  additions: number
  deletions: number
} {
  let additions = 0
  let deletions = 0
  for (const line of text.split("\n")) {
    if (line.startsWith("+++") || line.startsWith("---")) continue
    if (line.startsWith("+")) additions += 1
    else if (line.startsWith("-")) deletions += 1
  }
  return { additions, deletions }
}
