import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

const gitRun = vi.hoisted(() => vi.fn())
vi.mock("./git/process", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./git/process")>()),
  gitRun,
}))

import {
  githubRemote,
  invalidateGitHubRemoteCache,
} from "./github-pull-requests"

let repository: string

beforeEach(() => {
  gitRun.mockReset()
  repository = fs.mkdtempSync(path.join(os.tmpdir(), "betterc0de-gh-remote-"))
  execFileSync("git", ["init", "--quiet"], { cwd: repository })
})

afterEach(() => {
  invalidateGitHubRemoteCache()
  fs.rmSync(repository, { recursive: true, force: true })
})

const REMOTE = { stdout: "remote.origin.url https://github.com/o/r.git\n" }

it("asks again after git was too busy to answer", async () => {
  gitRun
    .mockRejectedValueOnce(
      Object.assign(new Error("Git is busy"), { code: "GIT_ADMISSION_TIMEOUT" })
    )
    .mockResolvedValue(REMOTE)

  expect(await githubRemote(repository)).toBeNull()
  expect(await githubRemote(repository)).toEqual({
    name: "origin",
    slug: "o/r",
  })
})

it("remembers a repository without remotes", async () => {
  gitRun.mockRejectedValue(
    Object.assign(new Error("git config failed"), { code: 1, exitCode: 1 })
  )

  expect(await githubRemote(repository)).toBeNull()
  expect(await githubRemote(repository)).toBeNull()
  expect(gitRun).toHaveBeenCalledOnce()
})
