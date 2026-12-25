import { EventEmitter } from "node:events"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { PassThrough } from "node:stream"
import { type ChildProcess, spawn } from "node:child_process"
import { expect, it, vi } from "vitest"

vi.mock("node:child_process", async (original) => ({
  ...(await original<typeof import("node:child_process")>()),
  spawn: vi.fn(),
}))
vi.mock("./process-termination", async (original) => ({
  ...(await original<typeof import("./process-termination")>()),
  taskkillChildProcessTree: vi.fn(async () => {
    throw new Error("taskkill failed")
  }),
}))
// The child here is a fake; its PID may belong to someone else.
vi.mock("./child-process-registry", () => ({
  trackChildProcessTree: () => () => undefined,
}))

import { ImageGenerationService } from "./image-generation"

it.skipIf(process.platform !== "win32")(
  "says that only a restart helps once the unconfirmed process is gone",
  async () => {
    const child = Object.assign(new EventEmitter(), {
      pid: 12345,
      exitCode: null as number | null,
      signalCode: null,
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      kill: vi.fn(() => false),
    })
    vi.mocked(spawn).mockReturnValue(child as unknown as ChildProcess)
    const workspaceDir = await fs.mkdtemp(
      path.join(os.tmpdir(), "betterc0de-image-quarantine-")
    )
    const images = new ImageGenerationService()
    const generate = () =>
      images.generate(
        { prompt: "x", savePath: "a.png", workspaceDir, timeoutMs: 50 },
        {
          detect: () => ({
            installed: true,
            version: "0.142.5",
            binaryPath: process.execPath,
            authenticated: true,
          }),
        }
      )
    try {
      await expect(generate()).resolves.toMatchObject({ ok: false })
      await expect(generate()).resolves.toMatchObject({
        message: expect.stringContaining("try again shortly"),
      })

      child.exitCode = 1
      await expect(generate()).resolves.toMatchObject({
        message: expect.stringContaining("Restart BetterC0de"),
      })
    } finally {
      images.beginShutdown()
      const stagingDir = vi.mocked(spawn).mock.calls[0]?.[2]?.cwd
      for (const directory of [workspaceDir, stagingDir])
        if (directory)
          await fs.rm(String(directory), { recursive: true, force: true })
    }
  },
  15_000
)
