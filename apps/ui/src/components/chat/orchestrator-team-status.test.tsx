// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { orchestratorSessionSchema } from "@betterc0de/schema"
import { useChatStore } from "@/lib/chat-store"
import { loadThreads } from "@/services/backend/coreApi"
import { getOrchestratorStatus } from "@/services/backend/orchestratorApi"
import { OrchestratorTeamStatus } from "./orchestrator-team-status"

vi.mock("@/hooks/use-providers", () => ({ useProviders: () => [] }))
vi.mock("@/services/backend/coreApi", () => ({
  loadThreads: vi.fn(async () => []),
}))
vi.mock("@/services/backend/orchestratorApi", () => ({
  getOrchestratorStatus: vi.fn(),
}))

const createdAt = "2026-01-01T10:00:00Z"
const session = orchestratorSessionSchema.parse({
  threadId: "lead",
  projectPath: "/work",
  status: "ready",
  permissionLevel: "read-only",
  mode: "chat",
  promptMessageId: "ask",
  createdAt,
  team: {
    main: {
      providerKind: "codex",
      providerInstanceId: "codex",
      modelId: "gpt-6.3-astra",
    },
    members: [
      {
        id: "worker",
        providerKind: "antigravity",
        providerInstanceId: "agy",
        modelId: "neon",
        name: "Gemini 4 Neon",
        role: "Assistant",
      },
    ],
  },
  jobs: [
    {
      id: "first",
      memberId: "worker",
      threadId: "child",
      name: "Neon 1",
      task: "Say hello",
      status: "completed",
      createdAt,
      finishedAt: "2026-01-01T10:00:06.900Z",
      error: null,
      output: "",
      truncated: false,
    },
  ],
})

describe("Sub Agents transcript panel", () => {
  let root: Root
  let host: HTMLDivElement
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
    useChatStore.setState({
      ...useChatStore.getInitialState(),
      settingsByThread: {
        lead: { orchestration: { enabled: true, providers: ["antigravity"] } },
      },
    })
    vi.mocked(getOrchestratorStatus).mockResolvedValue(session)
    host = document.createElement("div")
    document.body.append(host)
    root = createRoot(host)
  })
  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })
  const render = () =>
    act(async () => root.render(<OrchestratorTeamStatus threadId="lead" />))

  it("uses the saved model's own mark without a hydrated catalog, and opens sharing without an empty disclosure", async () => {
    await render()
    const row = host.querySelector("[data-agent-job]")!
    expect(row.querySelector("img")?.src).toContain(
      "icons/providers/gemini.svg"
    )
    expect(row.textContent).toContain("Gemini 4 Neon")
    expect(row.textContent).toContain("6.9s")
    expect(host.querySelector('[aria-label^="Shared context"]')).toBeNull()
    expect(loadThreads).not.toHaveBeenCalled()
    const share = host.querySelector<HTMLButtonElement>(
      '[aria-label="Share context"]'
    )!
    await act(async () => share.click())
    expect(loadThreads).toHaveBeenCalledOnce()
    expect(host.querySelector('[aria-label="Context recipient"]')).toBeTruthy()
    await act(async () => share.click())
    expect(host.querySelector('[aria-label="Context recipient"]')).toBeNull()
  })

  it("exposes saved notes after a stop and never runs a clock for an interrupted worker", async () => {
    vi.mocked(getOrchestratorStatus).mockResolvedValue({
      ...session,
      status: "stopped",
      jobs: [{ ...session.jobs[0]!, status: "interrupted", finishedAt: null }],
      context: [
        {
          id: "note",
          originId: "note",
          requestId: "request",
          requestHash: "a".repeat(64),
          createdAt,
          source: { kind: "note" },
          author: { kind: "user" },
          recipient: { kind: "team" },
          readBy: [],
          title: "Brief",
          body: "Instructions",
          truncated: false,
        },
      ],
    })
    await render()
    expect(host.querySelector('[aria-label="Share context"]')).toBeNull()
    expect(
      host.querySelector('[data-agent-job="interrupted"]')?.textContent
    ).not.toMatch(/\d+(?:h|m|s)/)
    const entries = host.querySelector<HTMLButtonElement>(
      '[aria-label="Shared context (1)"]'
    )!
    await act(async () => entries.click())
    expect(host.textContent).toContain("Brief")
  })
})
