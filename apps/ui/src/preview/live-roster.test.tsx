// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ChatThread } from "@betterc0de/schema"
import { useChatStore } from "@/lib/chat-store"
import { usePendingDeletesStore } from "@/lib/pending-thread-deletes"
import { useSettingsStore } from "@/lib/settings-store"
import * as git from "@/services/backend/gitApi"
import * as runtime from "@/lib/runtime-config"
import { listProjectAgents } from "@/services/backend/workspaceApi"
import { ipcApi } from "@/services/ipc-facade"
import { LiveRoster } from "./live-roster"
import * as fleet from "./live-fleet-data"

vi.mock("@/lib/runtime-config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/runtime-config")>()),
  canManageRuntimeConfig: () => true,
}))
vi.mock("@/services/backend/workspaceApi", () => ({
  listProjectAgents: vi.fn(async () => []),
}))

const createdAt = "2026-01-01T10:00:00Z"
const review: ChatThread = {
  id: "review",
  title: "Check rollout",
  createdAt,
  updatedAt: createdAt,
  messages: [],
  lastMessage: { role: "assistant", createdAt },
  lastModelId: "gpt-6-astra",
  projectName: "Dashboard",
  projectPath: "C:\\Projects\\Dashboard",
  worktreePath: "D:\\worktrees\\release",
  branch: "fix/totals",
}

