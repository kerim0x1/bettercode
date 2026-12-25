import { EventEmitter } from "node:events"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// Nothing here may open a window: every launch ends in this double.
const spawn = vi.hoisted(() => vi.fn())
vi.mock("node:child_process", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:child_process")>()),
  spawn,
}))

import { launchOpenTarget } from "./openTargets"

describe.runIf(process.platform === "win32")("launchOpenTarget", () => {
  let root: string
  let project: string
  let terminalAlias: string

  beforeEach(() => {
    root = fs.realpathSync.native(
      fs.mkdtempSync(path.join(os.tmpdir(), "betterc0de-open-target-"))
    )
    project = path.join(root, "My Project")
    terminalAlias = path.join(root, "Microsoft", "WindowsApps", "wt.exe")
    for (const file of [
      path.join(project, "README.md"),
      path.join(root, "System32", "wsl.exe"),
      terminalAlias,
    ]) {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, "")
    }
    vi.stubEnv("LOCALAPPDATA", root)
    vi.stubEnv("WINDIR", root)

    // An app execution alias can be started, but stat and realpath are refused.
    const refuseAlias = (method: "stat" | "realpath") => {
      const original = fs.promises[method] as (
        ...args: unknown[]
      ) => Promise<unknown>
      vi.spyOn(fs.promises, method).mockImplementation((async (
        ...args: unknown[]
      ) => {
        if (args[0] !== terminalAlias) return await original(...args)
        throw Object.assign(new Error(`EACCES: permission denied, ${method}`), {
          code: "EACCES",
        })
      }) as never)
    }
    refuseAlias("stat")
    refuseAlias("realpath")
    const lstat = fs.promises.lstat as (...args: unknown[]) => Promise<fs.Stats>
    vi.spyOn(fs.promises, "lstat").mockImplementation((async (
      ...args: unknown[]
    ) => {
      const entry = await lstat(...args)
      if (args[0] === terminalAlias) entry.isSymbolicLink = () => true
      return entry
    }) as never)

    spawn.mockReset().mockImplementation(() => {
      const child = Object.assign(new EventEmitter(), {
        exitCode: null,
        signalCode: null,
        unref: vi.fn(),
        kill: vi.fn(),
      })
      queueMicrotask(() => child.emit("spawn"))
      return child
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    fs.rmSync(root, { recursive: true, force: true })
  })

  it("starts Windows Terminal through its app execution alias", async () => {
    await expect(launchOpenTarget("terminal", project)).resolves.toEqual({
      ok: true,
    })
    await expect(launchOpenTarget("wsl", project)).resolves.toEqual({
      ok: true,
    })
    expect(spawn.mock.calls.map(([command, args]) => [command, args])).toEqual([
      [terminalAlias, ["-d", project]],
      [terminalAlias, ["-d", project, "wsl"]],
    ])
  })
})
