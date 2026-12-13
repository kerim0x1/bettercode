// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ChatThread } from "@betterc0de/schema"
import { PromptProvider } from "@/components/dialogs/prompt-provider"
import { TooltipProvider } from "@/components/ui/tooltip"
import { useCheckoutBranches } from "@/hooks/use-checkout-branches"
import { useChatListNavStore } from "@/lib/chat-list-nav"
import { useChatSelectionStore } from "@/lib/chat-list-selection"
import { useChatStore } from "@/lib/chat-store"
import { emptyStreamState } from "@/lib/chat/types"
import { useSettingsStore } from "@/lib/settings-store"
import { sidebarProjects } from "./sidebar-projects"
import { SidebarThreadList } from "./thread-list"
import { SidebarTaskList } from "./thread-task-list"

vi.mock("@/lib/ui-preview", () => ({ affectUI: true, demoAvailable: false }))
vi.mock("@/hooks/use-checkout-branches", async (original) => ({
  ...(await original<typeof import("@/hooks/use-checkout-branches")>()),
  useCheckoutBranches: vi.fn(() => new Map([["/trees/review", "release/fix"]])),
}))
vi.mock("@/services/backend/gitApi", async (original) => ({
  ...(await original<typeof import("@/services/backend/gitApi")>()),
  gitListPullRequests: vi.fn(async () => ({ pullRequests: [] })),
}))

const updatedAt = new Date(Date.now() - 3 * 60000).toISOString()
const lead: ChatThread = {
  id: "lead",
  title: "Check navigation",
  projectName: "Project",
  projectPath: "/work/Project",
  worktreePath: "/trees/review",
  createdAt: updatedAt,
  updatedAt,
  messages: [],
  messageCount: 6,
  lastTurn: { kind: "turn.completed", createdAt: updatedAt },
  lastModelId: "gpt-6-mini",
  usage: { usedTokens: 12125, maxTokens: 400000 },
}

describe("sidebar checkouts", () => {
  it("keeps equally named projects and worktrees separate and normalizes Windows paths", () => {
    const groups = sidebarProjects([
      lead,
      { ...lead, id: "other", worktreePath: "/other/review" },
      { ...lead, id: "root", worktreePath: null },
      { ...lead, id: "windows", worktreePath: "C:\\work\\Project" },
      { ...lead, id: "same", worktreePath: "c:/work/project/" },
    ])
    expect(
      [...groups.values()].map(({ threads }) => threads.map((t) => t.id))
    ).toEqual([["lead"], ["other"], ["root"], ["windows", "same"]])
    expect(new Set([...groups.values()].map((group) => group.label)).size).toBe(
      4
    )
  })
})

