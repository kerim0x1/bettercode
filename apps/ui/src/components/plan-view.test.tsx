// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { parsePlan, PlanModal } from "./plan-view"

vi.mock("@/components/ai-elements/message", () => ({
  MessageResponse: () => null,
}))

const plan = [
  "# Add rate limiting",
  "",
  "## Summary",
  "Protect the login route.",
  "",
  "1. Add the middleware",
  "2. Cover it with tests",
  "",
  "```bash",
  "npm test -- --run",
  "```",
  "",
  "## Assumptions",
  "- No new dependency",
].join("\n")

describe("plan dialog", () => {
  let host: HTMLElement
  let root: Root
  const execute = vi.fn()
  const close = vi.fn()
  beforeEach(async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    host = document.body.appendChild(document.createElement("section"))
    root = createRoot(host)
    await act(async () =>
      root.render(
        <PlanModal
          open
          onClose={close}
          content={`Here it is.\n<proposed_plan>\n${plan}\n</proposed_plan>`}
          onExecute={execute}
        />
      )
    )
  })
  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    vi.clearAllMocks()
    vi.unstubAllGlobals()
  })

  const button = (label: string) =>
    [...document.querySelectorAll("button")].find(
      (item) =>
        item.getAttribute("aria-label") === label ||
        item.textContent?.trim() === label
    )!
  const click = (label: string) => act(async () => button(label).click())

  it("executes the plan as it was written", async () => {
    await click("Execute Plan")
    expect(execute).toHaveBeenCalledWith(plan)
  })

  it("adds an edited checklist to the whole plan", async () => {
    await click("Mark task as done")
    await click("Execute Plan")
    expect(execute).toHaveBeenCalledWith(
      [
        plan,
        "",
        "## Checklist (edited by the user, replaces the steps above)",
        "",
        "### Tasks",
        "- [x] Add the middleware",
        "- [ ] Cover it with tests",
      ].join("\n")
    )
  })

  it("cancels only the edit of a step on Escape", async () => {
    await click("Mark task as done")
    await click("Edit task")
    const field = document.activeElement as HTMLInputElement
    expect(field.value).toBe("Add the middleware")
    const escape = () =>
      act(async () => {
        document.activeElement!.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Escape",
            bubbles: true,
            cancelable: true,
          })
        )
      })
    await escape()
    expect(close).not.toHaveBeenCalled()
    expect(field.isConnected).toBe(false)
    expect(button("Mark task as not done")).toBeDefined()

    await escape()
    expect(close).toHaveBeenCalledTimes(1)
  })
})

describe("parsePlan", () => {
  const code = [
    "```bash",
    "# install redis first",
    "curl http://localhost:3000/health",
    "if ready; then",
    "    npm test",
    "fi",
    "1. not a step",
    "```",
  ].join("\n")

  it("leaves code blocks alone", () => {
    const parsed = parsePlan(
      `# Add rate limiting\n\nCheck it like this:\n\n${code}\n\n1. Add the middleware`
    )
    expect(parsed.title).toBe("Add rate limiting")
    expect(parsed.previewContent).toContain(code)
    expect(parsed.sections.flatMap((s) => s.steps.map((t) => t.text))).toEqual([
      "Add the middleware",
    ])
    expect(parsed.links).toEqual([])
  })

  it("ends a block only at a fence of its own kind", () => {
    const parsed = parsePlan(
      "~~~\n```\n# comment\n~~~\n# Real title\n## Tasks\n- [ ] One"
    )
    expect(parsed.title).toBe("Real title")
    expect(parsed.sections).toHaveLength(1)
  })

  it("keeps nested lists and addresses inside inline code", () => {
    const parsed = parsePlan(
      [
        "# Plan A",
        "- Backend",
        "    - Add the route, see https://example.com/spec",
        "- Run `curl http://localhost:3000/health`",
        "# Appendix",
      ].join("\n")
    )
    expect(parsed.title).toBe("Plan A")
    expect(parsed.previewContent).toContain(
      "- Backend\n    - Add the route, see\n- Run `curl http://localhost:3000/health`"
    )
    // Addresses in the text move to the list of links, as before.
    expect(parsed.links.map((link) => link.href)).toContain(
      "https://example.com/spec"
    )
  })
})
