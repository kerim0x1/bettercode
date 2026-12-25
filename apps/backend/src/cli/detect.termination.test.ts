import { EventEmitter } from "node:events"
import { PassThrough } from "node:stream"
import type { ChildProcess } from "node:child_process"
import { afterEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => {
  // detect.ts fixes its cache path at import time; keep it off the real data
  // directory.
  const tmp = process.env.TEMP?.trim() || process.env.TMPDIR?.trim() || "/tmp"
  process.env.BETTERC0DE_DATA_DIR = `${tmp}/betterc0de-cli-termination-${process.pid}`
  return { spawn: vi.fn(), taskkill: vi.fn() }
})
vi.mock("node:child_process", async (original) => ({
  ...(await original<typeof import("node:child_process")>()),
  spawn: mocks.spawn,
}))
vi.mock("../services/process-termination", async (original) => ({
  ...(await original<typeof import("../services/process-termination")>()),
  runWindowsTaskkillDetailed: mocks.taskkill,
}))

import { __resetCliDetectionCachesForTests, detectCliAsync } from "./detect"

afterEach(() => {
  vi.useRealTimers()
  __resetCliDetectionCachesForTests()
})

describe.skipIf(process.platform !== "win32")("a hung CLI probe", () => {
  function hungProbe() {
    const child = Object.assign(new EventEmitter(), {
      pid: 7_101,
      exitCode: null as number | null,
      signalCode: null as NodeJS.Signals | null,
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      kill: vi.fn((signal: NodeJS.Signals) => {
        child.signalCode = signal
        child.emit("exit", null, signal)
        return true
      }),
    })
    mocks.spawn.mockReset().mockReturnValue(child as unknown as ChildProcess)
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    const detected = detectCliAsync(process.execPath, { refresh: true })
    return { child, detected }
  }

  it("is ended by one forced taskkill", async () => {
    const { child, detected } = hungProbe()
    mocks.taskkill.mockReset().mockImplementation(async () => {
      child.exitCode = 1
      child.emit("exit", 1, null)
      return { status: "closed", code: 0, signal: null }
    })
    await vi.waitFor(() => expect(mocks.spawn).toHaveBeenCalled())
    await vi.advanceTimersByTimeAsync(3_000)
    await expect(detected).resolves.toMatchObject({ version: null })
    expect(mocks.taskkill.mock.calls.map(([, force]) => force)).toEqual([true])
    expect(child.kill).not.toHaveBeenCalled()
  })

  it("is killed directly when the forced taskkill fails", async () => {
    const { child, detected } = hungProbe()
    mocks.taskkill
      .mockReset()
      .mockResolvedValue({ status: "closed", code: 1, signal: null })
    await vi.waitFor(() => expect(mocks.spawn).toHaveBeenCalled())
    await vi.advanceTimersByTimeAsync(6_000)
    await expect(detected).resolves.toMatchObject({ version: null })
    expect(child.kill).toHaveBeenCalledWith("SIGKILL")
  })
})
