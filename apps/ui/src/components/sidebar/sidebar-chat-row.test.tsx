// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ChatThread } from "@betterc0de/schema"
import { PromptProvider } from "@/components/dialogs/prompt-provider"
import { TooltipProvider } from "@/components/ui/tooltip"
import { useCheckoutBranches } from "@/hooks/use-checkout-branches"
import { useAttentionStore } from "@/lib/attention-store"
import { useChatResumeStore } from "@/lib/chat-resume-store"
import { useChatListNavStore } from "@/lib/chat-list-nav"
import { useChatSelectionStore } from "@/lib/chat-list-selection"
import { useChatStore } from "@/lib/chat-store"
import { emptyStreamState } from "@/lib/chat/types"
import { useSettingsStore } from "@/lib/settings-store"
import { sidebarFolders } from "./sidebar-projects"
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
  it("uses the lead checkout for workers only and keeps isolated paths intact", () => {
    const worker = {
      ...lead,
      id: "worker",
      title: "Renamed",
      parentThreadId: lead.id,
      worktreePath: "/trees/isolated",
    }
    const fork = { ...worker, id: "fork" }
    const { projects } = sidebarFolders([worker, fork, lead], {
      worker: { orchestrationWorker: true },
    })
    expect(projects.get("path:/trees/review")?.threads).toEqual([lead, worker])
    expect(projects.get("path:/trees/isolated")?.threads).toEqual([fork])
    expect(worker.worktreePath).toBe("/trees/isolated")
  })

  it("keeps equally named projects and worktrees separate and normalizes Windows paths", () => {
    const { projects: groups } = sidebarFolders([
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
    window.localStorage.clear()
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
    useAttentionStore.setState({ byThread: {}, total: 0 })
    useChatResumeStore.setState({ byThread: {} })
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
  async function render(
    layout: "folders" | "extended" | "cards" | "compact",
    search = ""
  ) {
    await act(async () =>
      root.render(
        <TooltipProvider>
          <PromptProvider>
            {layout === "folders" || layout === "extended" ? (
              <SidebarThreadList
                minimal={layout === "folders"}
                search={search}
              />
            ) : (
              <SidebarTaskList variant={layout} search={search} />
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

  it.each(["folders", "extended"] as const)(
    "keeps scratch workers under their lead after reload in %s",
    async (layout) => {
      const parent = {
        ...lead,
        id: "main-" + layout,
        projectName: "BetterC0de",
        projectPath: "",
        worktreePath: null,
      }
      const children = [1, 2].map((n) => ({
        ...parent,
        id: "neon-" + n,
        title: "[Sub Agent] Neon " + n,
        parentThreadId: parent.id,
        projectName: parent.id,
        projectPath: "C:\\UserData\\scratch\\" + parent.id,
        lastModelId: "gemini-4-neon",
      }))
      useChatStore.setState({
        threads: [...children, parent],
        settingsByThread: {},
      })
      await render(layout)
      const group = host.querySelector<HTMLButtonElement>(
        "button[aria-expanded]"
      )!
      expect(group.textContent).toContain("BetterC0de")
      await act(async () => group.click())
      expect(host.querySelectorAll('[role="listbox"]')).toHaveLength(1)
      expect(host.textContent).not.toContain(parent.id)
      expect(useChatListNavStore.getState().order).toEqual([
        parent.id,
        "neon-1",
        "neon-2",
      ])
      const toggle = host.querySelector<HTMLButtonElement>(
        `[data-chat-row="${parent.id}"] button[aria-expanded]`
      )!
      expect(toggle.getAttribute("aria-label")).toBe("Collapse 2 sub-chats")
      await act(async () => toggle.click())
      expect(useChatListNavStore.getState().order).toEqual([parent.id])
      await render(layout, "Neon 2")
      expect(host.textContent).toContain("Neon 2")
      expect(host.textContent).not.toContain(parent.id)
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

  it.each(["cards", "compact"] as const)(
    "shows a flat %s feed with running chats first, including closed-folder and old chats",
    async (layout) => {
      const earlier = new Date(Date.parse(updatedAt) - 172800000).toISOString()
      const hidden = { ...lead, id: "hidden", title: "Archived" }
      const running = {
        ...lead,
        id: "running",
        title: "Build UI",
        updatedAt: earlier,
        worktreePath: "/trees/experiments",
      }
      const old = {
        ...lead,
        id: "old",
        title: "Older task",
        updatedAt: earlier,
      }
      const folder = {
        id: "reviews",
        name: "To review",
        thread_ids: [running.id, old.id],
      }
      window.localStorage.setItem(
        "betterc0de:sidebar:collapsed-folders",
        JSON.stringify([folder.id])
      )
      window.localStorage.setItem("betterc0de:sidebar:settled-open", "false")
      useSettingsStore.setState({
        chatFolders: [folder],
        archivedThreadIds: [hidden.id],
      })
      useChatStore.setState({
        threads: [lead, hidden, old, running],
        streamingByThread: {
          running: {
            ...emptyStreamState,
            isStreaming: true,
            turnStartedAt: Date.now() - 3000,
          },
        },
      })
      await render(layout)
      const visible = () =>
        [...host.querySelectorAll<HTMLElement>("[data-chat-row]")].map(
          (el) => el.dataset.chatRow
        )
      expect(visible()).toEqual(["running", "lead", "old"])
      expect(useChatListNavStore.getState().order).toEqual(visible())
      expect(host.querySelectorAll("[data-task-entry]")).toHaveLength(3)
      expect(
        host.querySelector(
          '[aria-label="New folder"], .patch-glyph, [aria-label="Inactive chats"]'
        )
      ).toBeNull()
      expect(host.textContent).not.toContain("All projects")
      expect(host.textContent).not.toContain("To review")
      const first = host.querySelector('[data-chat-row="running"]')!
      expect(first.querySelector('[data-chat-ping="working"]')).toBeTruthy()
      expect(first.querySelector(".task-state")?.textContent).toBe(
        layout === "cards" ? "In progress" : undefined
      )
      await act(async () =>
        first.dispatchEvent(
          new KeyboardEvent("keydown", { key: " ", bubbles: true })
        )
      )
      expect(host.querySelector('[aria-label="Move to folder"]')).toBeNull()
      await act(async () => useChatStore.setState({ streamingByThread: {} }))
      expect(visible()).toEqual(["lead", "old", "running"])
      expect(useSettingsStore.getState().chatFolders).toEqual([folder])
    }
  )

  it.each(["cards", "compact"] as const)(
    "shows provider and autonomous activity before the first local message in %s",
    async (layout) => {
      const earlier = new Date(Date.parse(updatedAt) - 86400000).toISOString()
      const placeholder = {
        ...lead,
        messageCount: 0,
        lastTurn: undefined,
        updatedAt: earlier,
      }
      const restored = {
        ...placeholder,
        id: "restored",
        title: "Chat 21",
        session: { status: "running", updatedAt: earlier },
      }
      const waiting = { ...placeholder, id: "waiting", title: "Chat 22" }
      const autonomous = { ...placeholder, id: "auto", title: "Chat 23" }
      const empty = { ...placeholder, id: "empty", title: "Chat 24" }
      const finished = {
        ...lead,
        id: "finished",
        title: "Stale session",
        session: { status: "running", activeTurnId: "old", updatedAt: earlier },
      }
      useChatStore.setState({
        threads: [lead, finished, restored, waiting, autonomous, empty],
        autonomyByThread: {
          auto: {
            id: "run",
            status: "working",
            tasks: [],
            iterations: 0,
            maxIterations: 5,
            timeBudgetMin: 30,
            startedAt: Date.now(),
            updatedAt: Date.now(),
            stopReason: null,
          },
        },
      })
      useAttentionStore.getState().setThread({
        threadId: "waiting",
        approvals: 1,
        questions: 0,
        planApprovals: 0,
        total: 1,
        openRequestKeys: ["approval:1"],
      })
      await render(layout)
      expect(useChatListNavStore.getState().order).toEqual([
        "restored",
        "auto",
        "waiting",
        "lead",
        "finished",
      ])
      for (const id of ["restored", "auto"]) {
        expect(
          host.querySelector(
            `[data-chat-row="${id}"] [data-chat-ping="working"]`
          )
        ).toBeTruthy()
      }
      expect(host.querySelector('[data-chat-row="empty"]')).toBeNull()
      await act(async () => {
        useAttentionStore.getState().removeThread("waiting")
        useChatStore.setState({ autonomyByThread: {} })
      })
      expect(useChatListNavStore.getState().order).toEqual([
        "restored",
        "lead",
        "finished",
      ])
    }
  )

  it.each(["cards", "compact"] as const)(
    "matches a checkout and restores the entire %s feed when search clears",
    async (layout) => {
      const match = {
        ...lead,
        id: "feature",
        title: "Test settings",
        projectPath: "C:\\work\\another",
        branch: "feature/profile",
        worktreePath: "C:\\fixes\\pr-57",
      }
      useChatStore.setState({ threads: [lead, match] })
      for (const query of [" Profile ", "PR-57", "another", "Test settings"]) {
        await render(layout, query)
        expect(useChatListNavStore.getState().order).toEqual(["feature"])
        expect(host.querySelectorAll("[data-task-entry]")).toHaveLength(1)
      }
      await render(layout, " ")
      expect(useChatListNavStore.getState().order).toEqual(["lead", "feature"])
    }
  )

  it("keeps a snoozed provider hold separate until a user request wakes the task", async () => {
    const now = Date.now()
    const resetAt = now + 3600000
    useChatResumeStore.setState({
      byThread: {
        lead: {
          reason: "usage_limit",
          stoppedAt: now,
          resetAt,
          mode: "auto",
          resumeAt: resetAt,
          status: "waiting",
          failures: 0,
          resumable: true,
          note: null,
        },
      },
    })
    useSettingsStore.setState({
      snoozedThreads: [
        {
          thread_id: lead.id,
          since: new Date(now).toISOString(),
          until: new Date(resetAt).toISOString(),
        },
      ],
    })
    await render("cards")
    expect(row()).toBeNull()
    expect(useChatListNavStore.getState().order).toEqual([])
    await act(async () => {
      useAttentionStore.getState().setThread({
        threadId: lead.id,
        approvals: 1,
        questions: 0,
        planApprovals: 0,
        total: 1,
        openRequestKeys: ["approval:permission"],
      })
    })
    expect(row()).toBeTruthy()
    expect(useChatListNavStore.getState().order).toEqual([lead.id])
  })

  it.each(["pinned", "filed"])(
    "nests new workers under a %s lead once",
    async (placement) => {
      const parent = { ...lead, id: placement }
      const child = {
        ...lead,
        id: "child",
        parentThreadId: parent.id,
        title: "[Sub Agent] Neon",
      }
      useChatStore.setState({ threads: [child, parent] })
      useSettingsStore.setState(
        placement === "pinned"
          ? { pinnedThreadIds: [parent.id] }
          : {
              chatFolders: [
                { id: "personal", name: "Personal", thread_ids: [parent.id] },
              ],
            }
      )
      await render("folders")
      expect(host.querySelectorAll("[data-chat-row]")).toHaveLength(2)
      expect(useChatListNavStore.getState().order).toEqual([
        parent.id,
        child.id,
      ])
      expect(host.querySelector('button[title="/trees/review"]')).toBeNull()
    }
  )

  it("only groups filed chats in Folder list and keeps them visible when switching layouts", async () => {
    useSettingsStore.setState({
      chatFolders: [
        { id: "personal", name: "Personal", thread_ids: [lead.id] },
      ],
    })
    await render("folders")
    expect(row().closest('[aria-label="Personal"]')).toBeTruthy()
    expect(host.querySelector('[aria-label="New folder"]')).toBeTruthy()
    expect(host.querySelectorAll("[data-chat-row]")).toHaveLength(1)
    expect(useChatListNavStore.getState().order).toEqual([lead.id])
    await render("compact")
    expect(host.textContent).not.toContain("Personal")
    expect(row()).toBeTruthy()
    await render("cards")
    expect(host.textContent).not.toContain("Personal")
    expect(row()).toBeTruthy()
    await render("extended")
    expect(row().closest('[aria-label="Personal"]')).toBeTruthy()
  })

  it.each(["compact", "cards"] as const)(
    "keeps the slim metadata layout specific to workers in %s",
    async (layout) => {
      const worker = {
        ...lead,
        id: "worker",
        title: "Reviewer",
        parentThreadId: lead.id,
      }
      const fork = { ...worker, id: "fork", title: "User fork" }
      useChatStore.setState({
        threads: [lead, worker, fork],
        settingsByThread: { worker: { orchestrationWorker: true } },
      })
      await render(layout)
      const slim = host.querySelectorAll("[data-sub-agent]")
      expect(slim).toHaveLength(1)
      expect(slim[0]?.getAttribute("data-chat-row")).toBe("worker")
      const meta = slim[0]?.querySelector(".sub-agent-meta")
      expect(meta?.querySelector(".compact-model")).toBeTruthy()
      expect(
        meta?.querySelector(".compact-context")?.getAttribute("aria-label")
      ).toContain("12,125 of 400,000")
      expect(
        meta?.querySelector('[aria-label="Current branch release/fix"]')
      ).toBeTruthy()
      expect(
        meta?.querySelector('[aria-label="Worktree /trees/review"]')
      ).toBeTruthy()
    }
  )

  it("orders the lead by a working sub-agent and keeps the keyboard range in sync", async () => {
    const earlier = new Date(Date.parse(updatedAt) - 172800000).toISOString()
    const parent = {
      ...lead,
      id: "manager",
      title: "Run team",
      updatedAt: earlier,
    }
    const worker = {
      ...parent,
      id: "worker",
      parentThreadId: parent.id,
      title: "Worker",
    }
    useChatStore.setState({
      threads: [lead, parent, worker],
      settingsByThread: { worker: { orchestrationWorker: true } },
      streamingByThread: { worker: { ...emptyStreamState, isStreaming: true } },
    })
    await render("cards")
    expect(useChatListNavStore.getState().order).toEqual([
      "manager",
      "worker",
      "lead",
    ])
    const button = host.querySelector<HTMLButtonElement>(
      '[data-chat-row="manager"] button[aria-expanded]'
    )!
    await act(async () => button.click())
    expect(useChatListNavStore.getState().order).toEqual(["manager", "lead"])
    await act(async () => button.click())
    expect(useChatListNavStore.getState().order).toEqual([
      "manager",
      "worker",
      "lead",
    ])
  })

  it("uses a single checkout lookup across pinned, older and recent rows without turning a worktree name into a branch", async () => {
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
    expect(
      host.querySelector('section[aria-label="Inactive chats"]')
    ).toBeNull()
    const old = host.querySelector<HTMLElement>('[data-chat-row="inactive"]')!
    expect(old.dataset.sidebarChat).toBe("cards")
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
