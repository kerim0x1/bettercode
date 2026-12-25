import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { parseGitDiff } from "@betterc0de/schema/git-diff"
import { unstage } from "./commands"
import { applyHunk, diffStaged } from "./diff"
import { invalidateStatusCache } from "./status"

describe("staged renames", () => {
  let repo = ""
  const git = (...args: string[]) =>
    execFileSync("git", args, {
      cwd: repo,
      stdio: ["ignore", "pipe", "pipe"],
      encoding: "utf8",
    })
  const numbered = Array.from({ length: 30 }, (_, index) => `line ${index}\n`)

  function createRepo() {
    repo = fs.mkdtempSync(path.join(os.tmpdir(), "betterc0de-git-rename-"))
    git("init", "--initial-branch=main")
    git("config", "user.email", "test@example.com")
    git("config", "user.name", "Test User")
    git("config", "core.autocrlf", "false")
    fs.writeFileSync(path.join(repo, "old.txt"), numbered.join(""))
    git("add", ".")
    git("commit", "-m", "Initial commit")
    git("mv", "old.txt", "new.txt")
  }

  afterEach(async () => {
    await invalidateStatusCache()
    fs.rmSync(repo, { recursive: true, force: true })
  })

  it("unstages a hunk of a renamed and edited file", async () => {
    createRepo()
    fs.writeFileSync(
      path.join(repo, "new.txt"),
      numbered.join("").replace("line 3\n", "line three\n")
    )
    git("add", ".")

    const files = parseGitDiff((await diffStaged(repo)).diff)
    expect(files.map((file) => file.name).sort()).toEqual([
      "new.txt",
      "old.txt",
    ])
    for (const file of files) {
      expect(file.hunks).toHaveLength(1)
      await applyHunk({
        cwd: repo,
        path: file.name,
        source: "staged",
        action: "unstage",
        patch: file.hunks[0]!.patch,
      })
    }
    expect(git("diff", "--cached", "--name-only")).toBe("")
    expect(fs.readFileSync(path.join(repo, "new.txt"), "utf8")).toContain(
      "line three"
    )
  })

  it("shows a pure rename as two files that can both be unstaged", async () => {
    createRepo()
    const files = parseGitDiff((await diffStaged(repo)).diff)
    expect(files.map((file) => [file.name, file.hunks.length]).sort()).toEqual([
      ["new.txt", 1],
      ["old.txt", 1],
    ])
    await unstage(
      repo,
      files.map((file) => file.name)
    )
    expect(git("diff", "--cached", "--name-only")).toBe("")
  })
})
