import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  useChatStore,
  emptyStreamState,
  type ChatMessage,
} from "@/lib/chat-store"
import { useCheckpointStore, type Checkpoint } from "@/lib/checkpoint-store"
import { HttpError } from "@/lib/errors/types"
import { planRestore, restorePoint, scopeAvailable } from "./restore-point"

const api = vi.hoisted(() => ({
  loadThreadRestorePoint: vi.fn(),
  restoreThreadCheckpointFiles: vi.fn(),
  revertThreadCheckpoint: vi.fn(),
  rewindChatAfterAnswer: vi.fn(),
  writeFile: vi.fn(),
  refresh: vi.fn(),
  hydrate: vi.fn(),
  reload: vi.fn(),
}))

vi.mock("@/services/backend/coreApi", async (original) => ({
  ...(await original<typeof import("@/services/backend/coreApi")>()),
  ...api,
}))
vi.mock("@/services/backend/rewind-api", () => api)
vi.mock("@/services/backend/workspaceApi", async (original) => ({
  ...(await original<typeof import("@/services/backend/workspaceApi")>()),
  writeFile: api.writeFile,
}))
vi.mock("@/lib/workspace-git-store", () => ({
  invalidateWorkspaceGit: api.refresh,
}))
vi.mock("@/lib/editor-store", () => ({
  useEditorStore: {
    getState: () => ({
      tabs: [
        { filePath: "/work/src/app.tsx" },
        { filePath: "/work/draft.ts", isDirty: true },
        { filePath: "/work/review.ts", diff: {} },
        { filePath: "/outside/notes.md" },
      ],
      reloadFromDisk: api.reload,
    }),
  },
}))

const target = {
  threadId: "t",
  messageId: "answer",
  kind: "restore-point",
  imported: false,
  initialScope: "chat",
} as const
const stamp = "2026-12-01T10:00:00.000Z"
const messages: ChatMessage[] = ["prompt", "answer", "follow-up", "end"].map(
  (id, i) => ({
    id,
    role: i % 2 ? "assistant" : "user",
    createdAt: stamp,
    content: id,
  })
)
const thread = {
  id: "t",
  title: "Test",
  projectName: "Project",
  projectPath: "/main",
  worktreePath: "/work",
  messages,
  messageCount: 24,
  createdAt: stamp,
  updatedAt: stamp,
}
const legacy: Checkpoint = {
  id: "c",
  threadId: "t",
  messageId: "answer",
  label: "Saved file",
  timestamp: stamp,
  files: { "/work/a.txt": "original" },
  gitBranch: "main",
}

beforeEach(() => {
  vi.clearAllMocks()
  useChatStore.setState({
    threads: [thread],
    activeThreadId: "other",
    streamingByThread: {},
    autonomyByThread: {},
    activitiesByThread: { t: [] },
    activitiesLoadedByThread: { t: true },
    hydrateThreadActivities: api.hydrate,
    hydrateThreadMessages: vi.fn(),
  })
  useCheckpointStore.setState({
    checkpoints: [{ ...legacy, id: "newer", messageId: "end", turnNumber: 14 }],
    activeCheckpointId: null,
    isRestoring: false,
  })
  api.writeFile.mockResolvedValue(undefined)
  api.loadThreadRestorePoint.mockResolvedValue({
    turnCount: 12,
    checkpointRef: "ref12",
  })
  api.restoreThreadCheckpointFiles.mockResolvedValue({
    restored: true,
    safetyRef: "before",
  })
  api.revertThreadCheckpoint.mockResolvedValue({
    reverted: true,
    deletedMessages: 2,
    boundaryMessageId: "answer",
    safetyRef: "before",
  })
  api.rewindChatAfterAnswer.mockResolvedValue({
    rewound: true,
    deletedMessages: 2,
  })
})

