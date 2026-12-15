// @vitest-environment jsdom
import { act, type ComponentProps } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { emptyAutomationDraft } from "@/lib/automations"
import { AutomationEditor } from "./automation-editor"

const api = vi.hoisted(() => ({
  generateAutomationDraft: vi.fn(),
  createAutomation: vi.fn(),
  updateAutomation: vi.fn(),
}))
vi.mock("@/services/backend/automations-api", () => api)
vi.mock("@/components/dialogs/confirm-provider", () => ({
  useConfirm: () => vi.fn(),
}))
vi.mock("./automation-model-fields", () => ({
  AutomationModelFields: () => null,
}))
vi.mock("./automation-project-field", () => ({
  AutomationProjectField: ({ value }: { value: string }) => (
    <span>{value}</span>
  ),
}))
vi.mock("@/lib/chat-store", () => ({
  useChatStore: (select: (state: unknown) => unknown) =>
    select({
      threads: [
        {
          id: "empty",
          title: "Empty draft",
          projectName: "Empty",
          projectPath: "/empty",
          messages: [],
        },
        {
          id: "saved",
          title: "Build failures",
          projectName: "Tools",
          projectPath: "/tools",
          messages: [],
          messageCount: 6,
          updatedAt: "2026-03-01",
        },
      ],
    }),
}))

const proposal = {
  name: "Monitor CI",
  prompt: "Summarize failed checks.",
  trigger: {
    type: "schedule",
    schedule: { kind: "interval", every: 2, unit: "hours" },
  },
}
const now = new Date(2026, 11, 14)
const initial = emptyAutomationDraft(now, {
  projectPath: "/active",
  providerKind: "codex",
  modelId: "test",
})

describe("automation creation", () => {
  let host: HTMLDivElement
  let root: Root
  const onSaved = vi.fn()
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    )
    Object.defineProperty(Element.prototype, "scrollIntoView", {
      value: vi.fn(),
      configurable: true,
    })
    api.generateAutomationDraft.mockReset().mockResolvedValue(proposal)
    api.createAutomation
      .mockReset()
      .mockResolvedValue({ automation: { id: "saved" } })
    onSaved.mockReset()
    host = document.createElement("div")
    document.body.append(host)
    root = createRoot(host)
  })
  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
    Reflect.deleteProperty(Element.prototype, "scrollIntoView")
    vi.unstubAllGlobals()
  })
  async function render(
    extra: Partial<ComponentProps<typeof AutomationEditor>> = {}
  ) {
    await act(async () =>
      root.render(
        <AutomationEditor
          mode="create"
          automationId={null}
          initial={initial}
          projects={[]}
          now={now}
          secretConfigured={false}
          onCancel={() => root.render(null)}
          onSaved={onSaved}
          {...extra}
        />
      )
    )
  }
  function button(name: string) {
    const found = Array.from(host.querySelectorAll("button")).find(
      (el) =>
        el.textContent?.trim() === name ||
        el.getAttribute("aria-label") === name
    )
    if (!found) throw new Error("Missing button " + name)
    return found
  }
  async function click(name: string) {
    await act(async () => button(name).click())
  }
  async function type(
    el: HTMLInputElement | HTMLTextAreaElement,
    value: string
  ) {
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        Object.getPrototypeOf(el),
        "value"
      )!.set!.call(el, value)
      el.dispatchEvent(new Event("input", { bubbles: true }))
    })
  }
  const input = () => host.querySelector("textarea")!

  it("uses a saved chat by ID, lets the user edit the suggestion, and saves only on confirmation", async () => {
    await render()
    expect(button("Generate draft").disabled).toBe(true)
    await click("Add chat context")
    const choices = document.querySelectorAll<HTMLElement>('[role="option"]')
    expect(choices).toHaveLength(1)
    expect(choices[0].textContent).toContain("Build failures")
    await act(async () => choices[0].click())
    await type(input(), "Check CI every two hours")
    await click("Generate draft")
    expect(api.generateAutomationDraft).toHaveBeenCalledWith(
      { request: "Check CI every two hours", threadId: "saved" },
      expect.any(AbortSignal)
    )
    expect(host.textContent).toContain("/tools")
    expect(host.textContent).toContain("Every 2 hours")
    expect(input().value).toBe(proposal.prompt)
    expect(host.querySelector("input")!.value).toBe(proposal.name)
    await type(input(), "Only report flaky tests.")
    await click("1. Describe")
    expect(input().value).toBe("Check CI every two hours")
    expect(host.textContent).toContain("Build failures")
    await click("Return to draft")
    expect(input().value).toBe("Only report flaky tests.")
    expect(api.createAutomation).not.toHaveBeenCalled()
    await click("Create automation")
    expect(api.createAutomation).toHaveBeenCalledWith(
      expect.objectContaining({
        name: proposal.name,
        prompt: "Only report flaky tests.",
        projectPath: "/tools",
        trigger: proposal.trigger,
        permissionLevel: initial.permissionLevel,
        runLocation: "local",
        modelId: "test",
      })
    )
    expect(onSaved).toHaveBeenCalledWith({ id: "saved" })
  })

  it("supports a chat-free draft, preserving the request after a failure", async () => {
    await render()
    api.generateAutomationDraft.mockRejectedValueOnce(
      new Error("Please try again.")
    )
    await click("Summarize yesterday’s commits every weekday at 9 AM.")
    const request = input().value
    await click("Generate draft")
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(
      "Please try again."
    )
    expect(input().value).toBe(request)
    expect(api.generateAutomationDraft).toHaveBeenCalledWith(
      { request },
      expect.any(AbortSignal)
    )
    await act(async () => {
      input().dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          ctrlKey: true,
          bubbles: true,
        })
      )
    })
    expect(host.textContent).toContain("/active")
    expect(input().value).toBe(proposal.prompt)
    expect(api.createAutomation).not.toHaveBeenCalled()
  })

  it("moves typed instructions into the manual editor without a model call", async () => {
    await render()
    await type(input(), "Inspect changes.")
    await click("Set up manually")
    expect(input().value).toBe("Inspect changes.")
    expect(api.generateAutomationDraft).not.toHaveBeenCalled()
    expect(api.createAutomation).not.toHaveBeenCalled()
  })

  it("aborts pending requests when leaving and ignores late replies", async () => {
    const deferred = Promise.withResolvers<typeof proposal>()
    api.generateAutomationDraft.mockReturnValueOnce(deferred.promise)
    await render()
    await type(input(), "Review")
    await click("Generate draft")
    expect(button("Drafting…").disabled).toBe(true)
    await click("Cancel")
    expect(api.generateAutomationDraft.mock.calls[0][1].aborted).toBe(true)
    await act(async () => deferred.resolve(proposal))
    expect(host.textContent).toBe("")
    expect(api.createAutomation).not.toHaveBeenCalled()
  })

  it.each([
    { mode: "edit" as const, automationId: "saved" },
    { workflow: true },
  ])("opens the existing form directly for %o", async (extra) => {
    await render(extra)
    expect(host.textContent).not.toContain("Generate draft")
    expect(host.querySelector("input")).toBeTruthy()
  })
})
