import { createContext, useCallback } from "react"
import { usePrompt } from "@/components/dialogs/prompt-provider"
import {
  addChatFolder,
  canAddChatFolder,
  chatFolderName,
  moveChatFolder,
  newChatFolderId,
  renameChatFolder,
  shiftChatFolder,
  type ChatFolder,
} from "@/lib/chat-folders"
import {
  createChatFolderWithChats,
  deleteChatFolderDialog,
  moveChatsToFolder,
  removeChatFolderWithUndo,
} from "@/lib/chat-list-actions"
import { useChatSelectionStore } from "@/lib/chat-list-selection"
import { useSettingsStore } from "@/lib/settings-store"
import type { ThreadConfirmDialog } from "@/lib/thread-confirm"

/** Personal folders are an organization layer exclusive to Folder list.
 * Both task feeds read the same chats without mutating these assignments. */
export function useChatFolders(
  onConfirm?: (dialog: ThreadConfirmDialog) => void
) {
  const prompt = usePrompt()
  const folders = useSettingsStore((s) => s.chatFolders)
  // Folder edits read the store at call time, so quick successive edits
  // build on each other instead of on the list this render saw.
  const saveFolders = useCallback(
    (edit: (folders: ChatFolder[]) => ChatFolder[]) => {
      const settings = useSettingsStore.getState()
      const next = edit(settings.chatFolders)
      if (next !== settings.chatFolders) {
        void settings.update({ chat_folders: next })
      }
    },
    []
  )

  const newFolder = useCallback(
    async (threadIds?: string[]) => {
      if (!canAddChatFolder(useSettingsStore.getState().chatFolders)) return
      const count = threadIds?.length ?? 0
      const raw = await prompt({
        title: "New folder",
        description:
          count === 0
            ? "Drag chats onto it, or use a chat's Move to folder."
            : count === 1
              ? "The chat moves into it."
              : `The ${count} chats move into it.`,
        inputLabel: "Folder name",
        icon: "folder-plus",
        confirmLabel: "Create folder",
      })
      const name = raw ? chatFolderName(raw) : null
      if (!name) return
      const folderId = newChatFolderId()
      if (threadIds && threadIds.length > 0) {
        createChatFolderWithChats({ id: folderId, name }, threadIds)
        useChatSelectionStore.getState().clear()
      } else {
        saveFolders((folders) => addChatFolder(folders, { id: folderId, name }))
      }
    },
    [prompt, saveFolders]
  )

  const renameFolder = useCallback(
    async (folderId: string) => {
      const folder = useSettingsStore
        .getState()
        .chatFolders.find((entry) => entry.id === folderId)
      if (!folder) return
      const raw = await prompt({
        title: "Rename folder",
        inputLabel: "Folder name",
        icon: "folder",
        defaultValue: folder.name,
        confirmLabel: "Rename",
      })
      const name = raw ? chatFolderName(raw) : null
      if (!name) return
      saveFolders((folders) => renameChatFolder(folders, folderId, name))
    },
    [prompt, saveFolders]
  )

  return {
    folders,
    newFolder,
    onPlaceThreads: moveChatsToFolder,
    onMoveFolder: (folderId: string, beforeId: string | null) =>
      saveFolders((folders) => moveChatFolder(folders, folderId, beforeId)),
    onShiftFolder: (folderId: string, step: -1 | 1) =>
      saveFolders((folders) => shiftChatFolder(folders, folderId, step)),
    onRenameFolder: renameFolder,
    onRemoveFolder: removeChatFolderWithUndo,
    onDeleteFolder: onConfirm
      ? (folder: ChatFolder, count: number) =>
          onConfirm(deleteChatFolderDialog(folder, count))
      : undefined,
  }
}

/** A portal keeps its list's context, including for nested worker rows. */
export const ChatFolderMenuContext = createContext<Pick<
  ReturnType<typeof useChatFolders>,
  "folders" | "newFolder"
> | null>(null)
