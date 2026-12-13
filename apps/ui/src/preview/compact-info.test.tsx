// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import { TooltipProvider } from "@/components/ui/tooltip"
import { CompactDetails, CompactMeta, compactModel } from "./compact-info"
import { CompactSample } from "./compact-sample"
import { examples, sampleWorkspace } from "./demo"
import { sampleModel } from "./demo-providers"
import { initializeSampleSelection } from "./sample-context"
import { sampleTab } from "./sample-panes"

describe("Compact chat metadata", () => {
  it.each([
    ["anthropic/claude-sonnet-5", "Claude", "claude.svg"],
    ["gpt-6-mini", "OpenAI", "openai.svg"],
    ["gemini-3.8-pro", "Gemini", "gemini.svg"],
    ["grok-5", "Grok", "grok.svg"],
  ])("recognizes %s even behind a router", (id, name, file) => {
    const { icon } = compactModel(id, "openrouter")
    expect(icon.name).toBe(name)
    expect(icon.logo).toContain(file)
  })

  it("formats raw Gemini names and respects a configured model label", () => {
    expect(compactModel("gemini-3.8-pro").name).toBe("Gemini 3.8 Pro")
    expect(compactModel("gemini-3.8-pro", "google", "Custom").name).toBe(
      "Custom"
    )
  })

  it("uses the provider without claiming an unknown model or token count", () => {
    const model = compactModel(undefined, "codex")
    expect(model.icon.name).toBe("OpenAI")
    expect(model.icon.invertDark).toBe(true)
    const html = renderToStaticMarkup(
      <CompactMeta
        name={model.name}
        usage={null}
        workspace={{ projectName: "", projectPath: "C:\\Projects\\notes\\" }}
      />
    )
    expect(html).toContain(">notes<")
    expect(html).not.toContain("compact-context")
    expect(html).not.toContain("Branch")
  })

  it("distinguishes workspace and worktree without inventing a branch or context limit", () => {
    const workspace = {
      projectPath: "/demo/pulse",
      projectName: "Pulse",
      worktreePath: "/other/location",
    }
    const usage = { usedTokens: 12125 }
    const view = renderToStaticMarkup(
      <CompactDetails
        title="Review"
        model={compactModel("gpt-6-mini")}
        activity="Done"
        workspace={workspace}
        usage={usage}
      />
    )
    expect(view).toContain("/demo/pulse")
    expect(view).toContain("/other/location")
    expect(view).not.toContain("Branch")
    expect(view).toContain("12,125 context tokens")
    expect(view).not.toContain("%")
  })

  it("keeps a sample's timer and context in sync with its own picker", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    vi.useFakeTimers()
    const host = document.createElement("div")
    const root = createRoot(host)
    const id = 100
    const entry = examples[0]!
    const tab = sampleTab(id).id
    const render = (status: "working" | "done") =>
      act(() =>
        root.render(
          <TooltipProvider>
            <CompactSample
              button={{}}
              id={id}
              entry={entry}
              status={status}
              start={Date.now() - 62000}
            />
          </TooltipProvider>
        )
      )
    try {
      initializeSampleSelection(tab, sampleModel("GPT-6 Mini")!)
      render("working")
      expect(host.querySelector("time")?.textContent).toBe("1m 2s")
      expect(host.querySelector("img")?.alt).toBe("OpenAI")
      expect(
        host.querySelector(".compact-context")?.getAttribute("aria-label")
      ).toContain("400,000")
      expect(host.querySelector(".compact-repo")?.textContent).toContain(
        sampleWorkspace(entry).branch
      )
      act(() => {
        vi.advanceTimersByTime(1000)
      })
      expect(host.querySelector("time")?.textContent).toBe("1m 3s")
      act(() => initializeSampleSelection(tab, sampleModel("Sonnet 5.5")!))
      expect(host.querySelector("img")?.alt).toBe("Claude")
      expect(host.querySelector(".compact-model")?.textContent).toBe(
        "Sonnet 5.5"
      )
      expect(
        host.querySelector(".compact-context")?.getAttribute("aria-label")
      ).toContain("1,000,000")
      render("done")
      expect(host.querySelector("time")?.textContent).toBe(entry.time)
      expect(host.querySelector("[data-chat-ping=done]")).toBeTruthy()
    } finally {
      act(() => root.unmount())
      initializeSampleSelection(tab, {})
      vi.useRealTimers()
      vi.unstubAllGlobals()
    }
  })
})
