// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { MessageResponse } from "@/components/ai-elements/message"
import { AnswerHeading } from "./answer-heading"
import { ApprovalRequestContext } from "./approval-request-context"
import { ToolCallItem } from "./tool-call-item"
import { ToolCallGroup } from "./tool-call-group"

vi.mock("@/lib/ui-preview", () => ({ affectUI: true, demoAvailable: false }))
vi.mock("@/components/ai-elements/streamdown-plugins", () => ({
  useStreamdownPlugins: () => ({}),
}))
// Keep these interaction tests independent of the lazy syntax grammars.
vi.mock("@/components/ai-elements/code-block", () => ({
  useHighlightedTokens: () => null,
  CodeBlock: ({ code }: { code: string }) => <pre>{code}</pre>,
  CodeBlockContent: ({ code }: { code: string }) => <pre>{code}</pre>,
}))

describe("live conversation panels", () => {
  let host: HTMLDivElement
  let root: Root
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    host = document.createElement("div")
    document.body.append(host)
    root = createRoot(host)
  })
  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  })

  it("groups real tool names and only mounts copyable arguments and results for the selected step", async () => {
    const write = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal(
      "navigator",
      Object.create(navigator, { clipboard: { value: { writeText: write } } })
    )
    const input = { url: "https://example.test/pricing", timeout_ms: 8000 }
    const result = { status: 200, plans: ["Free", "Pro"] }
    const tools = [
      {
        id: "a",
        name: "search_web",
        kind: "web_search",
        durationMs: 1500,
        input: { query: "CRM pricing" },
        output: "2 results",
      },
      {
        id: "b",
        name: "fetch_page",
        durationMs: 1100,
        input: JSON.stringify(input),
        output: result,
      },
      {
        id: "c",
        name: "crm.list_deals",
        title: "Found four deals",
        durationMs: 1300,
        input: { stage: "review" },
        output: "4 open",
      },
    ]
    act(() => root.render(<ToolCallGroup tools={tools} showGenericOutput />))
    const button = host.querySelector<HTMLButtonElement>(
      "[data-turn-steps] > button"
    )!
    expect(button.textContent).toContain("Used 3 tools")
    expect(button.textContent).toContain("3.9s")
    expect(
      button.querySelectorAll(".ui-tcl-group__stack .ui-tcl__icon")
    ).toHaveLength(3)
    expect(host.querySelector("[data-step-list]")).toBeNull()
    act(() => button.click())
    const triggers = host.querySelectorAll<HTMLButtonElement>(
      "[data-step-trigger]"
    )
    expect(
      [...host.querySelectorAll("[data-step-name]")].map((el) => el.textContent)
    ).toEqual(tools.map((t) => t.name))
    expect(triggers[0]?.textContent).toContain(
      "Searched the web for CRM pricing"
    )
    expect(triggers[1]?.textContent).toContain("Read example.test/pricing")
    expect(host.textContent).not.toContain("timeout_ms")
    act(() => triggers[1]!.click())
    expect(host.querySelector(".ui-tcl__code")?.textContent).toBe(
      JSON.stringify(input, null, 2)
    )
    expect(host.querySelector(".ui-tcl__t-num")?.textContent).toBe("8000")
    expect(host.querySelector("[data-step-output]")?.textContent).toContain(
      "Free"
    )
    for (const label of ["arguments", "output"]) {
      const copy = host.querySelector<HTMLButtonElement>(
        '[aria-label="Copy ' + label + '"]'
      )!
      await act(async () => copy.click())
    }
    expect(write.mock.calls.map(([text]) => JSON.parse(text))).toEqual([
      input,
      result,
    ])
    act(() => triggers[2]!.click())
    expect(triggers[1]!.getAttribute("aria-expanded")).toBe("false")
    expect(host.textContent).not.toContain("timeout_ms")
    expect(host.textContent).toContain("4 open")
  })
  it("keeps live errors collapsed and generic results behind the visibility preference", () => {
    const tc = {
      id: "lookup",
      name: "product.lookup",
      input: { id: 123 },
      state: "input-available",
    }
    act(() => root.render(<ToolCallItem tc={tc} streaming />))
    const trigger = host.querySelector<HTMLButtonElement>(
      "[data-step-trigger]"
    )!
    expect(trigger.getAttribute("aria-expanded")).toBe("false")
    act(() =>
      root.render(
        <ToolCallItem
          tc={{ ...tc, state: "output-error", error: "Failed to load" }}
        />
      )
    )
    expect(trigger.getAttribute("aria-expanded")).toBe("false")
    expect(host.querySelector(".ui-tcl__sections")).toBeNull()
    act(() =>
      root.render(
        <ToolCallItem
          tc={{
            ...tc,
            state: "output-available",
            output: { value: "sample-result" },
          }}
        />
      )
    )
    act(() => trigger.click())
    expect(host.querySelector("[data-step-output]")).toBeNull()
    expect(host.querySelector(".ui-tcl__code")).toBeNull()
    expect(host.textContent).toContain("Generic Tool Output is off")
  })

  it("opens a full result outside the scroll container and returns focus on Escape", async () => {
    const preview = "a".repeat(16000)
    const result = preview + "\nLast line of the saved result"
    act(() =>
      root.render(
        <ToolCallItem
          tc={{
            id: "read",
            name: "Read",
            input: { file_path: "report.txt" },
            output: result,
            outputPreview: preview,
            outputTruncated: true,
            state: "output-available",
          }}
        />
      )
    )
    const step = host.querySelector<HTMLButtonElement>("[data-step-trigger]")!
    expect(step.getAttribute("aria-expanded")).toBe("false")
    act(() => step.click())
    expect(step.getAttribute("aria-expanded")).toBe("true")
    expect(host.textContent).not.toContain("Last line")
    const open = host.querySelector<HTMLButtonElement>(
      '[aria-label="Open the full output"]'
    )!
    open.focus()
    await act(async () => open.click())
    const modal = document.querySelector<HTMLElement>('[role="dialog"]')!
    expect(host.contains(modal)).toBe(false)
    expect(modal.textContent).toContain("Last line of the saved result")
    expect(modal.querySelector('[aria-label="Copy output"]')).toBeTruthy()
    await act(async () => {
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
      )
    })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    expect(document.activeElement).toBe(open)
  })

  it("uses the recorded model name and keeps concealed code out of the preview", async () => {
    await act(async () =>
      root.render(
        <>
          <AnswerHeading modelId="custom-local-model" />
          <MessageResponse concealCodeBlocks>
            {"~~~ts\nconst first = 12\n~~~"}
          </MessageResponse>
        </>
      )
    )
    expect(host.querySelector("[data-answer-heading]")?.textContent).toContain(
      "custom-local-model"
    )
    expect(host.textContent).toContain("Code concealed")
    expect(host.textContent).not.toContain("const first")
    const reveal = host.querySelector<HTMLButtonElement>(
      '[aria-label="Show concealed code"]'
    )!
    await act(async () => reveal.click())
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
      "const first"
    )
  })

  it("keeps the complete approval target and visualizes direction controls", () => {
    const command = "echo " + "x".repeat(2001) + " \u202Eend"
    act(() =>
      root.render(
        <ApprovalRequestContext
          compact
          approval={{
            requestId: "approval",
            providerKind: "codex",
            input: { command, cwd: "/root/\u200Bproject" },
            blockedPath: "/docs/\u202Etxt",
            createdAt: "2026-09-01T10:00:00Z",
          }}
        />
      )
    )
    const review = host.querySelector<HTMLElement>(
      '[aria-label="Command awaiting approval"]'
    )!
    expect(review.tabIndex).toBe(0)
    expect(review.textContent).toBe(command.replace("\u202E", "<U+202E>"))
    expect(host.textContent).toContain("/root/<U+200B>project")
    expect(host.textContent).toContain("/docs/<U+202E>txt")
  })
})
