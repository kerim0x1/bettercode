import type { ConversationImportCandidate } from "@betterc0de/schema"
import {
  conversationHistoryKey,
  conversationImportKey,
  distinctConversations,
  isImportable,
} from "./conversation-import"

// Local to this desktop. No titles, prompts, project paths or transcript data.
const STORAGE_KEY = "betterc0de-conversation-auto-import-v1"
const QUIET_MS = 5 * 60_000

interface AutoImport {
  since: number
  seen: string[]
}

export function readAutoImport(): AutoImport | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const value = JSON.parse(raw) as AutoImport
    return Number.isSafeInteger(value?.since) &&
      value.since > 0 &&
      Array.isArray(value.seen) &&
      value.seen.every((key) => typeof key === "string")
      ? value
      : null
  } catch {
    return null
  }
}

function remember(
  preference: AutoImport,
  candidates: readonly ConversationImportCandidate[]
) {
  const seen = new Set(preference.seen)
  for (const candidate of candidates) {
    seen.add(conversationHistoryKey(candidate))
    seen.add(conversationImportKey(candidate))
  }
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({ since: preference.since, seen: [...seen] })
  )
}

/** Everything already on screen stays a manual choice, even if edited later. */
export function setAutoImport(
  enabled: boolean,
  candidates: readonly ConversationImportCandidate[]
) {
  if (enabled) remember({ since: Date.now(), seen: [] }, candidates)
  else localStorage.removeItem(STORAGE_KEY)
}

/** Remember only confirmed copies so deleted chats stay deleted and failures can retry. */
export function rememberImportedChats(
  candidates: readonly ConversationImportCandidate[]
) {
  const preference = readAutoImport()
  if (preference) remember(preference, candidates)
}

export function newConversations(
  candidates: readonly ConversationImportCandidate[],
  preference: AutoImport,
  now = Date.now()
): ConversationImportCandidate[] {
  const seen = new Set(preference.seen)
  const exclude = new Set<string>()
  for (const candidate of candidates) {
    const key = conversationHistoryKey(candidate)
    // Both representations must be idle. An active CLI may have newer messages
    // than T3 has written to its own history, or vice versa.
    if (
      !isImportable(candidate) ||
      candidate.messageCount === null ||
      candidate.archived ||
      seen.has(key) ||
      seen.has(conversationImportKey(candidate)) ||
      !(
        Date.parse(candidate.startedAt ?? candidate.updatedAt) >
        preference.since
      ) ||
      !(Date.parse(candidate.updatedAt) <= now - QUIET_MS)
    )
      exclude.add(key)
  }
  return distinctConversations(
    candidates.filter(
      (candidate) => !exclude.has(conversationHistoryKey(candidate))
    )
  )
}
