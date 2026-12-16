import { afterEach, describe, expect, it, vi } from "vitest"
import { gitRun } from "./process"
import { invalidateStatusCache, listBranches, status } from "./status"

vi.mock("./process", () => ({ gitRun: vi.fn() }))
// Keep path and HEAD checks entirely in the microtask queue. No repository
// state or OS scheduling can change while the Git command is paused.
vi.mock("node:fs", () => ({
  default: {
    promises: {
      realpath: async (target: string) => target,
      stat: async () => ({ isDirectory: () => false }),
    },
  },
}))

describe("slow Git reads", () => {
  afterEach(async () => {
    vi.useRealTimers()
    vi.resetAllMocks()
    await invalidateStatusCache()
  })

  it.each(["status", "branches"])(
    "retries a failed %s immediately",
    async (kind) => {
      const read = kind === "status" ? status : listBranches
      const runner = vi
        .mocked(gitRun)
        .mockRejectedValueOnce(new Error("network drive unavailable"))
        .mockResolvedValueOnce({
          stdout: kind === "status" ? "# branch.head main\0" : "*\tmain\n",
          stderr: "",
        })
      await expect(read(process.cwd())).rejects.toThrow(
        "network drive unavailable"
      )
      await read(process.cwd())
      expect(runner).toHaveBeenCalledTimes(2)
    }
  )

  it.each(["status", "branches"])(
    "coalesces %s past its TTL until completion, then expires",
    async (kind) => {
      const cwd = process.cwd()
      const read = kind === "status" ? status : listBranches
      const output = {
        stdout: kind === "status" ? "# branch.head main\0" : "*\tmain\n",
        stderr: "",
      }
      let finish!: (value: typeof output) => void
      const runner = vi
        .mocked(gitRun)
        .mockResolvedValue(output)
        .mockReturnValueOnce(
          new Promise((resolve) => {
            finish = resolve
          })
        )
      vi.useFakeTimers({ toFake: ["Date"] })
      const first = read(cwd)
      await vi.waitFor(() => expect(runner).toHaveBeenCalledTimes(1))
      vi.setSystemTime(Date.now() + 10000)
      const second = read(cwd)
      await new Promise<void>((resolve) => setImmediate(resolve))
      expect(runner).toHaveBeenCalledTimes(1)
      finish(output)
      expect(await second).toBe(await first)
      expect(runner).toHaveBeenCalledTimes(1)
      vi.setSystemTime(Date.now() + 10000)
      await read(cwd)
      expect(runner).toHaveBeenCalledTimes(2)
    }
  )
})
