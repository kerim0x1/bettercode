import { checkoutKey } from "@/lib/checkout-path"
import type { LiveChat } from "./live-fleet-data"

export function chatFolderPath(chat: LiveChat) {
  return chat.worktreePath || chat.path || ""
}

export interface ChatFolder<T extends LiveChat = LiveChat> {
  key: string
  name: string
  path: string
  chats: T[]
  count: number
}

// Group for display only. Never change a user's sidebar folders or combine
// separate worktrees, even if they have the same project and branch names.
export function groupChatFolders<T extends LiveChat>(
  chats: T[],
  limit = chats.length
) {
  const groups = new Map<string, ChatFolder<T>>()
  chats.forEach((chat, index) => {
    const path = chatFolderPath(chat)
    const key = checkoutKey(path)
    let group = groups.get(key)
    if (!group) {
      if (index >= limit) return
      group = {
        key,
        name: path.split(/[/\\]/).filter(Boolean).at(-1) || path || "No folder",
        path,
        chats: [],
        count: 0,
      }
      groups.set(key, group)
    }
    group.count++
    if (index < limit) group.chats.push(chat)
  })
  return Array.from(groups.values())
}
