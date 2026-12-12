import { useEffect, useRef } from "react"
import { useChatStore } from "@/lib/chat-store"
import { resolveThreadRuntimePath } from "@/lib/thread-context"
import { selectEditorWorkspaceThread } from "@/lib/editor-workspace"
import { readEditorChatLayout } from "@/lib/editor-chat-layout"

const STORAGE_KEY = "betterc0de.editor.last-workspace"

/** Restore a known workspace when entering the editor without a folder. */
export function useEditorWorkspace(appMode: string, threadsReady: boolean) {
  const isEditor = appMode === "editor"
  // Subscribe only to coarse values needed in editor mode. Subscribing to the
  // full `threads` array at the app-shell root used to re-render the entire
  // app on every message hydration, neighbor prefetch and LRU eviction — even
  // in Agent and Design modes.
  const activeRuntimePath = useChatStore((state) => {
    if (!isEditor || !state.activeThreadId) return null
    return resolveThreadRuntimePath(
      state.threads.find((thread) => thread.id === state.activeThreadId)
    )
  })
  const hasRestorableWorkspace = useChatStore((state) => {
    if (!isEditor || activeRuntimePath) return false
    return state.threads.some((thread) =>
      Boolean(resolveThreadRuntimePath(thread))
    )
  })
  const entered = useRef(false)
  const remembered = useRef<string | null>(null)
  useEffect(() => {
    if (!isEditor) {
      entered.current = false
      return
    }
    // Launch-folder selection may have run earlier in the same effect flush.
    const store = useChatStore.getState()
    const activePath = resolveThreadRuntimePath(
      store.threads.find((thread) => thread.id === store.activeThreadId)
    )
    if (activePath) {
      entered.current = true
      if (remembered.current !== activePath) {
        remembered.current = activePath
        try {
          localStorage.setItem(STORAGE_KEY, activePath)
        } catch {
          /* Storage may be unavailable. */
        }
      }
      return
    }
    if (entered.current || !threadsReady) return
    let saved = remembered.current
    try {
      saved = localStorage.getItem(STORAGE_KEY) || saved
    } catch {
      /* Use the in-memory selection. */
    }
    const layout = readEditorChatLayout()
    const selectedThreadId = layout?.tabs.find(
      (tab) => tab.id === layout.activeTabId
    )?.threadId
    const thread = selectEditorWorkspaceThread(
      store.threads,
      saved,
      selectedThreadId
    )
    if (!thread) return // The initial thread list may still be loading.
    entered.current = true
    useChatStore.getState().setActiveThread(thread.id)
    window.dispatchEvent(
      new CustomEvent("betterc0de:open-thread", {
        detail: { threadId: thread.id },
      })
    )
  }, [isEditor, activeRuntimePath, hasRestorableWorkspace, threadsReady])
}
