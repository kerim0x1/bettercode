import { useEffect, useRef, useState } from "react"
import {
  listProviderConnectors,
  type ConnectorSnapshot,
} from "@/services/backend/providersApi"
import type { UiProvider } from "@/lib/provider-types"
import { HttpError } from "@/lib/errors"
import { SETTINGS_UPDATED_EVENT } from "@/lib/settings-store"
import {
  PROVIDER_METADATA_CHANGED_EVENT,
  type ProviderMetadataChangedDetail,
} from "@/lib/provider-metadata-events"

interface Reading {
  key: string
  data?: ConnectorSnapshot
  checked?: boolean
  failed?: boolean
}

export function useProviderConnectors(
  provider: UiProvider,
  enabled: boolean,
  revision: number,
  cwd?: string | null
) {
  const kind = provider.providerKind || provider.id
  const id =
    enabled && ["codex", "claude", "claude-terminal"].includes(kind)
      ? provider.providerInstanceId || provider.id
      : null
  const lastRevision = useRef(revision)
  const [reading, setReading] = useState<Reading>()
  const [generation, invalidate] = useState(0)
  const key = JSON.stringify([
    id,
    provider.continuationKey,
    provider.configured,
    cwd,
    revision,
    generation,
  ])

  // Changing an account overlay intentionally preserves the continuation key
  // for existing chats. Its cached connector list must still be invalidated.
  useEffect(() => {
    if (!id) return
    const refresh = (event: Event) => {
      const detail = (event as CustomEvent<ProviderMetadataChangedDetail>)
        .detail
      if (detail?.providerInstanceId && detail.providerInstanceId !== id) return
      invalidate((value) => value + 1)
    }
    window.addEventListener(SETTINGS_UPDATED_EVENT, refresh)
    window.addEventListener(PROVIDER_METADATA_CHANGED_EVENT, refresh)
    return () => {
      window.removeEventListener(SETTINGS_UPDATED_EVENT, refresh)
      window.removeEventListener(PROVIDER_METADATA_CHANGED_EVENT, refresh)
    }
  }, [id])

  useEffect(() => {
    const force = lastRevision.current !== revision
    lastRevision.current = revision
    if (!id) return
    const controller = new AbortController()
    const { signal } = controller
    // The local catalog loads in milliseconds. A cold Codex app/list can
    // take several seconds. Never let a late cache read replace the reply.
    let synced = false
    let failed = false
    let local: ConnectorSnapshot | undefined
    void listProviderConnectors(id, cwd, signal).then(
      (data) => {
        if (signal.aborted || synced) return
        local = data
        setReading({ key, data, failed, checked: failed })
      },
      () => undefined
    )
    void listProviderConnectors(id, cwd, signal, force ? "force" : "auto").then(
      (data) => {
        synced = true
        if (!signal.aborted) setReading({ key, data, checked: true })
      },
      (error: unknown) => {
        // An offline refresh can finish before the local read. A refusal or
        // replacement, however, invalidates the entire original snapshot.
        if (
          error instanceof HttpError &&
          [401, 403, 404, 409].includes(error.status)
        ) {
          synced = true
          local = undefined
        }
        failed = true
        if (!signal.aborted)
          setReading({ key, data: local, failed: true, checked: true })
      }
    )
    return () => controller.abort()
  }, [id, key, cwd, revision])

  // Also gate at render time. A fast provider switch must never expose the
  // previous account's tools for one frame or while a new request is pending.
  const current = reading?.key === key ? reading : undefined
  return {
    key,
    loading: !!id && !current,
    syncing: !!id && !current?.checked,
    failed: current?.failed,
    partial: current?.data?.partial,
    items: current?.failed
      ? (current.data?.items ?? []).map(
          (item): ConnectorSnapshot["items"][number] =>
            item.status === "available" && item.source !== "mcp"
              ? {
                  ...item,
                  status: item.source === "claude-ai" ? "previous" : "reported",
                }
              : item
        )
      : (current?.data?.items ?? []),
  }
}
