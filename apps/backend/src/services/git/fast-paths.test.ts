import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import {
  captureCheckpoint,
  diffCheckpoints,
  invalidateWorktreeSnapshotCache,
} from "./checkpoints"
import {
  headSha,
  invalidateStatusCache,
  isRepo,
  listBranches,
  status,
} from "./status"
import {
  githubRemote,
  invalidateGitHubRemoteCache,
} from "../github-pull-requests"

function runGit(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    stdio: ["ignore", "pipe", "pipe"],
    encoding: "utf8",
  })
}

describe("git fast paths", () => {
  const tempDirs: string[] = []

  afterEach(async () => {
    invalidateWorktreeSnapshotCache()
    await invalidateStatusCache()
    invalidateGitHubRemoteCache()
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()
      if (dir) fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  function makeTempDir(prefix: string): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
    tempDirs.push(dir)
    return dir
  }

  function createCommittedRepo(): string {
    const cwd = makeTempDir("betterc0de-git-fast-")
    runGit(cwd, ["init", "--initial-branch=main"])
    runGit(cwd, ["config", "user.email", "test@example.com"])
    runGit(cwd, ["config", "user.name", "Test User"])
    fs.writeFileSync(path.join(cwd, "README.md"), "hello\n", "utf8")
    runGit(cwd, ["add", "."])
    runGit(cwd, ["commit", "-m", "Initial commit"])
    return cwd
  }

  it("detects regular repos, subdirectories, linked worktrees, bare repos, .git internals, and non-repos accurately", async () => {
    const repo = createCommittedRepo()
    const nested = path.join(repo, "packages", "deep", "src")
    fs.mkdirSync(nested, { recursive: true })

    const worktreeDir = path.join(
      makeTempDir("betterc0de-git-wt-"),
      "feature-wt"
    )
    runGit(repo, ["worktree", "add", "-b", "feat/wt", worktreeDir])

    const nonRepo = makeTempDir("betterc0de-non-repo-")
    const fakeDotGit = makeTempDir("betterc0de-fake-git-")
    fs.mkdirSync(path.join(fakeDotGit, ".git"))

    const bareRepo = makeTempDir("betterc0de-bare-repo-")
    runGit(bareRepo, ["init", "--bare"])

    // Bare repo nested inside a normal worktree must still report false.
    const nestedBare = path.join(repo, "nested-bare.git")
    runGit(repo, ["init", "--bare", nestedBare])

    expect(await isRepo(repo)).toEqual({ is_repo: true })
    expect(await isRepo(nested)).toEqual({ is_repo: true })
    expect(await isRepo(worktreeDir)).toEqual({ is_repo: true })
    expect(await isRepo(nonRepo)).toEqual({ is_repo: false })
    expect(await isRepo(fakeDotGit)).toEqual({ is_repo: false })
    expect(await isRepo(path.join(nonRepo, "does-not-exist"))).toEqual({
      is_repo: false,
    })
    expect(await isRepo(path.join(repo, ".git"))).toEqual({ is_repo: false })
    expect(await isRepo(path.join(repo, ".git", "objects"))).toEqual({
      is_repo: false,
    })
    expect(await isRepo(bareRepo)).toEqual({ is_repo: false })
    expect(await isRepo(nestedBare)).toEqual({ is_repo: false })
  })

  it("invalidates listBranches and status immediately when external git checkout changes HEAD", async () => {
    const repo = createCommittedRepo()
    expect(await listBranches(repo)).toEqual({
      branches: ["main"],
      current: "main",
    })
    expect((await status(repo)).branch).toBe("main")

    // External checkout bypasses BetterC0de's invalidateStatusCache.
    runGit(repo, ["checkout", "-b", "feat/instant"])

    expect(await listBranches(repo)).toEqual({
      branches: ["feat/instant", "main"],
      current: "feat/instant",
    })
    expect((await status(repo)).branch).toBe("feat/instant")
  })

  it("answers HEAD for a detached checkout and lists only real branches", async () => {
    const repo = createCommittedRepo()
    runGit(repo, ["checkout", "--detach"])

    expect(await listBranches(repo)).toEqual({
      branches: ["main"],
      current: "HEAD",
    })
  })

  it("resolves headSha directly from loose refs and detached HEAD identically to git rev-parse HEAD", async () => {
    const repo = createCommittedRepo()
    const expectedMainSha = runGit(repo, ["rev-parse", "HEAD"]).trim()
    expect(await headSha(repo)).toBe(expectedMainSha)

    const worktreeDir = path.join(
      makeTempDir("betterc0de-git-sha-wt-"),
      "wt-sha"
    )
    runGit(repo, ["worktree", "add", "-b", "feat/sha", worktreeDir])
    expect(await headSha(worktreeDir)).toBe(expectedMainSha)

    runGit(repo, ["checkout", "--detach", "HEAD"])
    expect(await headSha(repo)).toBe(expectedMainSha)

    const nonRepo = makeTempDir("betterc0de-sha-non-repo-")
    expect(await headSha(nonRepo)).toBeNull()
  })

  it("caches githubRemote per config fingerprint and picks up remote URL updates immediately", async () => {
    const nonRepo = makeTempDir("betterc0de-gh-non-repo-")
    expect(await githubRemote(nonRepo)).toBeNull()

    const repo = createCommittedRepo()
    expect(await githubRemote(repo)).toBeNull()

    runGit(repo, [
      "remote",
      "add",
      "origin",
      "https://github.com/octocat/hello-world.git",
    ])
    expect(await githubRemote(repo)).toEqual({
      name: "origin",
      slug: "octocat/hello-world",
    })

    // Repeated call hits config-fingerprint cache.
    expect(await githubRemote(repo)).toEqual({
      name: "origin",
      slug: "octocat/hello-world",
    })

    // External URL update changes .git/config and invalidates immediately.
    runGit(repo, [
      "remote",
      "set-url",
      "origin",
      "git@github.com:octocat/updated-repo.git",
    ])
    expect(await githubRemote(repo)).toEqual({
      name: "origin",
      slug: "octocat/updated-repo",
    })
  })

  it("reuses verified clean worktree checkpoints and immediately detects edits, additions, deletions, and .gitignore changes", async () => {
    const repo = createCommittedRepo()
    const nestedDir = path.join(repo, "src", "nested")
    fs.mkdirSync(nestedDir, { recursive: true })
    fs.writeFileSync(path.join(nestedDir, "file-a.ts"), "export const a = 1\n")
    fs.writeFileSync(path.join(repo, "café.txt"), "utf8-name\n")
    runGit(repo, ["add", "."])
    runGit(repo, ["commit", "-m", "Add nested and non-ASCII files"])

    // Backdate files, dirs, and .git/index past the 2s racy window so the
    // verified clean-worktree reuse path activates deterministically.
    const oldTime = new Date(Date.now() - 10_000)
    for (const rel of [
      "README.md",
      "src/nested/file-a.ts",
      "café.txt",
      "src/nested",
      "src",
      ".git/index",
      ".git/info/exclude",
      ".",
    ]) {
      const target = path.join(repo, rel)
      if (fs.existsSync(target)) fs.utimesSync(target, oldTime, oldTime)
    }

    const ref0 = "refs/betterc0de/checkpoints/fast-reuse/0"
    const ref1 = "refs/betterc0de/checkpoints/fast-reuse/1"
    const ref2 = "refs/betterc0de/checkpoints/fast-reuse/2"
    const ref3 = "refs/betterc0de/checkpoints/fast-reuse/3"
    const ref4 = "refs/betterc0de/checkpoints/fast-reuse/4"

    await captureCheckpoint({ cwd: repo, checkpointRef: ref0 })
    const headTree = runGit(repo, ["rev-parse", "HEAD^{tree}"]).trim()
    const ref0Tree = runGit(repo, ["rev-parse", `${ref0}^{tree}`]).trim()
    expect(ref0Tree).toBe(headTree)

    // Repeat capture with untouched worktree hits verified clean-worktree fast path.
    await captureCheckpoint({ cwd: repo, checkpointRef: ref1 })
    const ref1Tree = runGit(repo, ["rev-parse", `${ref1}^{tree}`]).trim()
    expect(ref1Tree).toBe(headTree)
    expect(
      (
        await diffCheckpoints({
          cwd: repo,
          fromCheckpointRef: ref0,
          toCheckpointRef: ref1,
        })
      ).diff
    ).toBe("")

    // Same-size edit on a tracked file must invalidate and capture immediately.
    fs.writeFileSync(path.join(nestedDir, "file-a.ts"), "export const a = 2\n")
    await captureCheckpoint({ cwd: repo, checkpointRef: ref2 })
    const diffEdit = await diffCheckpoints({
      cwd: repo,
      fromCheckpointRef: ref1,
      toCheckpointRef: ref2,
    })
    expect(diffEdit.diff).toContain("-export const a = 1")
    expect(diffEdit.diff).toContain("+export const a = 2")

    // New untracked file must be detected immediately.
    fs.writeFileSync(path.join(nestedDir, "added.txt"), "brand-new\n")
    await captureCheckpoint({ cwd: repo, checkpointRef: ref3 })
    const diffAdd = await diffCheckpoints({
      cwd: repo,
      fromCheckpointRef: ref2,
      toCheckpointRef: ref3,
    })
    expect(diffAdd.diff).toContain("added.txt")
    expect(diffAdd.diff).toContain("+brand-new")

    // .gitignore update hiding an untracked file must be detected immediately.
    fs.writeFileSync(path.join(repo, ".gitignore"), "src/nested/added.txt\n")
    await captureCheckpoint({ cwd: repo, checkpointRef: ref4 })
    const diffIgnore = await diffCheckpoints({
      cwd: repo,
      fromCheckpointRef: ref3,
      toCheckpointRef: ref4,
    })
    expect(diffIgnore.diff).toContain(".gitignore")
    expect(diffIgnore.diff).toContain("-brand-new")
  })

  it("does not reuse the snapshot of another folder in the same repository", async () => {
    const repo = createCommittedRepo()
    // Past the racy window, so the first snapshot is kept for reuse.
    const oldTime = new Date(Date.now() - 10_000)
    const backdate = (...paths: string[]) => {
      for (const rel of paths) {
        const target = path.join(repo, rel)
        if (fs.existsSync(target)) fs.utimesSync(target, oldTime, oldTime)
      }
    }
    for (const project of ["a", "b"]) {
      fs.mkdirSync(path.join(repo, project))
      fs.writeFileSync(path.join(repo, project, "tracked.txt"), "tracked\n")
    }
    backdate("README.md", "a/tracked.txt", "b/tracked.txt")
    runGit(repo, ["add", "."])
    runGit(repo, ["commit", "-m", "Add two projects"])
    fs.writeFileSync(path.join(repo, "b", "new.txt"), "new\n")
    backdate("b/new.txt", "a", "b", ".git/index", ".git/info/exclude", ".")

    const refA = "refs/betterc0de/checkpoints/project-a/0"
    const refB = "refs/betterc0de/checkpoints/project-b/0"
    await captureCheckpoint({ cwd: path.join(repo, "a"), checkpointRef: refA })
    await captureCheckpoint({ cwd: path.join(repo, "b"), checkpointRef: refB })

    expect(runGit(repo, ["ls-tree", "-r", "--name-only", refB])).toContain(
      "b/new.txt"
    )
  })
})
