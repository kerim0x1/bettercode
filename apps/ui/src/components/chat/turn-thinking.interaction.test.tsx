// @vitest-environment jsdom
import { act, type ComponentProps } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ChatMessage } from "@betterc0de/schema"
import { openSourceTarget } from "@/lib/source-opener"
import { StreamingMessage } from "./streaming-message"
import { ChatMessageItem } from "./chat-message-item"
import { TurnThinking } from "./turn-thinking"

vi.mock("@/lib/ui-preview", () => ({ affectUI: true, demoAvailable: false }))
vi.mock("thinking-orbs", () => ({ ThinkingOrb: () => null }))
vi.mock("@/lib/source-opener", () => ({
  openSourceTarget: vi.fn(async () => true),
}))
vi.mock("@/components/ai-elements/streamdown-plugins", () => ({
  useStreamdownPlugins: () => ({}),
}))

const tool = {
  id: "s",
  name: "WebSearch",
  providerKind: "claude",
  input: { query: "Travel plans" },
  state: "output-available" as const,
  output: {
    results: Array.from({ length: 7 }, (_, index) => ({
      url: "https://example.com/" + index,
      title: "Guide " + index,
    })),
  },
}

const base: ComponentProps<typeof StreamingMessage> = {
  streamingText: "",
  streamingPlanText: "",
  streamingTools: [],
  streamingDiffs: [],
  streamingTasks: [],
  reasoningText: "",
  isReasoning: false,
  isPlanStreaming: false,
  chatMode: "agent",
  shimmerPhase: 0,
  onOpenPlanModal: () => {},
}

function saved(overrides: Partial<ChatMessage> = {}, showThinking = true) {
  const msg: ChatMessage = {
    id: "msg",
    role: "assistant",
    content: "The result",
    createdAt: "2026-12-01T10:00:00.000Z",
    ...overrides,
  }
  return (
    <ChatMessageItem
      msg={msg}
      idx={0}
      messages={[msg]}
      activeThreadId="thread"
      showThinking={showThinking}
      onRetry={() => {}}
      onOpenConfirm={() => {}}
      onOpenPlanModal={() => {}}
    />
  )
}

