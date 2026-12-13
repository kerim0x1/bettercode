import { useEffect, useState } from "react"
import {
  listProviderConnectors,
  type ConnectorSnapshot,
} from "@/services/backend/providersApi"
import type { UiProvider } from "@/lib/provider-types"
import { SETTINGS_UPDATED_EVENT } from "@/lib/settings-store"
import {
  PROVIDER_METADATA_CHANGED_EVENT,
  type ProviderMetadataChangedDetail,
} from "@/lib/provider-metadata-events"

interface Reading {
  key: string
  data?: ConnectorSnapshot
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
    if (!id) return
    const controller = new AbortController()
    const { signal } = controller
    void listProviderConnectors(id, cwd, signal).then(
      (data) => {
        if (!signal.aborted) setReading({ key, data })
      },
      () => {
        if (!signal.aborted) setReading({ key, failed: true })
      }
    )
    return () => controller.abort()
  }, [id, key, cwd])

  // Also gate at render time. A fast provider switch must never expose the
  // previous account's tools for one frame or while a new request is pending.
  const current = reading?.key === key ? reading : undefined
  return {
    loading: !!id && !current,
    failed: current?.failed,
    partial: current?.data?.partial,
    items: current?.data?.items ?? [],
  }
}
