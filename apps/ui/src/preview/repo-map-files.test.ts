import { describe, expect, it } from "vitest"
import type { WorkspaceMapOverview } from "@/services/backend/workspaceApi"
import { repoMapFiles } from "./repo-map-files"

function inventory(...paths: string[]): WorkspaceMapOverview {
  return {
    rootName: "ui",
    files: paths.map((path) => ({
      path,
      name: path.split("/").at(-1)!,
      directory: "",
      extension: "ts",
      sizeBytes: 0,
      lineCount: 0,
      kind: "source",
    })),
    totalFiles: paths.length,
    scannedFiles: paths.length,
    codeFiles: paths.length,
    totalBytes: 0,
    truncated: false,
    topDirectories: [],
    extensions: [],
    importantFiles: [],
    largestFiles: [],
  }
}

describe("repo map file metadata", () => {
  it("maps Git changes to the opened package only, preserving the original path for review", () => {
    const { files, changed, missing, reviews } = repoMapFiles({
      projectPath: "C:\\src\\apps\\ui",
      overview: {
        ...inventory("src/A.ts", "src/b.ts", "new/dir/c.ts"),
        gitPrefix: "apps/ui",
      },
      changes: new Map([
        ["apps/UI/src/a.ts", "unstaged"],
        ["apps/ui/old.ts", "staged"],
        ["apps/ui/new/", "untracked"],
        ["apps/ui-mock/src/b.ts", "unstaged"],
        ["apps/ui/../server.ts", "unstaged"],
        ["apps/api/src/a.ts", "unstaged"],
      ]),
      stats: {
        additions: 3,
        deletions: 1,
        truncated: false,
        byFile: { "apps/UI/src/a.ts": { additions: 3, deletions: 1 } },
      },
      agents: [],
      editors: new Map(),
      localOnly: false,
    })
    expect(files).toHaveLength(4)
    expect(changed).toBe(3)
    expect(files.find((f) => f.path === "src/A.ts")).toMatchObject({
      lines: 0,
      status: "unstaged",
      added: 3,
      removed: 1,
    })
    expect(files.find((f) => f.path === "new/dir/c.ts")?.status).toBe(
      "untracked"
    )
    expect(files.at(-1)?.path).toBe("src/b.ts")
    expect([...missing]).toEqual(["old.ts"])
    expect(reviews.get("src/A.ts")).toEqual({
      path: "apps/UI/src/a.ts",
      source: "unstaged",
    })
    expect(reviews.has("new/dir/c.ts")).toBe(false)
  })

  it("prioritizes live activity, keeps distinct POSIX names and uses actual edits outside Git", () => {
    const { files, changed } = repoMapFiles({
      projectPath: "/src/ui",
      overview: inventory("a.ts", "A.ts", "src/b.ts"),
      changes: new Map(),
      stats: null,
      agents: [
        { id: "agent", name: "Reviewer", file: "src/b.ts", action: "read" },
      ],
      editors: new Map([
        ["A.ts", ["agent"]],
        ["../unrelated.ts", ["agent"]],
      ]),
      localOnly: true,
    })
    expect(files.map((file) => file.path)).toEqual(["src/b.ts", "A.ts", "a.ts"])
    expect(files[1]?.status).toBe("changed")
    expect(files[0]?.status).toBeUndefined()
    expect(changed).toBe(1)
  })
})