describe("Thinking in the redesigned transcript", () => {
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
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  const trail = () => host.querySelector<HTMLElement>("[data-thinking-state]")!
  const button = (selector: string) =>
    trail().querySelector<HTMLButtonElement>(selector)!

  it("keeps hooks and tool output closed until opened and respects manual toggles during updates", () => {
    const hook = {
      id: "start",
      kind: "hook.started",
      label: "Hook started: hooks.json",
      tone: "info" as const,
      providerKind: "codex",
      createdAt: "2026-12-01T10:00:00.000Z",
    }
    const props = {
      ...base,
      turnStartedAt: Date.now(),
      streamingWork: [
        hook,
        {
          ...hook,
          id: "end",
          kind: "hook.completed",
          label: "Hook completed",
          detail: "success",
          createdAt: "2026-12-01T10:00:00.262Z",
        },
      ],
    }
    const command = {
      id: "cmd",
      name: "Bash",
      input: { command: "npm test" },
      state: "input-available" as const,
      output: "Running suite 4",
    }
    const toggle = () =>
      host.querySelector<HTMLButtonElement>("[data-turn-steps] > button")!
    act(() => root.render(<StreamingMessage {...props} />))
    expect(toggle().textContent).toContain("2 steps")
    expect(toggle().textContent).toContain("262ms")
    expect(toggle().getAttribute("aria-expanded")).toBe("false")
    expect(host.querySelector("[data-step-list]")).toBeNull()
    act(() => toggle().click())
    expect(host.textContent).toContain(hook.label)
    act(() =>
      root.render(<StreamingMessage {...props} streamingTools={[command]} />)
    )
    expect(toggle().getAttribute("aria-expanded")).toBe("true")
    const output = host.querySelector<HTMLButtonElement>("[data-step-trigger]")!
    expect(output.getAttribute("aria-expanded")).toBe("false")
    act(() => output.click())
    expect(host.textContent).toContain("Running suite 4")
    const next = [
      { ...command, state: "output-available" as const, output: "Suite done" },
      { ...command, id: "next", input: { command: "npm run lint" } },
    ]
    act(() =>
      root.render(<StreamingMessage {...props} streamingTools={next} />)
    )
    expect(host.textContent).toContain("Suite done")
    expect(host.textContent).not.toContain("Running suite 4")
    act(() => toggle().click())
    act(() =>
      root.render(
        <StreamingMessage
          {...props}
          streamingTools={[...next, tool]}
          showToolDetails
          shellToolPartsExpanded
        />
      )
    )
    expect(toggle().getAttribute("aria-expanded")).toBe("false")
    act(() => toggle().click())
    expect(host.textContent).toContain("Running suite 4")
    act(() =>
      root.render(
        <StreamingMessage
          {...props}
          turnStartedAt={props.turnStartedAt + 5000}
          streamingTools={[command]}
          shellToolPartsExpanded
        />
      )
    )
    expect(toggle().getAttribute("aria-expanded")).toBe("false")
  })

  it("distinguishes preparation from provider thinking without restarting the clock", () => {
    vi.useFakeTimers()
    const turnStartedAt = Date.now()
    act(() =>
      root.render(
        <StreamingMessage {...base} turnStartedAt={turnStartedAt} preparing />
      )
    )
    act(() => vi.advanceTimersByTime(20100))
    expect(trail().querySelector('[role="status"]')?.textContent).toContain(
      "Preparing turn"
    )
    expect(trail().textContent).not.toContain("Thinking")
    act(() =>
      root.render(
        <StreamingMessage
          {...base}
          turnStartedAt={turnStartedAt}
          providerKind="codex"
        />
      )
    )
    expect(trail().querySelector('[role="status"]')?.textContent).toContain(
      "Thinking"
    )
    expect(trail().querySelector(".thought-time")?.textContent).toBe("20s")
  })

  it("counts time before any output without simulating sources or steps", () => {
    vi.useFakeTimers()
    act(() =>
      root.render(<StreamingMessage {...base} turnStartedAt={Date.now()} />)
    )
    expect(trail().getAttribute("data-thinking-state")).toBe("active")
    expect(trail().querySelector(".thought-row")).toBeNull()
    act(() => vi.advanceTimersByTime(5100))
    expect(trail().querySelector(".thought-time")?.textContent).toBe("5s")
    act(() =>
      root.render(<StreamingMessage {...base} streamingText="Good morning." />)
    )
    expect(trail()).toBeNull()
    expect(host.textContent).toContain("Good morning.")
  })

  it("keeps the footer grid active through output and replaces it with the saved clock", () => {
    vi.useFakeTimers()
    const turnStartedAt = Date.now()
    const footer = () => host.querySelector('[data-slot="live-working-timer"]')
    const grid = ".thought-grid[data-active]"
    act(() =>
      root.render(<StreamingMessage {...base} turnStartedAt={turnStartedAt} />)
    )
    expect(trail().querySelector(grid)).toBeTruthy()
    expect(footer()).toBeNull()

    const props = {
      ...base,
      turnStartedAt,
      streamingText: "Checking the file.",
    }
    act(() => root.render(<StreamingMessage {...props} isReasoning />))
    const icon = footer()?.querySelector(grid)
    expect(icon?.querySelectorAll("rect")).toHaveLength(9)
    expect(footer()?.querySelector('[role="status"]')?.textContent).toBe(
      "Thinking"
    )

    act(() => root.render(<StreamingMessage {...props} showThinking={false} />))
    act(() => vi.advanceTimersByTime(2500))
    expect(footer()?.querySelector(grid)).toBe(icon)
    expect(footer()?.querySelector('[role="status"]')?.textContent).toBe(
      "Working"
    )
    expect(footer()?.textContent).toContain("2.5s")

    act(() => root.render(saved({ usage: { durationMs: 2700 } })))
    expect(footer()).toBeNull()
    expect(host.querySelector(grid)).toBeNull()
    expect(host.querySelector("[data-answer-toolbar]")?.textContent).toContain(
      "Worked 2.7s"
    )
  })

  it("shows a real search before reasoning starts, then the current phase and the saved answer", () => {
    act(() =>
      root.render(
        <StreamingMessage
          {...base}
          streamingTools={[{ ...tool, state: "input-available" }]}
        />
      )
    )
    expect(trail().textContent).toContain("Searching")
    expect(trail().querySelectorAll(".thought-source")).toHaveLength(4)
    expect(trail().querySelector(".thought-finish")).toBeNull()
    const first = "Comparing routes"
    const second = "Checking dates"
    act(() =>
      root.render(
        <StreamingMessage
          {...base}
          isReasoning
          reasoningSegments={[
            { id: "first", text: first, startedAt: 1000, endedAt: 3000 },
          ]}
          reasoningText={second}
          streamingTools={[tool]}
        />
      )
    )
    expect(trail().textContent).toContain("Searched")
    expect(trail().textContent).toContain(first)
    expect(trail().querySelector('[aria-current="step"]')?.textContent).toBe(
      second
    )
    act(() =>
      root.render(
        saved({
          toolCalls: [tool],
          reasoning: first + "\n\n" + second,
          reasoningDurationMs: 7000,
        })
      )
    )
    expect(trail().querySelector(".thought-heading")?.textContent).toBe(
      "Worked for 7s"
    )
    expect(trail().querySelector('[aria-current="step"]')).toBeNull()
    expect(trail().textContent).toContain("Finished thinking")
    expect(trail().querySelectorAll(".thought-row")).toHaveLength(4)
    expect(host.querySelector("[data-turn-steps]")).toBeTruthy()
    expect(host.textContent).toContain("The result")
  })

  it("does not add completed reasoning time twice during a later search", () => {
    vi.useFakeTimers()
    const now = Date.now()
    act(() =>
      root.render(
        <StreamingMessage
          {...base}
          turnStartedAt={now - 7000}
          reasoningSegments={[
            {
              id: "s",
              startedAt: now - 6000,
              endedAt: now - 3000,
              text: "Checked references",
            },
          ]}
          streamingTools={[{ ...tool, state: "input-available" }]}
        />
      )
    )
    expect(trail().querySelector(".thought-time")?.textContent).toBe("7s")
  })

  it("expands only real sources, uses the source opener, and keeps tool controls independent", () => {
    act(() => root.render(saved({ toolCalls: [tool] })))
    expect(button(".thought-more").textContent).toBe("+3 more")
    act(() => button(".thought-more").click())
    expect(trail().querySelectorAll("a")).toHaveLength(7)
    expect(openSourceTarget).not.toHaveBeenCalled()
    act(() => button(".thought-source").click())
    expect(openSourceTarget).toHaveBeenCalledWith({
      kind: "external",
      url: "https://example.com/0",
    })
    act(() => button(".thought-more").click())
    expect(trail().querySelectorAll("a")).toHaveLength(4)
    act(() => button(".thought-heading").click())
    expect(button(".thought-heading").getAttribute("aria-expanded")).toBe(
      "false"
    )
    expect(host.querySelector("[data-turn-steps]")).toBeTruthy()
  })

  it("counts linked results, keeps queries distinct and exposes the source toggle to keyboards", () => {
    const queryOnly = {
      ...tool,
      id: "q",
      input: { query: "Connecting trains" },
      output: undefined,
    }
    act(() => root.render(saved({ toolCalls: [queryOnly] })))
    expect(trail().querySelector(".thought-count")).toBeNull()
    expect(trail().textContent).toContain("Connecting trains")
    expect(trail().querySelector("a")).toBeNull()
    act(() => root.render(saved({ toolCalls: [tool, queryOnly] })))
    expect(trail().textContent).toContain("Searched 7 sources")
    expect(trail().querySelector(".thought-count")?.textContent).toBe(
      "7 sources"
    )
    const toggle = button(".thought-more")
    const list = document.getElementById(toggle.getAttribute("aria-controls")!)!
    expect(list.querySelectorAll("a")).toHaveLength(4)
    expect(list.querySelector("a")?.getAttribute("aria-label")).toBe(
      "example.com – Guide 0"
    )
    expect(toggle.textContent).toBe("+4 more")
    act(() => toggle.click())
    expect(toggle.getAttribute("aria-expanded")).toBe("true")
    expect(list.querySelectorAll("a")).toHaveLength(7)
    expect(list.querySelectorAll("img")).toHaveLength(0)
  })

  it("does not mark a streamed introduction as the end of work during a running tool", () => {
    const props = {
      ...base,
      streamingText: "I’ll verify the release notes.",
      reasoningText: "Comparing versions",
      streamingTools: [
        {
          id: "run",
          name: "shell",
          state: "input-available",
          input: {},
          output: "partial",
        },
      ],
    }
    act(() => root.render(<StreamingMessage {...props} />))
    expect(trail().dataset.thinkingState).toBe("active")
    expect(trail().querySelector(".thought-finish")).toBeNull()
    expect(host.querySelector("[data-step-list]")).toBeNull()
    act(() =>
      root.render(
        <StreamingMessage
          {...props}
          streamingTools={[
            { ...props.streamingTools[0], state: "output-available" },
          ]}
        />
      )
    )
    expect(trail().dataset.thinkingState).toBe("finished")
  })

  it.each(["interrupted", "cancelled", "failed"] as const)(
    "restores a %s summary without showing a successful ending",
    (turnStatus) => {
      const msg = {
        content: "",
        reasoning: "Checked the files",
        reasoningDurationMs: 2000,
        turnStatus,
      }
      act(() => root.render(saved(msg)))
      const failed = turnStatus === "failed"
      expect(trail().dataset.thinkingState).toBe(failed ? "failed" : "stopped")
      expect(trail().textContent).toContain("2s")
      expect(trail().textContent).not.toContain("Finished thinking")
      act(() => root.render(saved(msg, false)))
      expect(trail()).toBeNull()
      expect(host.textContent).not.toContain(msg.reasoning)
      expect(host.textContent?.toLowerCase()).toContain("stopped before")
    }
  )

  it("respects the thinking preference for active and saved turns", () => {
    act(() =>
      root.render(
        <StreamingMessage
          {...base}
          showThinking={false}
          streamingTools={[tool]}
          reasoningText="Reason"
          isReasoning
        />
      )
    )
    expect(trail()).toBeNull()
    act(() =>
      root.render(saved({ toolCalls: [tool], reasoning: "Reason" }, false))
    )
    expect(trail()).toBeNull()
    expect(host.querySelector("[data-turn-steps]")).toBeTruthy()
  })

  it("preserves the full explanation, folded summary and user choice across updates", async () => {
    const props = {
      text: "## Comparing routes\nChecking two options",
      tools: [],
      work: [],
      showSummary: true,
    }
    act(() => root.render(<TurnThinking {...props} streaming reasoning />))
    expect(button(".thought-detail button").textContent).toBe(
      "Comparing routes"
    )
    await act(async () => button(".thought-detail button").click())
    expect(trail().textContent).toContain("Checking two options")
    act(() => button(".thought-heading").click())
    act(() =>
      root.render(
        <TurnThinking
          {...props}
          text={props.text + "\n\nSecond step"}
          durationMs={3100}
        />
      )
    )
    expect(button(".thought-heading").getAttribute("aria-expanded")).toBe(
      "false"
    )
    expect(button(".thought-heading").textContent).toContain("Comparing routes")
    act(() => button(".thought-heading").click())
    expect(trail().textContent).toContain("Second step")
  })

  it("keeps the newest steps visible and allows the earlier ones to be revealed", () => {
    const text = Array.from({ length: 9 }, (_, i) => "Step " + i).join("\n\n")
    act(() =>
      root.render(
        <TurnThinking text={text} tools={[]} work={[]} showSummary={false} />
      )
    )
    expect(trail().textContent).toContain("Step 8")
    expect(trail().textContent).not.toContain("Step 0")
    expect(button(".thought-earlier").textContent).toBe("Show 4 earlier steps")
    act(() => button(".thought-earlier").click())
    expect(trail().textContent).toContain("Step 0")
  })

  it("marks stopped work without misrepresenting an unsuccessful search", () => {
    act(() =>
      root.render(
        <TurnThinking
          text=""
          tools={[{ ...tool, state: "output-error" }]}
          work={[]}
          stopped
          showSummary={false}
        />
      )
    )
    expect(trail().textContent).toContain("Search failed")
    expect(trail().textContent).not.toContain("Finished thinking")
    expect(trail().querySelector(".thought-source")).toBeNull()
  })
})
