// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { useOnboardingStore } from "@/lib/onboarding-store"
import { DetectStep } from "./step-detect"

const probe = vi.hoisted(() => vi.fn())
vi.mock("@/services/backend/providersApi", () => ({ getCliStatus: probe }))

const initial = useOnboardingStore.getState()

let host: HTMLElement
let root: Root
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  host = document.body.appendChild(document.createElement("section"))
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  useOnboardingStore.setState(initial, true)
  vi.unstubAllGlobals()
})

it("stops the spinners when the CLI check fails", async () => {
  let fail = (_reason: Error) => {}
  probe.mockReturnValue(new Promise((_resolve, reject) => (fail = reject)))
  act(() => root.render(<DetectStep />))
  await act(() => useOnboardingStore.getState().startScan())
  // The other scan is over, this one is not.
  expect(host.querySelectorAll(".animate-spin")).toHaveLength(5)

  await act(async () => fail(new Error("offline")))
  expect(host.querySelectorAll(".animate-spin")).toHaveLength(0)
  expect(host.textContent).toContain("Not checked")
})
