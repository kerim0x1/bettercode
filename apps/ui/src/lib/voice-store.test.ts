import { beforeEach, describe, expect, it, vi } from "vitest"
import { handleError } from "@/lib/errors"
import { getSettings, updateSettings } from "@/services/backend/coreApi"
import { useVoiceStore } from "./voice-store"

vi.mock("@/lib/errors", () => ({ handleError: vi.fn() }))
vi.mock("@/services/backend/coreApi", () => ({
  getSettings: vi.fn(),
  updateSettings: vi.fn(),
}))

const stored = {
  deepgram_api_key: { configured: true, storage: "encrypted" },
  voice_language: "de",
  voice_mic_device_id: "default",
}
const cleared = {
  ...stored,
  deepgram_api_key: { configured: false, storage: "encrypted" },
}

function deferredSettings() {
  let resolve!: (value: Record<string, unknown>) => void
  let reject!: (error: Error) => void
  const promise = new Promise<Record<string, unknown>>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

describe("voice settings", () => {
  beforeEach(() => {
    vi.resetAllMocks()
    useVoiceStore.setState(useVoiceStore.getInitialState(), true)
  })

  it("retries initialization and infers cloud mode for a previously stored key", async () => {
    vi.mocked(getSettings)
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(stored)
    const { init } = useVoiceStore.getState()
    await init()
    expect(useVoiceStore.getState()).toMatchObject({
      loaded: false,
      loadFailed: true,
    })
    await Promise.all([init(), init()])
    expect(getSettings).toHaveBeenCalledTimes(2)
    expect(useVoiceStore.getState()).toMatchObject({
      loaded: true,
      loadFailed: false,
      deepgramReady: true,
      deepgramStorage: "encrypted",
      voiceEngine: "deepgram",
      voiceLanguage: "de",
    })
  })

  it("publishes only the confirmed settings and ignores a late startup read", async () => {
    const delayed = deferredSettings()
    vi.mocked(getSettings).mockReturnValueOnce(delayed.promise)
    vi.mocked(updateSettings).mockResolvedValueOnce(stored)
    const { init, update } = useVoiceStore.getState()
    const startup = init()
    const snapshots: string[] = []
    const stop = useVoiceStore.subscribe((s) =>
      snapshots.push(JSON.stringify(s))
    )
    try {
      await update({ deepgramApiKey: "  synthetic-key  ", voiceLanguage: "en" })
      delayed.resolve(cleared)
      await startup
    } finally {
      stop()
    }
    expect(updateSettings).toHaveBeenCalledWith({
      deepgram_api_key: { set: "synthetic-key" },
      voice_language: "en",
    })
    expect(snapshots.join("")).not.toContain("synthetic-key")
    expect(useVoiceStore.getState()).toMatchObject({
      deepgramConfigured: true,
      voiceLanguage: "de",
      micDeviceId: "default",
    })
  })

  it("keeps the previous saved key on failure and orders overlapping changes", async () => {
    const save = deferredSettings()
    vi.mocked(getSettings).mockResolvedValueOnce(stored)
    vi.mocked(updateSettings)
      .mockReturnValueOnce(save.promise)
      .mockResolvedValueOnce(cleared)
    const { init, update } = useVoiceStore.getState()
    await init()
    const first = update({ deepgramApiKey: "synthetic-replacement" })
    const second = update({ deepgramApiKey: "" })
    await Promise.resolve()
    expect(updateSettings).toHaveBeenCalledTimes(1)
    expect(useVoiceStore.getState().deepgramConfigured).toBe(true)
    save.reject(new Error("synthetic-replacement"))
    await expect(first).rejects.toThrow("could not be saved")
    expect(vi.mocked(handleError).mock.calls[0]?.[0]).toMatchObject({
      message: expect.not.stringContaining("synthetic-replacement"),
    })
    await second
    expect(updateSettings).toHaveBeenLastCalledWith({
      deepgram_api_key: { clear: true },
    })
    expect(useVoiceStore.getState().deepgramConfigured).toBe(false)
  })

  it("does not claim that a missing key was saved", async () => {
    vi.mocked(updateSettings).mockResolvedValueOnce(cleared)
    await expect(
      useVoiceStore.getState().update({ deepgramApiKey: "synthetic-key" })
    ).rejects.toThrow("could not be saved")
    expect(useVoiceStore.getState().deepgramReady).toBe(false)
  })
})
