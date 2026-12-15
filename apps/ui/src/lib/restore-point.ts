import { useChatStore } from "@/lib/chat-store"
import {
  snapshotFilesInWorkspace,
  useCheckpointStore,
} from "@/lib/checkpoint-store"
import type { RestorePointRequest } from "@/lib/confirm-action"
import { isEditorPathEqualOrInside } from "@/lib/editor-path"
import { useEditorStore } from "@/lib/editor-store"
import { HttpError } from "@/lib/errors/types"
import { applyLocalRewind } from "@/lib/message-rewind"
import { resolveThreadRuntimePath } from "@/lib/thread-context"
import { invalidateWorkspaceGit } from "@/lib/workspace-git-store"
import {
  loadThreadRestorePoint,
  restoreThreadCheckpointFiles,
  revertThreadCheckpoint,
  type ThreadRestorePoint,
} from "@/services/backend/coreApi"
import { rewindChatAfterAnswer } from "@/services/backend/rewind-api"

export type RestoreScope = "chat" | "code" | "both"
type FileTarget =
  | { kind: "git"; point: ThreadRestorePoint }
  | { kind: "snapshot"; id: string; count: number }
  | { kind: "unavailable"; reason: string }

export interface RestorePlan {
  target: RestorePointRequest
  title: string
  workspace: string | null
  timestamp: string
  lastMessageId: string
  laterCount: number
  files: FileTarget
}

const CHANGED =
  "This chat has changed. Close this dialog and choose the reply again."

function readBoundary({ threadId, messageId }: RestorePointRequest) {
  const state = useChatStore.getState()
  const thread = state.threads.find((entry) => entry.id === threadId)
  const index = thread?.messages.findIndex(
    (entry) => entry.id === messageId && entry.role === "assistant"
  )
  if (!thread || index === undefined || index < 0) throw new Error(CHANGED)
  if (
    state.streamingByThread[threadId]?.isStreaming ||
    state.autonomyByThread[threadId]?.status === "working"
  ) {
    throw new Error(
      "Wait for the current turn to finish or stop it before restoring."
    )
  }
  return {
    title: thread.title,
    workspace: resolveThreadRuntimePath(thread),
    timestamp: thread.messages[index]!.createdAt,
    lastMessageId: thread.messages.at(-1)!.id,
    laterCount: thread.messages.length - index - 1,
  }
}

function fileSnapshot({ threadId, messageId }: RestorePointRequest) {
  return useCheckpointStore
    .getState()
    .getCheckpointsForThread(threadId)
    .find(
      (entry) =>
        entry.messageId === messageId &&
        !entry.checkpointRef &&
        Object.keys(entry.files).length > 0
    )
}

async function resolveFiles(
  target: RestorePointRequest,
  workspace: string | null
): Promise<FileTarget> {
  if (target.imported)
    return {
      kind: "unavailable",
      reason: "Imported replies have no local file checkpoint.",
    }
  // The host can resolve exact turn boundaries even after the bounded
  // renderer cache has expired. Never guess one from a loaded page index.
  try {
    const point = await loadThreadRestorePoint(
      target.threadId,
      target.messageId
    )
    if (point) return { kind: "git", point }
  } catch (error) {
    // Permission and trust checks also apply when the renderer has a copy.
    const forbidden = error instanceof HttpError && error.status === 403
    return {
      kind: "unavailable",
      reason: forbidden
        ? "File access is blocked. Check this workspace’s trust and permissions on the desktop."
        : "The file checkpoint could not be verified. Check the desktop connection and try again.",
    }
  }
  const snapshot = fileSnapshot(target)
  if (snapshot) {
    const files = snapshotFilesInWorkspace(snapshot, workspace)
    if (!files)
      return {
        kind: "unavailable",
        reason: "The file snapshot does not match this chat’s workspace.",
      }
    return { kind: "snapshot", id: snapshot.id, count: files.length }
  }
  return {
    kind: "unavailable",
    reason: "No file checkpoint is available for this reply.",
  }
}

