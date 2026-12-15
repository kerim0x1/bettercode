import type {
  ChatThread,
  ConversationImportCandidate,
  ConversationImportList,
} from "@betterc0de/schema"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { cacheThreadSettings, useChatStore } from "@/lib/chat-store"
import {
  newConversations,
  readAutoImport,
  rememberImportedChats,
  setAutoImport,
} from "@/lib/conversation-auto-import"
import {
  CONVERSATION_IMPORT_UI_BATCH,
  conversationHistoryKey,
  conversationImportKey,
  distinctConversations,
  filterConversationCandidates,
  groupConversationCandidates,
  isImportable,
  withSelection,
  type ConversationImportFilter,
  type ConversationImportGroup,
} from "@/lib/conversation-import"
import { mergeStoredThreadSettings } from "@/lib/thread-settings-sync"
import {
  importConversations,
  listConversationImports,
} from "@/services/backend/conversation-import-api"
import { isRemoteRuntime } from "@/services/backend/runtime"
import { hasElectronApi } from "@/services/ipc-facade"
import { toast } from "@/lib/toast"
import { mergePersistedThreadSkeletons } from "@/hooks/use-persisted-threads"

export interface ConversationImportOutcome {
  imported: number
  /** Already in BetterC0de. */
  skipped: number
  failed: Array<{ key: string; title: string; error: string }>
}

export interface ConversationImportState {
  list: ConversationImportList | null
  loading: boolean
  loadError: string | null
  filter: ConversationImportFilter
  setFilter: (filter: ConversationImportFilter) => void
  query: string
  setQuery: (query: string) => void
  autoImport: boolean
  changeAutoImport: (enabled: boolean) => void
  preferenceError: string | null
  /** The filtered sessions, grouped by project. */
  groups: ConversationImportGroup[]
  selected: ReadonlySet<string>
  /** Selected sessions that can be imported, under any filter. */
  selectedCount: number
  select: (candidates: ConversationImportCandidate[], checked: boolean) => void
  clearSelection: () => void
  importing: boolean
  progress: { done: number; total: number } | null
  outcome: ConversationImportOutcome | null
  reload: (refresh?: boolean) => void
  runImport: () => Promise<ConversationImportOutcome | null>
}

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback
}

/** Puts imported chats into the chat list without reloading it. */
function addImportedThreads(threads: ChatThread[]): void {
  if (threads.length === 0) return
  useChatStore.setState((state) => ({
    settingsByThread: mergeStoredThreadSettings(
      state.settingsByThread,
      threads,
      state.settingsByThread
    ).settingsByThread,
    threads: mergePersistedThreadSkeletons(state.threads, threads),
  }))
  cacheThreadSettings()
}

function isLocalDesktop() {
  return hasElectronApi() && !isRemoteRuntime()
}

function selectedChats(
  candidates: ConversationImportCandidate[],
  selected: ReadonlySet<string>
) {
  return distinctConversations(
    candidates.filter(
      (candidate) =>
        isImportable(candidate) &&
        selected.has(conversationImportKey(candidate))
    )
  )
}

