import { useChatStore } from "@/lib/chat-store"
import { openChatFromList } from "@/lib/chat-list-nav"
import { toast } from "@/lib/toast"

/**
 * Copies a whole chat into a standalone duplicate and opens the copy, so
 * work goes on independently while the original stays as it was.
 */
export async function forkChatAndOpen(threadId: string): Promise<void> {
  const forkId = await useChatStore.getState().forkThread(threadId)
  if (!forkId) {
    toast.error("This chat couldn't be forked.")
    return
  }
  const title = useChatStore
    .getState()
    .threads.find((thread) => thread.id === forkId)?.title
  openChatFromList(forkId, title || undefined)
}
