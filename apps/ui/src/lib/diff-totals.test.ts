import { describe, expect, it } from "vitest"
import { countUnifiedDiffStats } from "./chat-commands/thread-export"
import { countDiffTotals } from "./diff-totals"

// `-- comment` and `++i` look like file headers once they carry a marker.
const DIFF = [
  "diff --git a/query.sql b/query.sql",
  "index 1111111..2222222 100644",
  "--- a/query.sql",
  "+++ b/query.sql",
  "@@ -1,3 +1,2 @@",
  "--- first comment",
  "--- second comment",
  "+++i",
  " select 1",
  "diff --cc merged.lua",
  "index 1111111,2222222..3333333",
  "--- a/merged.lua",
  "+++ b/merged.lua",
  "@@@ -1,1 -1,1 +1,2 @@@",
  "++both",
  "",
].join("\n")

describe("diff totals", () => {
  it("count changed lines that look like file headers, but not the headers", () => {
    expect(countDiffTotals(DIFF)).toEqual({ additions: 2, deletions: 2 })
  })

  it("agree with the /diff and export statistics", () => {
    expect(countUnifiedDiffStats(DIFF)).toEqual({
      filesChanged: 1,
      insertions: 2,
      deletions: 2,
    })
  })
})
