import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it } from "vitest"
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
})