describe("Agents directory", () => {
  let host: HTMLDivElement
  let root: Root
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    vi.spyOn(ipcApi.subagent, "list").mockResolvedValue([
      {
        id: "claude-agent-architect",
        name: "Architect",
        description: "Reviews system design",
        prompt: "Review",
        enabled: true,
        source: "claude",
        createdAt,
        updatedAt: createdAt,
      },
      {
        id: "local-agent",
        name: "Release notes",
        description: "Writes summaries",
        prompt: "Summarize",
        enabled: false,
        source: "local",
        createdAt,
        updatedAt: createdAt,
      },
    ])
    useChatStore.setState({
      ...useChatStore.getInitialState(),
      activeThreadId: review.id,
      threads: [
        review,
        {
          ...review,
          id: "draft",
          title: "Unstarted",
          lastMessage: undefined,
          worktreePath: undefined,
          branch: "main",
        },
      ],
    })
    host = document.createElement("div")
    document.body.append(host)
    root = createRoot(host)
  })
  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
    useSettingsStore.setState({ archivedThreadIds: [] })
    usePendingDeletesStore.setState({ hidden: {} })
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })
  async function render() {
    await act(async () =>
      root.render(
        <LiveRoster
          providers={[]}
          page="agents"
          onClose={vi.fn()}
          onNewThread={vi.fn()}
          onPage={vi.fn()}
        />
      )
    )
  }
  async function click(text: string) {
    const button = [...host.querySelectorAll("button")].find(
      (item) =>
        item.textContent?.trim() === text ||
        item.getAttribute("aria-label") === text
    )
    expect(button, text).toBeTruthy()
    await act(async () => button!.click())
  }
  async function search(value: string) {
    const input = host.querySelector<HTMLInputElement>('[type="search"]')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      )!.set!.call(input, value)
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
  }
  it("shows only activity and never loads the definition or skill catalog", async () => {
    await render()
    const chats = host.querySelector('[aria-label="Chat activity"]')!
    expect(chats.textContent).toContain("Done")
    expect(chats.textContent).toContain("Idle")
    expect(chats.textContent).toContain("GPT-6-Astra")
    expect(chats.textContent).toContain("fix/totals")
    expect(chats.textContent).toContain(review.worktreePath)
    expect(chats.textContent).toContain(review.projectPath)
    expect(host.querySelector('[aria-label="Saved agents"]')).toBeNull()
    expect(host.textContent).not.toContain("Architect")
    expect(host.textContent).not.toContain("New agent")
    expect(host.textContent).not.toContain("Saved")
    expect(ipcApi.subagent.list).not.toHaveBeenCalled()
    expect(listProjectAgents).not.toHaveBeenCalled()
    await click("Idle 1")
    expect(host.textContent).not.toContain("Check rollout")
    expect(host.textContent).toContain("Unstarted")
    await click("Done 1")
    expect(host.textContent).toContain("Check rollout")
    expect(host.textContent).not.toContain("Unstarted")
    await act(async () => {
      useChatStore.setState({
        threads: [{ ...review, session: { activeTurnId: "turn" } }],
      })
    })
    expect(host.textContent).toContain("No matching agents")
    await click("Running 1")
    expect(host.textContent).toContain("In progress")
  })
  it("searches all visible history including older branches and opens the original chat from list view", async () => {
    const open = vi.spyOn(fleet, "openFleetThread").mockReturnValue(true)
    const other = Array.from({ length: 14 }, (_, n) => ({
      ...review,
      id: "demo" + n,
      title: "Task " + n,
      branch: "main",
      worktreePath: undefined,
      updatedAt: "2026-01-02T10:00:00Z",
    }))
    useChatStore.setState({ threads: [...other, review] })
    useSettingsStore.setState({ archivedThreadIds: ["demo0"] })
    usePendingDeletesStore.setState({ hidden: { demo1: true } })
    await render()
    expect(host.textContent).not.toContain("Check rollout")
    await click("Show 1 more")
    expect(host.textContent).toContain("Check rollout")
    await click("List view")
    for (const term of ["FIX/totals", "D:\\worktrees\\release", "worktree"]) {
      await search(term)
      expect(host.querySelectorAll("article")).toHaveLength(1)
      expect(host.textContent).toContain("Check rollout")
    }
    await click("Open chat Check rollout")
    expect(open).toHaveBeenCalledWith(
      expect.objectContaining({ id: review.id }),
      [],
      expect.any(Function)
    )
    await search("C:\\Projects")
    expect(host.textContent).not.toContain("Task 0")
    expect(host.textContent).toContain("Task 2")
    await search("@claude-agent")
    expect(host.textContent).not.toContain("Architect")
    expect(host.querySelector("article")).toBeNull()
  })

  it("groups matching working folders, keeping unrelated namesakes, worktrees and missing paths distinct", async () => {
    const chat = { ...review, worktreePath: null }
    useChatStore.setState({
      threads: [
        chat,
        {
          ...chat,
          id: "same",
          title: "Other branch",
          projectPath: "c:/projects/Dashboard/",
          branch: "main",
        },
        {
          ...chat,
          id: "drive",
          title: "Other drive",
          projectPath: "D:\\Projects\\Dashboard",
        },
        {
          ...chat,
          id: "tree",
          title: "Tree",
          worktreePath: "C:\\trees\\Dashboard",
        },
        {
          ...chat,
          id: "scratch",
          title: "Scratch",
          projectPath: "",
          projectName: "",
        },
      ],
    })
    await render()
    const folders = host.querySelectorAll(".directory-folder")
    expect(folders).toHaveLength(4)
    expect(folders[0]?.querySelectorAll("article")).toHaveLength(2)
    expect(folders[0]?.textContent).toContain("fix/totals")
    expect(folders[0]?.textContent).toContain("main")
    expect(folders[1]?.textContent).toContain("Other drive")
    expect(folders[2]?.textContent).toContain("Worktree")
    expect(folders[3]?.textContent).toContain("No folder")
    const toggle = folders[0]!.querySelector("button")!
    await act(async () => toggle.click())
    expect(toggle.getAttribute("aria-expanded")).toBe("false")
    expect(
      folders[0]!.querySelector(".directory-results")!.hasAttribute("hidden")
    ).toBe(true)
    await click("List view")
    expect(toggle.getAttribute("aria-expanded")).toBe("false")
    await search("c:/PROJECTS/")
    expect(toggle.getAttribute("aria-expanded")).toBe("true")
    expect(host.querySelectorAll("article")).toHaveLength(3)
    expect(host.textContent).not.toContain("Other drive")
    expect(useChatStore.getState().threads[1]?.projectPath).toBe(
      "c:/projects/Dashboard/"
    )
  })

  it("looks up each visible checkout once and keeps saved branches separate from the current branch", async () => {
    const probe = vi.spyOn(git, "isGitRepo").mockResolvedValue(true)
    const list = vi.spyOn(git, "gitListBranches").mockResolvedValue({
      current: "fix/new-head",
      branches: ["fix/new-head"],
    })
    const unrecorded = { ...review, id: "older", branch: null }
    useChatStore.setState({
      threads: [
        review,
        unrecorded,
        { ...unrecorded, id: "same", worktreePath: "d:/worktrees/Release/" },
        { ...unrecorded, id: "unc", worktreePath: "\\\\host\\share" },
        {
          ...unrecorded,
          id: "cwd",
          projectPath: "",
          worktreePath: null,
          session: { cwd: "C:\\Unregistered" },
        },
      ],
    })
    await render()
    expect(probe).toHaveBeenCalledExactlyOnceWith(review.worktreePath)
    expect(list).toHaveBeenCalledExactlyOnceWith(review.worktreePath)
    expect(host.querySelector('[title="Branch fix/totals"]')).toBeTruthy()
    expect(
      host.querySelectorAll('[title="Current branch fix/new-head"]')
    ).toHaveLength(2)
    await search("fix/new-head")
    expect(host.querySelectorAll("article")).toHaveLength(2)
    await click("Refresh agents")
    expect(list).toHaveBeenCalledTimes(2)
    expect(host.querySelectorAll("article")).toHaveLength(2)
    await search("")
    await click("List view")
    expect(probe).toHaveBeenCalledTimes(2)
    list.mockResolvedValue({ current: "fix/refreshed", branches: [] })
    await click("Refresh agents")
    expect(list).toHaveBeenCalledTimes(3)
    expect(host.textContent).toContain("fix/refreshed")
    expect(host.textContent).not.toContain("fix/new-head")
    expect(host.textContent).toContain("fix/totals")
  })

  it("does not query hidden checkouts or invent a branch for a detached, unavailable or non-git folder", async () => {
    const probe = vi
      .spyOn(git, "isGitRepo")
      .mockImplementation(async (path) => {
        if (path === "/gone") throw new Error("Unregistered project")
        return path !== "/nonrepo"
      })
    const list = vi.spyOn(git, "gitListBranches").mockResolvedValue({
      current: "HEAD",
      branches: ["main"],
    })
    const missing = { ...review, worktreePath: null, branch: null }
    useChatStore.setState({
      threads: [
        { ...missing, id: "gone", projectPath: "/gone" },
        { ...missing, id: "folder", projectPath: "/nonrepo" },
        { ...missing, id: "detached", projectPath: "/detached" },
        ...Array.from({ length: 9 }, (_, i) => ({
          ...review,
          id: "saved" + i,
        })),
        {
          ...missing,
          id: "offpage",
          projectPath: "/older",
          updatedAt: "2025-01-02T10:00:00Z",
        },
      ],
    })
    await render()
    expect(probe).toHaveBeenCalledTimes(3)
    expect(list).toHaveBeenCalledExactlyOnceWith("/detached")
    expect(host.textContent).not.toContain("HEAD")
    expect(host.querySelector('[title^="Current branch"]')).toBeNull()
    await click("Show 1 more")
    expect(probe).toHaveBeenCalledWith("/older")
  })

  it("includes a branch in the search results if the query was entered while Git was responding", async () => {
    let finish!: (value: { current: string; branches: string[] }) => void
    vi.spyOn(git, "isGitRepo").mockResolvedValue(true)
    const list = vi.spyOn(git, "gitListBranches").mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    useChatStore.setState({ threads: [{ ...review, branch: null }] })
    await render()
    await search("fix/late")
    expect(host.querySelector("article")).toBeNull()
    await act(async () =>
      finish({ current: "fix/late", branches: ["fix/late"] })
    )
    expect(list).toHaveBeenCalledTimes(1)
    expect(host.querySelector("article")?.textContent).toContain("fix/late")
  })

  it("does not look up checkouts on remote clients", async () => {
    vi.spyOn(runtime, "canManageRuntimeConfig").mockReturnValue(false)
    const probe = vi.spyOn(git, "isGitRepo").mockResolvedValue(false)
    useChatStore.setState({ threads: [{ ...review, branch: null }] })
    await render()
    expect(host.textContent).toContain(review.worktreePath)
    expect(probe).not.toHaveBeenCalled()
  })
})