export async function planRestore(
  target: RestorePointRequest
): Promise<RestorePlan> {
  const boundary = readBoundary(target)
  const files = await resolveFiles(target, boundary.workspace)
  return { target, ...boundary, files }
}

export function scopeAvailable(plan: RestorePlan, scope: RestoreScope) {
  if (scope !== "code" && !plan.laterCount) return false
  return scope === "chat" || plan.files.kind !== "unavailable"
}

function refreshWorkspace(workspace: string | null) {
  if (!workspace) return
  invalidateWorkspaceGit(workspace)
  const editor = useEditorStore.getState()
  for (const tab of editor.tabs) {
    if (
      !tab.isDirty &&
      !tab.diff &&
      isEditorPathEqualOrInside(tab.filePath, workspace)
    ) {
      void editor.reloadFromDisk(tab.filePath)
    }
  }
}

function assertUnchanged(plan: RestorePlan) {
  const current = readBoundary(plan.target)
  if (
    current.lastMessageId !== plan.lastMessageId ||
    current.laterCount !== plan.laterCount ||
    current.workspace !== plan.workspace ||
    current.timestamp !== plan.timestamp
  ) {
    throw new Error(CHANGED)
  }
}

async function restoreChat(plan: RestorePlan) {
  const { threadId, messageId } = plan.target
  const result = await rewindChatAfterAnswer(
    threadId,
    messageId,
    plan.lastMessageId
  )
  if (!result.rewound)
    throw new Error(result.reason ?? "Could not restore the chat.")
  applyLocalRewind(threadId, messageId, result.deletedMessages, {
    lastMessageId: plan.lastMessageId,
  })
}

/** Only an explicit combined restore may use the host's checkpoint-revert
 * operation. A failed operation never falls back to another scope. */
export async function restorePoint(
  plan: RestorePlan,
  scope: RestoreScope
): Promise<string | null> {
  assertUnchanged(plan)
  const {
    files,
    target: { threadId, messageId },
  } = plan
  if (!scopeAvailable(plan, scope))
    throw new Error("This restore option is unavailable.")
  if (scope === "chat") {
    await restoreChat(plan)
    return null
  }
  if (files.kind === "unavailable") throw new Error(files.reason)
  if (files.kind === "snapshot") {
    const snapshot = fileSnapshot(plan.target)
    if (
      !plan.workspace ||
      snapshot?.id !== files.id ||
      Object.keys(snapshot.files).length !== files.count
    )
      throw new Error("That file snapshot has expired.")
    await useCheckpointStore
      .getState()
      .restoreCheckpoint(files.id, plan.workspace)
    refreshWorkspace(plan.workspace)
    if (scope === "both") {
      try {
        assertUnchanged(plan)
        await restoreChat(plan)
      } catch (error) {
        throw new Error(
          "Files were restored, but the chat could not be restored. " +
            (error instanceof Error ? error.message : "Check the connection.")
        )
      }
    }
    return null
  }
  const { turnCount, checkpointRef } = files.point
  if (scope === "code") {
    const result = await restoreThreadCheckpointFiles(
      threadId,
      turnCount,
      checkpointRef,
      messageId
    )
    if (!result.restored)
      throw new Error(result.reason ?? "Could not restore the project files.")
    refreshWorkspace(plan.workspace)
    return result.safetyRef
  }
  const result = await revertThreadCheckpoint(threadId, turnCount, {
    expectedMessageId: messageId,
    expectedLastMessageId: plan.lastMessageId,
  })
  if (!result.reverted)
    throw new Error(result.reason ?? "Could not restore the chat and files.")
  refreshWorkspace(plan.workspace)
  applyLocalRewind(threadId, messageId, result.deletedMessages, {
    lastMessageId: plan.lastMessageId,
    turnNumber: turnCount,
  })
  return result.safetyRef ?? null
}
