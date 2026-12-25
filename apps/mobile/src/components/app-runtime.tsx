import { forgetAllDrafts } from "@/lib/editor-drafts"
import { fileDocumentStorage } from "@/lib/file-documents"
import {
  memoryDocumentStorage,
  setDocumentStorage,
} from "@/lib/local-documents"
import { isReplayGapFrame } from "@/lib/runtime-events"
import { useAppStore } from "@/store/app-store"
import { useComposerSettings } from "@/store/composer-settings-store"
import { startQueueRunner } from "@/store/queue-runner"
import { useQueueStore } from "@/store/queue-store"
import { useSessionStore } from "@/store/session-store"
import {
  deliverTerminalFrame,
  setTerminalChannel,
} from "@/terminal/terminal-link"
import type { RemoteApi, RemoteChannel } from "@/transport/types"
import { useEffect, useRef } from "react"
import { AppState } from "react-native"

/**
 * Keeps the app connected: restores the pairing at start, opens the live
 * event stream of the current transport (paired desktop or demo), feeds its
 * events into the app store, sends queued messages, and re-checks the
 * session when the app comes back to the foreground and once a minute.
 */
export function AppRuntime() {
  const transport = useSessionStore((state) => state.transport)
  const mode = useSessionStore((state) => state.mode)
  const sessionState = useSessionStore((state) => state.state)
  const hydrate = useSessionStore((state) => state.hydrate)
  const check = useSessionStore((state) => state.check)
  const setSocketState = useSessionStore((state) => state.setSocketState)
  const setProtocol = useSessionStore((state) => state.setProtocol)
  const markAppUpdateRequired = useSessionStore(
    (state) => state.markAppUpdateRequired
  )
  const channelRef = useRef<RemoteChannel | null>(null)

  useEffect(() => {
    void hydrate()
  }, [hydrate])

  // Chat settings, queued messages and unsaved edits belong to the
  // connection they were made for: a paired desktop's are kept in the app's
  // documents across restarts, the demo's only in memory, and ending a
  // pairing ends them.
  useEffect(() => {
    if (!mode) return
    setDocumentStorage(
      mode === "live" ? fileDocumentStorage : memoryDocumentStorage()
    )
    useComposerSettings.getState().hydrate()
    useQueueStore.getState().hydrate()
  }, [mode])

  useEffect(() => {
    if (sessionState !== "unpaired") return
    useQueueStore.getState().discardAll()
    useComposerSettings.getState().forgetAll()
    forgetAllDrafts()
  }, [sessionState])

  useEffect(() => {
    if (!transport) {
      channelRef.current?.stop()
      channelRef.current = null
      useAppStore.getState().reset()
      return
    }

    const api = transport.api
    const pendingRefreshes = new Set<ReturnType<typeof setTimeout>>()
    const app = useAppStore.getState()
    app.reset()
    void Promise.allSettled([catchUpOnRequests(api), app.refreshProjects(api)])
    let connectedBefore = false
    const channel = transport.createChannel({
      onState: (state) => {
        setSocketState(state)
        // A reconnect after an outage re-checks the session at once instead
        // of leaving the composer disabled until the next periodic check.
        if (state === "live" && useSessionStore.getState().state !== "online")
          void check()
        // Activity frames sent while the phone was away are not replayed:
        // an approval answered on the desktop meanwhile would stay open.
        if (state === "live") {
          if (connectedBefore) void catchUpOnRequests(api)
          connectedBefore = true
        }
      },
      onProtocol: setProtocol,
      onUpdateRequired: () => markAppUpdateRequired(),
      // The host refused our token. `check()` clears the pairing when the
      // session is really gone; if the host still accepts it (a race with
      // a token rotation) the channel is told to try again by hand.
      onUnauthorized: () => {
        void check().then((stillPaired) => {
          if (stillPaired && channelRef.current === channel)
            channel.reconnectNow()
        })
      },
      onFrame: (frame) => {
        // The terminal's frames are the terminal screen's, not the chats'.
        if (deliverTerminalFrame(frame)) return
        if (isReplayGapFrame(frame)) {
          void reconcileHydratedState(api)
          return
        }
        const outcome = useAppStore.getState().applyFrame(frame)
        if (!outcome) return
        if (outcome.terminal) {
          const timer = setTimeout(() => {
            pendingRefreshes.delete(timer)
            const store = useAppStore.getState()
            void Promise.allSettled([
              store.loadMessages(api, outcome.threadId, true),
              store.loadActivities(api, outcome.threadId),
              store.refreshThreads(api),
            ])
          }, 180)
          pendingRefreshes.add(timer)
        } else if (outcome.refreshThreads) {
          void useAppStore
            .getState()
            .refreshThreads(api)
            .catch(() => undefined)
        }
      },
    })
    channelRef.current = channel
    setTerminalChannel(channel)
    channel.start()
    const stopQueue = startQueueRunner(api)

    const subscription = AppState.addEventListener("change", (nextState) => {
      if (nextState !== "active") return
      channel.reconnectNow()
      void check()
    })
    const healthTimer = setInterval(() => {
      if (AppState.currentState === "active") void check()
    }, 60_000)

    return () => {
      stopQueue()
      for (const timer of pendingRefreshes) clearTimeout(timer)
      clearInterval(healthTimer)
      subscription.remove()
      channel.stop()
      setTerminalChannel(null)
      if (channelRef.current === channel) channelRef.current = null
    }
  }, [check, markAppUpdateRequired, setProtocol, setSocketState, transport])

  return null
}

let catchUps = 0

/**
 * Loads what running chats wait for. The chat list comes first: it names the
 * turns that started while the phone was away. A newer call (a replay gap
 * follows a reconnect at once, another desktop was paired) takes over.
 */
async function catchUpOnRequests(
  api: RemoteApi,
  options: {
    reconcileStreams?: boolean
    alreadyLoaded?: ReadonlySet<string>
  } = {}
): Promise<void> {
  const { reconcileStreams = false, alreadyLoaded } = options
  const current = ++catchUps
  await useAppStore
    .getState()
    .refreshThreads(api, { reconcileStreams })
    .catch(() => undefined)
  if (current !== catchUps) return
  await useAppStore.getState().refreshAttention(api, alreadyLoaded)
}

async function reconcileHydratedState(api: RemoteApi): Promise<void> {
  const store = useAppStore.getState()
  const hydratedThreadIds = new Set([
    ...Object.keys(store.messagesByThread),
    ...Object.keys(store.activitiesByThread),
    ...Object.keys(store.requestsByThread),
  ])
  await Promise.allSettled([
    catchUpOnRequests(api, {
      reconcileStreams: true,
      alreadyLoaded: hydratedThreadIds,
    }),
    store.refreshProjects(api),
    ...[...hydratedThreadIds].flatMap((threadId) => [
      store.loadMessages(api, threadId, true),
      store.loadActivities(api, threadId),
    ]),
  ])
}
