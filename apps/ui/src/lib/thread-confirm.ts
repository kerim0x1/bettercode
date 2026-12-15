import type { ActionConfirmation, ChatReview } from "@/lib/confirm-action"
import { useSettingsStore } from "@/lib/settings-store"

export type ThreadConfirmDialog = ActionConfirmation

/**
 * Archive and delete from menus ask first only while Settings → General →
 * Confirm Archive / Confirm Delete is on; otherwise the action runs at once.
 * Without a dialog host, archive still runs (it can be undone with
 * /unarchive) and delete does nothing, as before.
 */
export function runThreadAction(
  kind: "archive" | "delete",
  dialog: ThreadConfirmDialog,
  onConfirm?: (dialog: ThreadConfirmDialog) => void
): void {
  const settings = useSettingsStore.getState()
  const ask =
    kind === "archive" ? settings.confirmArchive : settings.confirmDelete
  if (ask && onConfirm) {
    onConfirm(dialog)
    return
  }
  if (!ask || kind === "archive") dialog.action()
}

/** Keep the complete plain-text description for hosts without a review list. */
function chatDialog(
  title: string,
  confirmLabel: string,
  review: ChatReview,
  action: () => void
): ThreadConfirmDialog {
  const { container, chats, remaining, summary, warnings, undo } = review
  const description = [
    container?.name,
    chats.length === 1 && !container
      ? `"${chats[0]}"`
      : chats.map((name) => "• " + name).join("\n"),
    remaining > 0 && `+ ${remaining} more`,
    summary,
    ...(warnings ?? []),
    undo,
  ]
    .filter(Boolean)
    .join("\n")
  return { title, description, confirmLabel, review, action }
}

function chatTitle(title?: string) {
  return title?.trim() || "New chat"
}

export function archiveChatDialog(
  title: string | undefined,
  action: () => void
): ThreadConfirmDialog {
  return chatDialog(
    "Archive chat?",
    "Archive chat",
    {
      operation: "archive",
      summary:
        "This chat will leave the sidebar. Use /unarchive to bring it back.",
      chats: [chatTitle(title)],
      remaining: 0,
    },
    action
  )
}

const undoHint = "You can undo this for a few seconds."

export function deleteChatDialog(
  title: string | undefined,
  action: () => void,
  timing: "delayed" | "immediate" = "delayed"
): ThreadConfirmDialog {
  return chatDialog(
    "Delete chat?",
    "Delete chat",
    {
      operation: "delete",
      summary:
        timing === "immediate"
          ? "This permanently deletes the chat and its messages. Project files stay on disk."
          : "This removes the chat and its messages. Project files stay on disk.",
      chats: [chatTitle(title)],
      remaining: 0,
      undo: timing === "delayed" ? undoHint : undefined,
    },
    action
  )
}

export function deleteChatsDialog(
  threads: readonly { title?: string }[],
  action: () => void,
  container?: ChatReview["container"],
  warnings?: string[]
): ThreadConfirmDialog {
  const count = threads.length
  if (!container && count === 1)
    return deleteChatDialog(threads[0].title, action)
  const folder = container?.kind === "folder"
  const quantity = `${count} ${count === 1 ? "chat" : "chats"}`
  const chats = threads.slice(0, 4).map(({ title }) => chatTitle(title))
  const target = folder
    ? count
      ? `folder and ${quantity}`
      : "folder"
    : quantity
  return chatDialog(
    `Delete ${target}?`,
    folder && count ? "Delete folder and chats" : `Delete ${target}`,
    {
      operation: "delete",
      summary: folder
        ? "The folder will leave the sidebar. Project files stay on disk."
        : "This also deletes the messages in each chat. Project files stay on disk.",
      container,
      chats,
      remaining: count - chats.length,
      warnings,
      undo: undoHint,
    },
    action
  )
}

export function deleteProjectChatsDialog(
  projectName: string,
  threads: readonly { title?: string }[],
  action: () => void
): ThreadConfirmDialog {
  return deleteChatsDialog(threads, action, {
    kind: "project",
    name: projectName,
  })
}
