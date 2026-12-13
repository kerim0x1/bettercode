// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { MessageResponse } from "@/components/ai-elements/message"
import { AnswerHeading } from "./answer-heading"
import { ApprovalRequestContext } from "./approval-request-context"
import { ToolCallItem } from "./tool-call-item"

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
