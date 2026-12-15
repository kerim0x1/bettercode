import type { ChatFolder, ChatThread } from "@betterc0de/schema"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  deleteChatFolderDialog,
  deleteChats,
  removeChatFolderWithUndo,
  undoChatListChange,
} from "@/lib/chat-list-actions"
import { useChatListUndoStore } from "@/lib/chat-list-undo"
import { useChatStore } from "@/lib/chat-store"
import {
  DELETE_UNDO_MS,
  pendingThreadDeletes,
} from "@/lib/pending-thread-deletes"
import { useSettingsStore } from "@/lib/settings-store"
import { toast } from "@/lib/toast"
import * as coreApi from "@/services/backend/coreApi"

const folder: ChatFolder = { id: "test", name: "Tests", thread_ids: ["b", "a"] }
const folders: ChatFolder[] = [
  { id: "other", name: "Other", thread_ids: ["c"] },
  folder,
  { id: "empty", name: "Empty", thread_ids: [] },
]

function chat(id: string): ChatThread {
  return {
    id,
    title: "Test " + id,
    projectName: "Project",
    projectPath: "/work/project",
    messages: [],
    createdAt: "2026-03-10T00:00:00Z",
    updatedAt: "2026-03-10T00:00:00Z",
    session: id === "b" ? { activeTurnId: "turn-1" } : null,
  }
}

const initialChat = useChatStore.getState()
const initialSettings = useSettingsStore.getState()
const deleteThread = vi.fn()
const hidden = () => pendingThreadDeletes.store.getState().hidden
const current = () => useSettingsStore.getState().chatFolders

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(toast, "dismiss").mockReturnValue("dismissed")
  vi.spyOn(coreApi, "updateSettings").mockResolvedValue({})
  useChatStore.setState({ threads: ["a", "b", "c"].map(chat), deleteThread })
  useSettingsStore.setState({
    chatFolders: folders,
    toastEnabled: false,
  })
})

afterEach(() => {
  pendingThreadDeletes.flush()
  pendingThreadDeletes.store.setState({ hidden: {} })
  useChatListUndoStore.getState().clear()
  useChatStore.setState(initialChat, true)
  useSettingsStore.setState(initialSettings, true)
  vi.restoreAllMocks()
  deleteThread.mockClear()
  vi.useRealTimers()
})

describe("chat folder menu", () => {
  it("can remove just the folder and restore its order without touching chats", () => {
    removeChatFolderWithUndo("test")
    expect(current()).toEqual([folders[0], folders[2]])
    expect(hidden()).toEqual({})
    vi.advanceTimersByTime(DELETE_UNDO_MS)
    expect(deleteThread).not.toHaveBeenCalled()
    expect(undoChatListChange()).toBe(true)
    expect(current()).toEqual(folders)
  })

  it("identifies filtered and running chats before confirmation and does nothing on cancel", () => {
    const dialog = deleteChatFolderDialog(folder, 1)
    expect(dialog.title).toBe("Delete folder and 2 chats?")
    expect(dialog.description).toContain("Tests")
    expect(dialog.description).toContain("Test b\n• Test a")
    expect(dialog.description).toContain("1 chat hidden")
    expect(dialog.description).toContain("1 running chat")
    vi.advanceTimersByTime(DELETE_UNDO_MS)
    expect(deleteThread).not.toHaveBeenCalled()
    expect(current()).toEqual(folders)
    expect(hidden()).toEqual({})
  })

  it("restores both the folder and its chats with one undo", () => {
    deleteChatFolderDialog(folder, 2).action()
    expect(current()).toEqual([folders[0], folders[2]])
    expect(hidden()).toEqual({ b: true, a: true })
    vi.advanceTimersByTime(DELETE_UNDO_MS / 2)
    expect(undoChatListChange()).toBe(true)
    expect(hidden()).toEqual({})
    expect(current()).toEqual(folders)
    expect(undoChatListChange()).toBe(false)
    vi.advanceTimersByTime(DELETE_UNDO_MS)
    expect(deleteThread).not.toHaveBeenCalled()
  })

  it("commits just the confirmed set after the undo window, including hidden chats", async () => {
    deleteChatFolderDialog(folder, 1).action()
    await vi.advanceTimersByTimeAsync(DELETE_UNDO_MS - 1)
    expect(deleteThread).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(deleteThread.mock.calls).toEqual([["b"], ["a"]])
    expect(undoChatListChange()).toBe(false)
    expect(current()).toEqual([folders[0], folders[2]])
  })

  it("does not delete a changed folder with an outdated confirmation", () => {
    const warning = vi.spyOn(toast, "warning")
    const dialog = deleteChatFolderDialog(folder, 2)
    const updated = [{ ...folder, thread_ids: ["a", "c"] }]
    useSettingsStore.setState({ chatFolders: updated })
    dialog.action()
    expect(warning).toHaveBeenCalledOnce()
    expect(current()).toEqual(updated)
    expect(hidden()).toEqual({})
    expect(undoChatListChange()).toBe(false)
  })

  it("does not take ownership of an individually pending deletion", () => {
    deleteChats(["a"])
    const dialog = deleteChatFolderDialog(folder, 1)
    expect(dialog.title).toBe("Delete folder and 1 chat?")
    dialog.action()
    expect(undoChatListChange()).toBe(true)
    expect(hidden()).toEqual({ a: true })
    vi.advanceTimersByTime(DELETE_UNDO_MS)
    expect(deleteThread.mock.calls).toEqual([["a"]])
  })

  it("cancels the deletion if the settings save fails", async () => {
    useSettingsStore.setState({ toastEnabled: true })
    const offer = vi.spyOn(toast, "action").mockReturnValue("action")
    vi.mocked(coreApi.updateSettings).mockRejectedValueOnce(
      new Error("Offline")
    )
    deleteChatFolderDialog(folder, 2).action()
    await vi.advanceTimersByTimeAsync(DELETE_UNDO_MS)
    expect(offer).not.toHaveBeenCalled()
    expect(current()).toEqual(folders)
    expect(hidden()).toEqual({})
    expect(undoChatListChange()).toBe(false)
    expect(deleteThread).not.toHaveBeenCalled()
  })

  it("never dismisses a newer chat's Undo on a failed folder save", async () => {
    vi.mocked(coreApi.updateSettings).mockRejectedValueOnce(
      new Error("Offline")
    )
    deleteChatFolderDialog(folder, 2).action()
    deleteChats(["c"])
    await vi.advanceTimersByTimeAsync(1)
    expect(toast.dismiss).not.toHaveBeenCalled()
    expect(hidden()).toEqual({ c: true })
    expect(undoChatListChange()).toBe(true)
    expect(hidden()).toEqual({})
  })
})
