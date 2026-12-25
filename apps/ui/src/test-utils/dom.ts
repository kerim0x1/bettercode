import { vi } from "vitest"

/**
 * Browser APIs our components need and jsdom does not have. Call it in
 * `beforeEach`; `vi.unstubAllGlobals()` undoes it. A test about sizes, or
 * about the fallback for a missing API, needs its own stub instead.
 */
export function installDomStubs(): void {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  )
}