describe("live sidebar chat rows", () => {
  let host: HTMLDivElement
  let root: Root
  beforeEach(() => {
    vi.setSystemTime(Date.parse(updatedAt) + 180000)
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    )
    host = document.createElement("div")
    document.body.appendChild(host)
    root = createRoot(host)
    useSettingsStore.setState({
      chatFolders: [],
      archivedThreadIds: [],
      pinnedThreadIds: [],
      snoozedThreads: [],
    })
    useChatStore.setState({
      ...useChatStore.getInitialState(),
      threads: [lead],
      settingsByThread: { lead: { selectedModel: "grok-5" } },
    })
  })
  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
    vi.clearAllMocks()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })
  async function render(layout: "folders" | "extended" | "cards" | "compact") {
    await act(async () =>
      root.render(
        <TooltipProvider>
          <PromptProvider>
            {layout === "folders" || layout === "extended" ? (
              <SidebarThreadList minimal={layout === "folders"} />
            ) : (
              <SidebarTaskList variant={layout} />
            )}
          </PromptProvider>
        </TooltipProvider>
      )
    )
  }
  const row = () => host.querySelector<HTMLElement>('[data-chat-row="lead"]')!
  const expand = async () => {
    const group = host.querySelector<HTMLButtonElement>(
      'button[title="/trees/review"]'
    )!
    await act(async () => group.click())
  }

  it.each(["folders", "extended", "cards", "compact"] as const)(
    "shows reported model, context, workspace, status and time in %s",
    async (layout) => {
      await render(layout)
      if (layout === "folders" || layout === "extended") {
        expect(useCheckoutBranches).toHaveBeenLastCalledWith([])
        await expand()
      }
      expect(useCheckoutBranches).toHaveBeenLastCalledWith(["/trees/review"])
      expect(row().querySelector("img")?.alt).toBe("OpenAI")
      expect(row().querySelector(".compact-model")?.textContent).toBe(
        "GPT-6-Mini"
      )
      expect(
        row().querySelector(".compact-context")?.getAttribute("aria-label")
      ).toContain("12,125 of 400,000")
      expect(row().querySelector('[aria-label="/work/Project"]')).toBeTruthy()
      expect(
        row().querySelector('[aria-label="Worktree /trees/review"]')
      ).toBeTruthy()
      expect(
        row().querySelector('[aria-label="Current branch release/fix"]')
      ).toBeTruthy()
      expect(row().querySelector('[data-chat-ping="done"]')).toBeTruthy()
      expect(row().querySelector("time")?.textContent).toBe("3m")
      await act(async () =>
        useChatStore.setState({
          streamingByThread: {
            lead: {
              ...emptyStreamState,
              isStreaming: true,
              turnStartedAt: Date.now() - 62000,
              streamingModelId: "claude-sonnet-5",
            },
          },
        })
      )
      expect(row().querySelector("img")?.alt).toBe("Claude")
      expect(row().querySelector('[data-chat-ping="working"]')).toBeTruthy()
      expect(row().querySelector("time")?.textContent).toBe("1m 2s")
    }
  )

  it("keeps a recorded branch, does not invent missing metadata and preserves the navigation order when folding", async () => {
    const child = {
      ...lead,
      id: "child",
      title: "Worker",
      branch: "saved",
      parentThreadId: lead.id,
      usage: undefined,
    }
    useChatStore.setState({
      threads: [lead, child],
      settingsByThread: { child: { orchestrationWorker: true } },
    })
    await render("folders")
    await expand()
    const worker = host.querySelector('[data-chat-row="child"]')!
    expect(worker.querySelector('[aria-label="Branch saved"]')).toBeTruthy()
    expect(worker.querySelector(".compact-context")).toBeNull()
    expect(useChatListNavStore.getState().order).toEqual(["lead", "child"])
    await act(async () =>
      row().querySelector<HTMLButtonElement>("button[aria-expanded]")!.click()
    )
    expect(useChatListNavStore.getState().order).toEqual(["lead"])
    expect(host.querySelector('[data-chat-row="child"]')).toBeNull()
    await act(async () => {
      row().dispatchEvent(
        new KeyboardEvent("keydown", { key: " ", bubbles: true })
      )
    })
    expect(useChatSelectionStore.getState().ids).toEqual(["lead"])
    expect(row().draggable).toBe(true)
    await act(async () =>
      row().querySelector<HTMLButtonElement>("button[aria-expanded]")!.click()
    )
  })

  it("uses a single checkout lookup across pinned, inactive and recent rows without turning a worktree name into a branch", async () => {
    const inactive = {
      ...lead,
      id: "inactive",
      title: "Previous work",
      updatedAt: new Date(Date.now() - 172800000).toISOString(),
    }
    const missing = {
      ...lead,
      id: "missing",
      title: "No branch",
      worktreePath: "/trees/only-a-folder",
      usage: { usedTokens: 3300 },
    }
    useSettingsStore.setState({ pinnedThreadIds: [lead.id] })
    useChatStore.setState({ threads: [lead, inactive, missing] })
    await render("cards")
    expect(useCheckoutBranches).toHaveBeenLastCalledWith([
      "/trees/review",
      "/trees/only-a-folder",
    ])
    expect(row().closest('section[aria-label="Pinned chats"]')).toBeTruthy()
    const old = host.querySelector('section[aria-label="Inactive chats"]')!
    expect(old.querySelector(".compact-model")?.textContent).toBe("GPT-6-Mini")
    expect(old.querySelector(".compact-max")?.textContent).toContain("400K")
    const unavailable = host.querySelector('[data-chat-row="missing"]')!
    expect(unavailable.querySelector(".compact-context")?.textContent).toBe(
      "3.3K"
    )
    expect(
      unavailable.querySelector(".compact-repo")?.textContent
    ).not.toContain("only-a-folder")
    expect(
      unavailable.querySelector('[aria-label="Worktree /trees/only-a-folder"]')
    ).toBeTruthy()
  })
})
