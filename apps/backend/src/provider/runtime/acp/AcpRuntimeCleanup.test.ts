import { describe, expect, it, vi } from "vitest"
import { AcpJsonRpcClient } from "./AcpJsonRpcClient"
import { createCursorAcpRuntime } from "../cursor/CursorAcpRuntime"
import { createGrokAcpRuntime } from "../grok-cli/GrokAcpRuntime"

describe("ACP runtime cleanup retention", () => {
  it("only forwards the idle hint after successful model discovery, never during a prompt", async () => {
    const spawn = vi
      .spyOn(AcpJsonRpcClient.prototype, "spawnChild")
      .mockResolvedValue(undefined)
    const call = vi.spyOn(AcpJsonRpcClient.prototype, "call")
    const close = vi
      .spyOn(AcpJsonRpcClient.prototype, "close")
      .mockResolvedValue(undefined)
    try {
      for (const active of [false, true]) {
        const runtime = createGrokAcpRuntime({
          settings: { binaryPath: "test-agent" },
          cwd: process.cwd(),
          clientInfo: { name: "test", version: "0" },
        })
        call
          .mockResolvedValueOnce({ protocolVersion: 1 })
          .mockResolvedValueOnce({
            sessionId: "probe",
            models: { availableModels: [{ modelId: "example" }] },
          })
        await runtime.start()
        let finish: (() => void) | undefined
        if (active) {
          call.mockImplementationOnce(
            () =>
              new Promise((resolve) => {
                finish = () => resolve({ stopReason: "cancelled" })
              })
          )
        }
        const prompt = active ? runtime.prompt({ prompt: [] }) : undefined
        if (active) await vi.waitFor(() => expect(finish).toBeDefined())
        await runtime.close({ idleModelProbe: true })
        finish?.()
        await prompt
      }
      expect(close.mock.calls).toEqual([[{ idle: true }], []])
    } finally {
      close.mockRestore()
      call.mockRestore()
      spawn.mockRestore()
    }
  })

  it("retains the Cursor client when failed startup cleanup must be retried", async () => {
    const startFailure = new Error("cursor spawn failed")
    const cleanupFailure = new Error("cursor client close failed")
    const spawnChild = vi
      .spyOn(AcpJsonRpcClient.prototype, "spawnChild")
      .mockRejectedValue(startFailure)
    const close = vi
      .spyOn(AcpJsonRpcClient.prototype, "close")
      .mockRejectedValueOnce(cleanupFailure)
      .mockResolvedValueOnce(undefined)
    const runtime = createCursorAcpRuntime({
      // Spawning is mocked, but the spawn-input guard requires an absolute path.
      settings: { binaryPath: process.execPath },
      cwd: process.cwd(),
      clientInfo: { name: "test", version: "0.0.0" },
    })

    try {
      await expect(runtime.start()).rejects.toMatchObject({
        name: "AggregateError",
        errors: [startFailure, cleanupFailure],
      })
      expect(
        (runtime as unknown as { client: AcpJsonRpcClient | null }).client
      ).toBeInstanceOf(AcpJsonRpcClient)

      await expect(runtime.close()).resolves.toBeUndefined()
      expect(
        (runtime as unknown as { client: AcpJsonRpcClient | null }).client
      ).toBeNull()
      expect(close.mock.calls).toEqual([[], []])
    } finally {
      spawnChild.mockRestore()
      close.mockRestore()
    }
  })

  it("retains the Grok client when failed startup cleanup must be retried", async () => {
    const startFailure = new Error("grok spawn failed")
    const cleanupFailure = new Error("grok client close failed")
    const spawnChild = vi
      .spyOn(AcpJsonRpcClient.prototype, "spawnChild")
      .mockRejectedValue(startFailure)
    const close = vi
      .spyOn(AcpJsonRpcClient.prototype, "close")
      .mockRejectedValueOnce(cleanupFailure)
      .mockResolvedValueOnce(undefined)
    const runtime = createGrokAcpRuntime({
      settings: { binaryPath: "grok" },
      cwd: process.cwd(),
      clientInfo: { name: "test", version: "0.0.0" },
    })

    try {
      await expect(runtime.start()).rejects.toMatchObject({
        name: "AggregateError",
        errors: [startFailure, cleanupFailure],
      })
      expect(
        (runtime as unknown as { client: AcpJsonRpcClient | null }).client
      ).toBeInstanceOf(AcpJsonRpcClient)

      await expect(runtime.close()).resolves.toBeUndefined()
      expect(
        (runtime as unknown as { client: AcpJsonRpcClient | null }).client
      ).toBeNull()
      expect(close.mock.calls).toEqual([[], []])
    } finally {
      spawnChild.mockRestore()
      close.mockRestore()
    }
  })
})
