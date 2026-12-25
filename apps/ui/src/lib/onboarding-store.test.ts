import { afterEach, describe, expect, it, vi } from "vitest"
import { useOnboardingStore } from "@/lib/onboarding-store"
import { toast } from "@/lib/toast"
import { getElectronApi } from "@/services/ipc-facade"

vi.mock("@/services/ipc-facade", () => ({ getElectronApi: vi.fn() }))

describe("finishing the onboarding", () => {
  afterEach(() => {
    vi.restoreAllMocks()
    useOnboardingStore.setState(useOnboardingStore.getInitialState())
  })

  it("says when the import failed", async () => {
    vi.mocked(getElectronApi).mockReturnValue({
      onboardingImport: async () => ({ ok: false, error: "Can't read it." }),
      onboardingComplete: async () => ({ ok: true }),
    } as unknown as ReturnType<typeof getElectronApi>)
    const error = vi.spyOn(toast, "error").mockReturnValue(1)
    useOnboardingStore.setState({ scanResult: {} as never })

    await useOnboardingStore.getState().complete()

    expect(error).toHaveBeenCalledOnce()
    expect(error.mock.calls[0]![1]?.description).toContain("Can't read it.")
    expect(useOnboardingStore.getState()).toMatchObject({
      done: true,
      importing: false,
    })
  })
})