async function copyConversations(
  list: ConversationImportList,
  candidates: ConversationImportCandidate[],
  active: () => boolean,
  onProgress?: (done: number) => void
) {
  const outcome: ConversationImportOutcome = {
    imported: 0,
    skipped: 0,
    failed: [],
  }
  const linked = new Map<string, string>()
  for (
    let start = 0;
    start < candidates.length && active() && isLocalDesktop();
    start += CONVERSATION_IMPORT_UI_BATCH
  ) {
    const batch = candidates.slice(start, start + CONVERSATION_IMPORT_UI_BATCH)
    try {
      const { results } = await importConversations(batch)
      const confirmed = batch.filter((_, index) => {
        const status = results[index]?.status
        return status === "imported" || status === "skipped"
      })
      if (confirmed.length) rememberImportedChats(confirmed)
      const threads: ChatThread[] = []
      for (const [index, item] of results.entries()) {
        const candidate = batch[index]
        if (!candidate) continue
        if (item.threadId)
          linked.set(conversationHistoryKey(candidate), item.threadId)
        if (item.status === "imported") {
          outcome.imported += 1
          if (item.thread) threads.push(item.thread)
        } else if (item.status === "skipped") {
          outcome.skipped += 1
        } else {
          outcome.failed.push({
            key: conversationImportKey(candidate),
            title: candidate.title,
            error: item.error ?? "This conversation couldn't be imported.",
          })
        }
      }
      addImportedThreads(threads)
    } catch (error) {
      // Stop after a transport failure. A later manual retry can recheck the
      // remaining selection without resending requests to an unavailable host.
      const message = errorText(
        error,
        "These conversations couldn't be imported."
      )
      for (const candidate of batch) {
        outcome.failed.push({
          key: conversationImportKey(candidate),
          title: candidate.title,
          error: message,
        })
      }
      break
    }
    onProgress?.(start + batch.length)
  }
  return {
    outcome,
    list: {
      ...list,
      candidates: list.candidates.map((candidate) => {
        const threadId = linked.get(conversationHistoryKey(candidate))
        return threadId ? { ...candidate, threadId } : candidate
      }),
    },
  }
}

async function scan(refresh: boolean) {
  if (!isLocalDesktop())
    throw new Error("Open BetterC0de on this computer to import chats.")
  const list = await listConversationImports({ refresh })
  const preference = readAutoImport()
  if (!preference) return { list, outcome: null }
  // Keep the ids of chats already present through other windows or native
  // BetterC0de sessions. Removing one later must not revive its CLI copy.
  const linked = list.candidates.filter((candidate) => !isImportable(candidate))
  if (linked.length) rememberImportedChats(linked)
  const candidates = newConversations(list.candidates, preference)
  if (candidates.length) {
    return copyConversations(
      list,
      candidates,
      () => readAutoImport()?.since === preference.since
    )
  }
  return { list, outcome: null }
}

// A dialog opened during startup joins the same scan and sees the same results.
let pendingScan: ReturnType<typeof scan> | null = null
function scanLocalChats(refresh = false) {
  pendingScan ??= scan(refresh).finally(() => {
    pendingScan = null
  })
  return pendingScan
}

const CHECK_INTERVAL = 5 * 60_000
let openPickers = 0

/** Recheck on return to the desktop and while it stays open. Never race
 * the selections in an open dialog or read a history without opt-in. */
export function useAutoConversationImport(threadsReady: boolean) {
  useEffect(() => {
    if (!threadsReady || !isLocalDesktop()) return
    let nextCheck = 0
    let active = true
    const warn = () => {
      if (active)
        toast.warning("Couldn't import all new chats.", {
          description: "Review your local chats in Settings → General.",
        })
    }
    const check = () => {
      if (
        openPickers ||
        Date.now() < nextCheck ||
        !isLocalDesktop() ||
        !readAutoImport()
      )
        return
      nextCheck = Date.now() + CHECK_INTERVAL
      void scanLocalChats()
        .then(({ outcome }) => {
          if (outcome?.failed.length) warn()
          else if (active && outcome?.imported) {
            toast.success(
              `Imported ${outcome.imported} new ${outcome.imported === 1 ? "chat" : "chats"}.`
            )
          }
        })
        .catch(warn)
    }
    check()
    const whenVisible = () => {
      if (!document.hidden) check()
    }
    const interval = window.setInterval(whenVisible, CHECK_INTERVAL)
    document.addEventListener("visibilitychange", whenVisible)
    window.addEventListener("focus", whenVisible)
    return () => {
      active = false
      window.clearInterval(interval)
      document.removeEventListener("visibilitychange", whenVisible)
      window.removeEventListener("focus", whenVisible)
    }
  }, [threadsReady])
}

/**
 * The conversation import picker's state: the sessions the backend found,
 * the selection, and an import that runs in small batches so the picker can
 * show its progress. The scan starts when the picker mounts.
 */
