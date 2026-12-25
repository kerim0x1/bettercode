import fs from "node:fs/promises"
import { EventEmitter } from "node:events"
import { PassThrough } from "node:stream"
import { type ChildProcess, spawn } from "node:child_process"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { defaultSettings } from "@betterc0de/schema"

vi.mock("node:child_process", async (original) => ({
  ...(await original<typeof import("node:child_process")>()),
  spawn: vi.fn(),
}))
vi.mock("./process-termination", async (original) => ({
  ...(await original<typeof import("./process-termination")>()),
  runWindowsTaskkillDetailed: vi.fn(),
}))
// The children here are fakes; their PIDs may belong to someone else.
vi.mock("./child-process-registry", () => ({
  trackChildProcessTree: () => () => undefined,
}))

import { runWindowsTaskkillDetailed } from "./process-termination"
import { NativeTextGenerationService } from "./native-text-generation"

/** Each test gets its own operations, children and admission. */
let nativeText: NativeTextGenerationService

beforeEach(() => {
  nativeText = new NativeTextGenerationService()
})

describe("native text process quarantine", () => {
  it.skipIf(process.platform !== "win32")(
    "allows a busy Windows tree helper to finish before releasing private files",
    async () => {
      const child = Object.assign(new EventEmitter(), {
        pid: 12346,
        exitCode: null as number | null,
        signalCode: null,
        stdin: new PassThrough(),
        stdout: new PassThrough(),
        stderr: new PassThrough(),
        kill: vi.fn(() => false),
      })
      const killer = Object.assign(new EventEmitter(), {
        kill: vi.fn(() => false),
      })
      vi.mocked(spawn).mockImplementation(
        (command) =>
          (command === "taskkill.exe"
            ? killer
            : child) as unknown as ChildProcess
      )
      const actual = await vi.importActual<
        typeof import("./process-termination")
      >("./process-termination")
      vi.mocked(runWindowsTaskkillDetailed).mockImplementation(
        actual.runWindowsTaskkillDetailed
      )
      let directory = ""
      vi.useFakeTimers()
      try {
        const running = nativeText.run({
          settings: {
            ...defaultSettings(),
            provider_instances: {
              test: {
                instanceId: "test",
                driver: "codex",
                enabled: true,
                config: { binaryPath: process.execPath },
                environment: [],
              },
            },
          },
          modelSelection: { instanceId: "test", model: "gpt-5.4" },
          prompt: "private context",
          schemaName: "threadTitle",
          timeoutMs: 100,
        })
        const rejected = expect(running).rejects.toThrow("timed out")
        await vi.waitFor(() =>
          expect(
            vi
              .mocked(spawn)
              .mock.calls.some(([command]) => command === process.execPath)
          ).toBe(true)
        )
        directory = String(
          vi
            .mocked(spawn)
            .mock.calls.find(([command]) => command === process.execPath)![2]!
            .cwd
        )
        await vi.advanceTimersByTimeAsync(2_600)
        expect(killer.kill).not.toHaveBeenCalled()
        expect((await fs.stat(directory)).isDirectory()).toBe(true)
        child.exitCode = 0
        child.emit("close", 0, null)
        killer.emit("close", 0, null)
        await rejected
        expect(nativeText.activeResourceCount()).toBe(0)
        await expect(fs.stat(directory)).rejects.toMatchObject({
          code: "ENOENT",
        })
        nativeText.resumeAdmissions()
      } finally {
        vi.useRealTimers()
        vi.restoreAllMocks()
        if (directory) await fs.rm(directory, { recursive: true, force: true })
      }
    }
  )

  it.skipIf(process.platform !== "win32")(
    "keeps the live child's files and closes admission at the limit until a confirmed retry",
    async () => {
      vi.stubEnv("BETTERC0DE_NATIVE_TEXT_GENERATION_MAX_CONCURRENT", "1")
      const child = Object.assign(new EventEmitter(), {
        pid: 12345,
        exitCode: null as number | null,
        signalCode: null,
        stdin: new PassThrough(),
        stdout: new PassThrough(),
        stderr: new PassThrough(),
        kill: vi.fn(() => false),
      })
      vi.mocked(spawn)
        .mockReset()
        .mockReturnValue(child as unknown as ChildProcess)
      vi.mocked(runWindowsTaskkillDetailed).mockResolvedValue({
        status: "closed",
        code: 1,
        signal: null,
      })
      let directory = ""
      vi.useFakeTimers()
      try {
        const running = nativeText.run({
          settings: {
            ...defaultSettings(),
            provider_instances: {
              test: {
                instanceId: "test",
                driver: "codex",
                enabled: true,
                config: { binaryPath: process.execPath },
                environment: [],
              },
            },
          },
          modelSelection: { instanceId: "test", model: "gpt-5.4" },
          prompt: "private context",
          schemaName: "threadTitle",
          timeoutMs: 100,
        })
        const rejected = expect(running).rejects.toThrow(
          "cleanup could not be confirmed"
        )
        await vi.waitFor(() => expect(spawn).toHaveBeenCalledOnce())
        directory = String(vi.mocked(spawn).mock.calls[0]![2]!.cwd)
        await vi.advanceTimersByTimeAsync(2_200)
        await rejected
        expect((await fs.stat(directory)).isDirectory()).toBe(true)
        expect(nativeText.activeResourceCount()).toBe(2)
        await expect(
          nativeText.run({
            settings: defaultSettings(),
            modelSelection: null,
            prompt: "blocked",
            schemaName: "threadTitle",
          })
        ).rejects.toMatchObject({
          code: "NATIVE_TEXT_GENERATION_ADMISSION_CLOSED",
        })
        vi.mocked(runWindowsTaskkillDetailed).mockImplementation(async () => {
          child.exitCode = 0
          child.emit("close", 0, null)
          return { status: "closed", code: 0, signal: null }
        })
        await expect(nativeText.shutdownAll()).resolves.toBe(2)
        expect(nativeText.activeResourceCount()).toBe(0)
        await expect(fs.stat(directory)).rejects.toMatchObject({
          code: "ENOENT",
        })
        nativeText.resumeAdmissions()
      } finally {
        vi.useRealTimers()
        vi.restoreAllMocks()
        vi.unstubAllEnvs()
        if (directory) await fs.rm(directory, { recursive: true, force: true })
      }
    }
  )

  it.skipIf(process.platform !== "win32").each([
    ["nothing is left of it", "[]", "timed out", 0],
    [
      "a process of it still runs",
      '[{"pid":12348,"created":null}]',
      "cleanup could not be confirmed",
      2,
    ],
  ])(
    "judges a tree that ended while taskkill worked by what is left: %s",
    async (_case, processes, message, activeResources) => {
      const child = Object.assign(new EventEmitter(), {
        pid: 12347,
        exitCode: null as number | null,
        signalCode: null,
        stdin: new PassThrough(),
        stdout: new PassThrough(),
        stderr: new PassThrough(),
        kill: vi.fn(() => false),
      })
      vi.mocked(spawn)
        .mockReset()
        .mockImplementation((command) => {
          if (command === process.execPath)
            return child as unknown as ChildProcess
          const query = Object.assign(new EventEmitter(), {
            stdout: new EventEmitter(),
            kill: vi.fn(),
          })
          queueMicrotask(() => {
            query.stdout.emit("data", processes)
            query.emit("close", 0, null)
          })
          return query as unknown as ChildProcess
        })
      vi.mocked(runWindowsTaskkillDetailed)
        .mockReset()
        .mockImplementation(async () => {
          setImmediate(() => {
            child.exitCode = 1
            child.emit("exit", 1, null)
            child.emit("close", 1, null)
          })
          return {
            status: "closed",
            code: 128,
            signal: null,
            errorPids: [12348],
          }
        })
      let directory = ""
      try {
        const running = nativeText.run({
          settings: {
            ...defaultSettings(),
            provider_instances: {
              test: {
                instanceId: "test",
                driver: "codex",
                enabled: true,
                config: { binaryPath: process.execPath },
                environment: [],
              },
            },
          },
          modelSelection: { instanceId: "test", model: "gpt-5.4" },
          prompt: "private context",
          schemaName: "threadTitle",
          timeoutMs: 100,
        })
        await expect(running).rejects.toThrow(message)
        directory = String(
          vi
            .mocked(spawn)
            .mock.calls.find(([command]) => command === process.execPath)![2]!
            .cwd
        )
        expect(nativeText.activeResourceCount()).toBe(activeResources)
        expect(runWindowsTaskkillDetailed).toHaveBeenCalledOnce()
      } finally {
        vi.restoreAllMocks()
        if (directory) await fs.rm(directory, { recursive: true, force: true })
      }
    }
  )
})
