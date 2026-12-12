/**
 * Codex speed: Standard, Fast (priority compute) or Ultrafast, OpenAI's
 * fastest tier. Fast is the composer's `fastMode`; Ultrafast rides on it as
 * the model option `ultrafastMode`, which Codex models only carry when
 * `model/list` reports the tier. Ultrafast keeps `fastMode` on, so a model
 * without it falls back to Fast rather than standard speed.
 */
import type { ProviderOptionSelection } from "@betterc0de/schema"
import { useChatStore } from "@/lib/chat-store"
import { updateProviderComposerSelection } from "@/lib/composer-preferences"
import { usePreferencesStore } from "@/lib/preferences-store"
import { getProviderComposerSelection } from "@/lib/provider-composer-selection"

export const ULTRAFAST_OPTION_ID = "ultrafastMode"

export type ComposerSpeed = "standard" | "fast" | "ultrafast"

export function readUltrafastSelection(
  selections: ReadonlyArray<ProviderOptionSelection> | null | undefined
): boolean {
  return (
    selections?.some(
      (selection) =>
        selection.id === ULTRAFAST_OPTION_ID && selection.value === true
    ) ?? false
  )
}

export function writeUltrafastSelection(
  selections: ReadonlyArray<ProviderOptionSelection> | null | undefined,
  value: boolean
): ProviderOptionSelection[] {
  const rest = (selections ?? []).filter(
    (selection) => selection.id !== ULTRAFAST_OPTION_ID
  )
  return value ? [...rest, { id: ULTRAFAST_OPTION_ID, value: true }] : rest
}

export function composerSpeed(
  fastMode: boolean,
  ultrafastMode: boolean
): ComposerSpeed {
  if (ultrafastMode) return "ultrafast"
  return fastMode ? "fast" : "standard"
}

/** Store the Ultrafast choice beside the provider's other model options. */
export function setComposerUltrafastMode(
  threadId: string | null | undefined,
  providerId: string | undefined,
  value: boolean
): void {
  const prefs = usePreferencesStore.getState()
  const settings = threadId
    ? useChatStore.getState().settingsByThread[threadId]
    : undefined
  const targetProviderId =
    providerId ?? settings?.selectedProviderId ?? prefs.selectedProviderId
  if (!targetProviderId) return
  // Read the same merge the send path reads (use-chat-submit).
  const current = getProviderComposerSelection(
    targetProviderId,
    prefs.modelSelectionByProvider,
    settings?.modelSelectionByProvider
  )?.optionSelections
  if (readUltrafastSelection(current) === value) return
  updateProviderComposerSelection(threadId ?? null, targetProviderId, {
    optionSelections: writeUltrafastSelection(current, value),
  })
}

/** Whether Ultrafast is chosen for this chat's provider. */
export function useComposerUltrafastMode(
  threadId: string | null | undefined,
  providerId: string | undefined
): boolean {
  const fromPrefs = usePreferencesStore((state) =>
    providerId ? state.modelSelectionByProvider[providerId] : undefined
  )
  const fromThread = useChatStore((state) =>
    threadId && providerId
      ? state.settingsByThread[threadId]?.modelSelectionByProvider?.[providerId]
      : undefined
  )
  return readUltrafastSelection(
    { ...fromPrefs, ...fromThread }.optionSelections
  )
}