export function useConversationImport(): ConversationImportState {
  const [list, setList] = useState<ConversationImportList | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [filter, setFilter] = useState<ConversationImportFilter>("all")
  const [query, setQuery] = useState("")
  const [autoImport, setEnabled] = useState(
    () => isLocalDesktop() && Boolean(readAutoImport())
  )
  const [preferenceError, setPreferenceError] = useState<string | null>(null)
  const [selected, setSelected] = useState<ReadonlySet<string>>(
    () => new Set<string>()
  )
  const [importing, setImporting] = useState(false)
  const [progress, setProgress] = useState<{
    done: number
    total: number
  } | null>(null)
  const [outcome, setOutcome] = useState<ConversationImportOutcome | null>(null)
  const mounted = useRef(true)
  const loadSeq = useRef(0)

  const reload = useCallback((refresh = false) => {
    const seq = ++loadSeq.current
    setLoading(true)
    setLoadError(null)
    setOutcome(null)
    scanLocalChats(refresh)
      .then(({ list: next, outcome }) => {
        if (!mounted.current || seq !== loadSeq.current) return
        setList(next)
        setOutcome(outcome)
        setEnabled(Boolean(readAutoImport()))
        setSelected(
          (current) =>
            new Set(
              selectedChats(next.candidates, current).map(conversationImportKey)
            )
        )
      })
      .catch((error: unknown) => {
        if (!mounted.current || seq !== loadSeq.current) return
        setLoadError(
          errorText(error, "Couldn't read the earlier conversations.")
        )
      })
      .finally(() => {
        if (mounted.current && seq === loadSeq.current) setLoading(false)
      })
  }, [])

  useEffect(() => {
    openPickers++
    mounted.current = true
    reload()
    return () => {
      openPickers--
      mounted.current = false
    }
  }, [reload])

  const groups = useMemo(
    () =>
      groupConversationCandidates(
        filterConversationCandidates(
          list?.candidates ?? [],
          filter,
          query,
          selected
        )
      ),
    [list, filter, query, selected]
  )
  const selectedCandidates = useMemo(
    () => selectedChats(list?.candidates ?? [], selected),
    [list, selected]
  )

  function changeAutoImport(enabled: boolean) {
    if (!isLocalDesktop() || (enabled && !list)) return
    try {
      setAutoImport(enabled, list?.candidates ?? [])
      setEnabled(enabled)
      setPreferenceError(null)
    } catch {
      setPreferenceError(
        "Couldn't save your automatic import preference on this computer."
      )
    }
  }

  const select = useCallback(
    (candidates: ConversationImportCandidate[], checked: boolean) => {
      setSelected((current) =>
        withSelection(current, candidates, checked, list?.candidates)
      )
    },
    [list]
  )

  async function runImport(): Promise<ConversationImportOutcome | null> {
    const total = selectedCandidates.length
    if (!list || !total || loading || importing || !isLocalDesktop())
      return null
    setImporting(true)
    setOutcome(null)
    setProgress({ done: 0, total })
    const result = await copyConversations(
      list,
      selectedCandidates,
      () => mounted.current,
      (done) => {
        if (mounted.current) setProgress({ done, total })
      }
    )
    if (!mounted.current) return result.outcome
    setList(result.list)
    setSelected(
      new Set(
        selectedChats(result.list.candidates, selected).map(
          conversationImportKey
        )
      )
    )
    setImporting(false)
    setProgress(null)
    setOutcome(result.outcome)
    return result.outcome
  }

  return {
    list,
    loading,
    loadError,
    filter,
    setFilter,
    query,
    setQuery,
    autoImport,
    changeAutoImport,
    preferenceError,
    groups,
    selected,
    selectedCount: selectedCandidates.length,
    select,
    clearSelection: () => setSelected(new Set()),
    importing,
    progress,
    outcome,
    reload,
    runImport,
  }
}
