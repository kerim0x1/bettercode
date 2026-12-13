// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  planRestore,
  restorePoint,
  type RestorePlan,
  type RestoreScope,
} from "@/lib/restore-point"
import { toast } from "@/lib/toast"
import RestorePointDialog from "./restore-point-dialog"

vi.mock("@/lib/restore-point", async (original) => ({
  ...(await original<typeof import("@/lib/restore-point")>()),
  planRestore: vi.fn(),
  restorePoint: vi.fn(),
}))
vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), action: vi.fn() },
}))

const plan: RestorePlan = {
  target: {
    kind: "restore-point",
    threadId: "thread",
    messageId: "reply",
    imported: false,
    initialScope: "chat",
  },
  title: "Test conversation",
  timestamp: "2026-12-01T10:00:00.000Z",
  workspace: "/workspace/" + "nested/".repeat(12) + "chosen-project",
  lastMessageId: "end",
  laterCount: 2,
  files: { kind: "git", point: { turnCount: 2, checkpointRef: "ref2" } },
}

function radio(scope: RestoreScope) {
  return document.querySelector<HTMLInputElement>(
    'input[type="radio"][value="' + scope + '"]'
  )!
}

function button(name: string) {
  const found = Array.from(document.querySelectorAll("button")).find(
    (item) => item.textContent?.trim() === name
  )
  if (!found) throw new Error("Missing button " + name)
  return found
}

function description(element: Element) {
  return document.getElementById(element.getAttribute("aria-describedby")!)!
    .textContent
}

function press(key: string) {
  act(() => {
    document.activeElement!.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })
    )
  })
}

describe("restore point dialog", () => {
  let host: HTMLDivElement
  let root: Root
  const clear = vi.fn()

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    vi.clearAllMocks()
    vi.mocked(planRestore).mockResolvedValue(plan)
    vi.mocked(restorePoint).mockResolvedValue(null)
    host = document.createElement("div")
    document.body.append(host)
    root = createRoot(host)
  })

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  })

  async function render(target = plan.target) {
    await act(async () => {
      root.render(<RestorePointDialog target={target} onClear={clear} />)
    })
  }

  it.each([
    ["chat", "Restore chat"],
    ["code", "Restore code"],
    ["both", "Restore both"],
  ] as const)(
    "requires confirmation before restoring %s",
    async (scope, action) => {
      await render()
      expect(radio("chat").checked).toBe(true)
      act(() => radio(scope).closest("label")!.click())
      expect(radio(scope).checked).toBe(true)
      expect(restorePoint).not.toHaveBeenCalled()
      await act(async () => button(action).click())
      expect(restorePoint).toHaveBeenCalledExactlyOnceWith(plan, scope)
      expect(toast.success).toHaveBeenCalledOnce()
      expect(clear).toHaveBeenCalledOnce()
    }
  )

  it("moves focus with the selection, announces consequences and cancels with Escape", async () => {
    await render({ ...plan.target, initialScope: "both" })
    expect(document.activeElement).toBe(radio("both"))
    expect(description(radio("both"))).toContain("delete 2 later messages")
    expect(description(button("Restore both"))).toContain(
      "terminals will close"
    )
    press("ArrowDown")
    expect(document.activeElement).toBe(radio("chat"))
    expect(description(button("Restore chat"))).toContain("cannot be recovered")
    press("ArrowRight")
    expect(document.activeElement).toBe(radio("code"))
    expect(radio("code").checked).toBe(true)
    const notice = description(button("Restore code"))
    expect(notice).toContain(plan.workspace)
    expect(notice).toContain("Close project terminals")
    expect(notice).toContain("untracked files unless Git ignores them")
    press("End")
    expect(radio("both").checked).toBe(true)
    press("Home")
    expect(radio("chat").checked).toBe(true)
    press("Escape")
    expect(clear).toHaveBeenCalledOnce()
    expect(restorePoint).not.toHaveBeenCalled()
  })

  it("keeps the permanent deletion warning visible without a file checkpoint", async () => {
    vi.mocked(planRestore).mockResolvedValueOnce({
      ...plan,
      files: { kind: "unavailable", reason: "No checkpoint." },
    })
    await render()
    expect(radio("both").disabled).toBe(true)
    expect(radio("code").disabled).toBe(true)
    press("ArrowUp")
    expect(document.activeElement).toBe(radio("chat"))
    const notice = description(button("Restore chat"))
    expect(notice).toContain("No checkpoint.")
    expect(notice).toContain("cannot be recovered")
    act(() => button("Cancel").click())
    expect(clear).toHaveBeenCalledOnce()
    expect(restorePoint).not.toHaveBeenCalled()
  })

  it("never substitutes a different action when the requested scope is unavailable", async () => {
    vi.mocked(planRestore).mockResolvedValueOnce({
      ...plan,
      laterCount: 0,
      files: { kind: "snapshot", id: "local", count: 1 },
    })
    await render({ ...plan.target, initialScope: "both" })
    expect(radio("both").disabled).toBe(true)
    expect(radio("chat").disabled).toBe(true)
    expect(radio("code").checked).toBe(false)
    expect(button("Restore").disabled).toBe(true)
    act(() => radio("code").click())
    const notice = description(button("Restore code"))
    expect(notice).toContain("captured file")
    expect(notice).not.toContain("safety snapshot")
    expect(restorePoint).not.toHaveBeenCalled()
  })

  it("keeps confirmation disabled while checking the reply and on lookup errors", async () => {
    const pending = Promise.withResolvers<RestorePlan>()
    vi.mocked(planRestore).mockReturnValueOnce(pending.promise)
    await render()
    expect(document.querySelector('[role="status"]')?.textContent).toContain(
      "Checking"
    )
    expect(button("Restore").disabled).toBe(true)
    await act(async () => pending.reject(new Error("Chat changed.")))
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      "Chat changed."
    )
    expect(button("Restore").disabled).toBe(true)
    expect(restorePoint).not.toHaveBeenCalled()
  })

  it("blocks duplicates and dismissal until the action settles and lets the user retry", async () => {
    const pending = Promise.withResolvers<string | null>()
    vi.mocked(restorePoint)
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce("safety")
    await render()
    act(() => radio("code").click())
    const confirm = button("Restore code")
    act(() => {
      confirm.click()
      confirm.click()
    })
    expect(restorePoint).toHaveBeenCalledExactlyOnceWith(plan, "code")
    expect(confirm.disabled).toBe(true)
    expect(button("Cancel").disabled).toBe(true)
    expect(document.querySelector("input:enabled")).toBeNull()
    press("Escape")
    expect(clear).not.toHaveBeenCalled()
    await act(async () => pending.reject(new Error("Project busy.")))
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      "Project busy."
    )
    expect(clear).not.toHaveBeenCalled()
    expect(button("Restore code").disabled).toBe(false)
    await act(async () => button("Restore code").click())
    expect(restorePoint).toHaveBeenCalledTimes(2)
    expect(toast.action).toHaveBeenCalledOnce()
    expect(clear).toHaveBeenCalledOnce()
  })
})