describe("restore scope", () => {
  it("chat only retains the answer on a paged transcript and avoids all file operations", async () => {
    const plan = await planRestore(target)
    expect(plan.laterCount).toBe(2)
    await restorePoint(plan, "chat")
    expect(api.rewindChatAfterAnswer).toHaveBeenCalledWith("t", "answer", "end")
    expect(api.restoreThreadCheckpointFiles).not.toHaveBeenCalled()
    expect(api.revertThreadCheckpoint).not.toHaveBeenCalled()
    expect(api.refresh).not.toHaveBeenCalled()
    expect(useChatStore.getState().threads[0]).toMatchObject({
      messages: messages.slice(0, 2),
      messageCount: 22,
    })
    expect(useChatStore.getState().activeThreadId).toBe("other")
    expect(useCheckpointStore.getState().checkpoints).toHaveLength(0)
    expect(api.hydrate).toHaveBeenCalledWith("t")
  })

  it("code only never invokes either conversation mutation or prunes later checkpoints", async () => {
    const plan = await planRestore(target)
    const previous = useChatStore.getState()
    expect(await restorePoint(plan, "code")).toBe("before")
    expect(api.restoreThreadCheckpointFiles).toHaveBeenCalledWith(
      "t",
      12,
      "ref12",
      "answer"
    )
    expect(api.revertThreadCheckpoint).not.toHaveBeenCalled()
    expect(api.rewindChatAfterAnswer).not.toHaveBeenCalled()
    expect(api.hydrate).not.toHaveBeenCalled()
    expect(useChatStore.getState()).toBe(previous)
    expect(useCheckpointStore.getState().checkpoints).toHaveLength(1)
    expect(api.refresh).toHaveBeenCalledWith("/work")
    expect(api.reload).toHaveBeenCalledExactlyOnceWith("/work/src/app.tsx")
  })

  it("combined restore uses one checked backend transaction", async () => {
    expect(await restorePoint(await planRestore(target), "both")).toBe("before")
    expect(api.revertThreadCheckpoint).toHaveBeenCalledExactlyOnceWith(
      "t",
      12,
      {
        expectedMessageId: "answer",
        expectedLastMessageId: "end",
      }
    )
    expect(api.restoreThreadCheckpointFiles).not.toHaveBeenCalled()
    expect(api.rewindChatAfterAnswer).not.toHaveBeenCalled()
    expect(useChatStore.getState().threads[0]?.messages).toEqual(
      messages.slice(0, 2)
    )
    expect(useCheckpointStore.getState().checkpoints).toHaveLength(0)
    expect(api.refresh).toHaveBeenCalledWith("/work")
  })

  it.each(["chat", "both", "code"] as const)(
    "never cuts the chat when %s is refused",
    async (scope) => {
      api.restoreThreadCheckpointFiles.mockResolvedValueOnce({
        restored: false,
        reason: "blocked",
      })
      api.rewindChatAfterAnswer.mockResolvedValueOnce({
        rewound: false,
        reason: "blocked",
      })
      api.revertThreadCheckpoint.mockResolvedValueOnce({
        reverted: false,
        reason: "blocked",
      })
      await expect(
        restorePoint(await planRestore(target), scope)
      ).rejects.toThrow("blocked")
      expect(useChatStore.getState().threads[0]).toBe(thread)
      expect(api.refresh).not.toHaveBeenCalled()
      expect(useCheckpointStore.getState().checkpoints).toHaveLength(1)
    }
  )

  it("a missing or imported checkpoint leaves chat-only available", async () => {
    api.loadThreadRestorePoint.mockResolvedValue(null)
    for (const imported of [false, true]) {
      const plan = await planRestore({ ...target, imported })
      expect(scopeAvailable(plan, "chat")).toBe(true)
      expect(scopeAvailable(plan, "both")).toBe(false)
      expect(scopeAvailable(plan, "code")).toBe(false)
      await expect(restorePoint(plan, "both")).rejects.toThrow("unavailable")
    }
    expect(api.loadThreadRestorePoint).toHaveBeenCalledTimes(1)
    expect(api.rewindChatAfterAnswer).not.toHaveBeenCalled()
  })

  it("permits only code for the most recent reply", async () => {
    const plan = await planRestore({ ...target, messageId: "end" })
    expect(scopeAvailable(plan, "chat")).toBe(false)
    expect(scopeAvailable(plan, "both")).toBe(false)
    expect(scopeAvailable(plan, "code")).toBe(true)
  })

  it("refuses a stale or active chat before any mutations", async () => {
    const plan = await planRestore(target)
    useChatStore.setState({
      streamingByThread: { t: { ...emptyStreamState, isStreaming: true } },
    })
    await expect(restorePoint(plan, "code")).rejects.toThrow("current turn")
    useChatStore.setState({
      streamingByThread: {},
      threads: [{ ...thread, messages: messages.slice(0, 3) }],
    })
    await expect(restorePoint(plan, "chat")).rejects.toThrow("changed")
    useChatStore.setState({ threads: [] })
    await expect(restorePoint(plan, "both")).rejects.toThrow("changed")
    expect(api.rewindChatAfterAnswer).not.toHaveBeenCalled()
    expect(api.restoreThreadCheckpointFiles).not.toHaveBeenCalled()
    expect(api.revertThreadCheckpoint).not.toHaveBeenCalled()
  })

  it("never substitutes a local snapshot when the host refuses access", async () => {
    useCheckpointStore.setState({ checkpoints: [legacy] })
    api.loadThreadRestorePoint.mockRejectedValue(
      new HttpError("Refused", 403, "/restore-point")
    )
    expect((await planRestore(target)).files).toMatchObject({
      kind: "unavailable",
      reason: expect.stringMatching(/permissions/),
    })
  })

  it("does not restore an expired in-memory file snapshot", async () => {
    useCheckpointStore.setState({ checkpoints: [legacy] })
    api.loadThreadRestorePoint.mockResolvedValue(null)
    const plan = await planRestore(target)
    expect(plan.files).toMatchObject({ kind: "snapshot", count: 1 })
    useCheckpointStore.setState({ checkpoints: [] })
    await expect(restorePoint(plan, "both")).rejects.toThrow("expired")
    expect(api.rewindChatAfterAnswer).not.toHaveBeenCalled()
  })

  it.each([
    ["another project", "/main", "/work/a.txt"],
    ["a sibling directory", "/work", "/work-old/a.txt"],
    ["a different POSIX case", undefined, "/Work/a.txt"],
    ["a parent traversal", undefined, "/work/src/../../main/a.txt"],
    ["a relative path", undefined, "a.txt"],
    ["the workspace itself", undefined, "/work"],
  ] as const)(
    "rejects an entire snapshot with %s",
    async (_, projectPath, path) => {
      api.loadThreadRestorePoint.mockResolvedValue(null)
      useCheckpointStore.setState({
        checkpoints: [
          {
            ...legacy,
            projectPath,
            files: { "/work/ok.txt": "ok", [path]: "other" },
          },
        ],
      })
      const plan = await planRestore(target)
      expect(plan.files).toMatchObject({
        kind: "unavailable",
        reason: expect.stringMatching(/workspace/),
      })
      expect(scopeAvailable(plan, "chat")).toBe(true)
      await expect(restorePoint(plan, "both")).rejects.toThrow("unavailable")
      expect(api.writeFile).not.toHaveBeenCalled()
      expect(api.rewindChatAfterAnswer).not.toHaveBeenCalled()
    }
  )

  it("refuses a snapshot after a workspace switch or a change to its paths", async () => {
    api.loadThreadRestorePoint.mockResolvedValue(null)
    useCheckpointStore.setState({ checkpoints: [legacy] })
    const plan = await planRestore(target)
    useChatStore.setState({ threads: [{ ...thread, worktreePath: "/other" }] })
    await expect(restorePoint(plan, "code")).rejects.toThrow("changed")
    useChatStore.setState({ threads: [thread] })
    useCheckpointStore.setState({
      checkpoints: [{ ...legacy, files: { "/other/a.txt": "other" } }],
    })
    await expect(restorePoint(plan, "both")).rejects.toThrow("workspace")
    useChatStore.setState({
      threads: [{ ...thread, worktreePath: "", projectPath: "" }],
    })
    expect((await planRestore(target)).files.kind).toBe("unavailable")
    expect(api.writeFile).not.toHaveBeenCalled()
    expect(api.rewindChatAfterAnswer).not.toHaveBeenCalled()
  })

  it("pins nested file writes to the selected Windows worktree", async () => {
    api.loadThreadRestorePoint.mockResolvedValue(null)
    useChatStore.setState({
      threads: [{ ...thread, worktreePath: "C:\\Work" }],
    })
    useCheckpointStore.setState({
      checkpoints: [
        {
          ...legacy,
          projectPath: "c:/work/",
          files: { "c:/WORK/src/App.ts": "original" },
        },
      ],
    })
    await restorePoint(await planRestore(target), "code")
    expect(api.writeFile).toHaveBeenCalledExactlyOnceWith(
      "C:\\Work",
      "src/App.ts",
      "original"
    )
    expect(api.rewindChatAfterAnswer).not.toHaveBeenCalled()
    expect(useCheckpointStore.getState().activeCheckpointId).toBe(legacy.id)
  })

  it("retains the chat and reports a failed snapshot write", async () => {
    api.loadThreadRestorePoint.mockResolvedValue(null)
    useCheckpointStore.setState({ checkpoints: [legacy] })
    api.writeFile.mockRejectedValueOnce(new Error("Write refused"))
    await expect(
      restorePoint(await planRestore(target), "both")
    ).rejects.toThrow("Write refused")
    expect(api.rewindChatAfterAnswer).not.toHaveBeenCalled()
    expect(useChatStore.getState().threads[0]).toBe(thread)
    expect(useCheckpointStore.getState().isRestoring).toBe(false)
  })

  it("waits for all snapshot writes and reports partial success without rewinding", async () => {
    api.loadThreadRestorePoint.mockResolvedValue(null)
    useCheckpointStore.setState({
      checkpoints: [
        { ...legacy, files: { ...legacy.files, "/work/src/b.txt": "more" } },
      ],
    })
    const pending = Promise.withResolvers<void>()
    api.writeFile
      .mockRejectedValueOnce(new Error("File is locked."))
      .mockReturnValueOnce(pending.promise)
    const restore = restorePoint(await planRestore(target), "both")
    await Promise.resolve()
    expect(useCheckpointStore.getState().isRestoring).toBe(true)
    expect(api.writeFile).toHaveBeenLastCalledWith("/work", "src/b.txt", "more")
    pending.resolve()
    await expect(restore).rejects.toThrow(
      "Restored 1 of 2 files. File is locked."
    )
    expect(api.rewindChatAfterAnswer).not.toHaveBeenCalled()
    expect(useCheckpointStore.getState().activeCheckpointId).toBeNull()
    expect(useCheckpointStore.getState().isRestoring).toBe(false)
  })
})
