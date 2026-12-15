import { mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import { gitRun } from "../services/git"
import { projectSnapshotSetting } from "../services/workspace"
import { exceedsAutomaticCheckpointBudget } from "./worktree-budget"

const sizes = vi.hoisted(() => new Map<string, number>())
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>()
  return {
    ...actual,
    lstat: (p: string) =>
      sizes.has(p)
        ? Promise.resolve({ isFile: () => true, size: sizes.get(p) })
        : actual.lstat(p),
  }
})

describe("automatic checkpoint budget", () => {
  let cwd: string
  afterEach(async () => {
    sizes.clear()
    if (cwd) await rm(cwd, { force: true, recursive: true })
  })

  it("counts tracked and untracked files, respecting Git ignores and leaving the index intact", async () => {
    cwd = await mkdtemp(path.join(os.tmpdir(), "bc-checkpoint-size-"))
    await gitRun(cwd, ["init", "-q"])
    await writeFile(path.join(cwd, ".gitignore"), "ignored.bin\n")
    for (const name of ["tracked.bin", "untracked ä.bin", "ignored.bin"]) {
      const file = path.join(cwd, name)
      await writeFile(file, "stub")
      sizes.set(file, 600 * 1024 ** 2)
    }
    await gitRun(cwd, ["add", "--", "tracked.bin"])
    expect(await exceedsAutomaticCheckpointBudget(cwd)).toBe(true)
    sizes.set(path.join(cwd, "untracked ä.bin"), 1)
    expect(await exceedsAutomaticCheckpointBudget(cwd)).toBe(false)
    expect((await gitRun(cwd, ["ls-files"])).stdout.trim()).toBe("tracked.bin")
  })

  it("distinguishes automatic sizing from an explicit project preference", async () => {
    cwd = await mkdtemp(path.join(os.tmpdir(), "bc-checkpoint-config-"))
    expect(await projectSnapshotSetting(cwd)).toBeUndefined()
    for (const snapshot of [true, false]) {
      await writeFile(
        path.join(cwd, "betterc0de.json"),
        JSON.stringify({ snapshot })
      )
      expect(await projectSnapshotSetting(cwd)).toBe(snapshot)
    }
  })
})
