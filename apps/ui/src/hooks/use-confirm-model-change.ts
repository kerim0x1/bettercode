import { useCallback, useContext } from "react"
import { ArrowRightLeftIcon, GitCompareArrowsIcon, ZapIcon } from "lucide-react"
import { canonicalProviderKindAlias } from "@betterc0de/schema/provider-kind"
import { useConfirm } from "@/components/dialogs/confirm-provider"
import { useChatStore } from "@/lib/chat-store"
import {
  getProviderModel,
  supportsModelFastMode,
} from "@/lib/model-capabilities"
import { modelVendor } from "@/lib/model-vendor-logo"
import { usePreferencesStore } from "@/lib/preferences-store"
import { getProviderComposerSelection } from "@/lib/provider-composer-selection"
import type { UiProvider } from "@/lib/provider-types"
import { SampleTabContext, sampleFastMode } from "@/preview/sample-context"

export const CLAUDE_FAST_BILLING =
  "Claude bills Fast mode separately via the API or usage credits, even if you have usage left on your plan."

export function isClaudeProvider(provider?: UiProvider) {
  const kind = canonicalProviderKindAlias(
    provider?.providerKind ?? provider?.id
  )
  return kind === "claude" || kind === "anthropic_cli"
}

export type ModelChange = {
  provider: UiProvider
  modelId: string
  threadId?: string | null
  currentProviderId?: string | null
  currentModelId?: string | null
  currentFastMode?: boolean
  action?: "switch" | "enable" | "compare" | "new"
}

// Only intentional changes go through this dialog. Restoring a saved chat
// or refreshing the CLI catalog must never prompt or alter a selection.
export function useConfirmModelChange() {
  const confirm = useConfirm()
  const sampleTab = useContext(SampleTabContext)
  return useCallback(
    ({
      provider,
      modelId,
      threadId,
      currentProviderId,
      currentModelId,
      currentFastMode,
      action = "switch",
    }: ModelChange) => {
      const sameProvider = currentProviderId === provider.id
      if (action === "switch" && sameProvider && currentModelId === modelId)
        return true
      const model = getProviderModel(provider, modelId)
      const claude = isClaudeProvider(provider)
      if (
        !claude &&
        modelVendor({ id: modelId, name: model?.name })?.name !== "Claude"
      )
        return true
      const name = model?.name || modelId
      const label = /\bclaude\b/i.test(name) ? name : `Claude ${name}`
      if (action === "enable") {
        return confirm({
          icon: ZapIcon,
          title: `Enable Fast mode for ${label}?`,
          description: CLAUDE_FAST_BILLING,
          confirmLabel: "Enable Fast mode",
        })
      }

      const savedFast = sampleTab
        ? sampleFastMode(sampleTab, provider.id)
        : getProviderComposerSelection(
            provider.id,
            usePreferencesStore.getState().modelSelectionByProvider,
            threadId
              ? useChatStore.getState().settingsByThread[threadId]
                  ?.modelSelectionByProvider
              : undefined
          )?.fastMode
      const fast =
        supportsModelFastMode(provider, modelId) &&
        (sameProvider ? (currentFastMode ?? savedFast) : savedFast)
      const compare = action === "compare"
      const newChat = action === "new"
      return confirm({
        icon: fast
          ? ZapIcon
          : compare
            ? GitCompareArrowsIcon
            : ArrowRightLeftIcon,
        title: compare
          ? `Add ${label} to the comparison?`
          : newChat
            ? `Start a chat with ${label}?`
            : `Switch to ${label}?`,
        description: !claude
          ? `This model runs through ${provider.name}. Your provider’s usage rates apply.`
          : fast
            ? `Fast mode will be on. ${CLAUDE_FAST_BILLING}`
            : "This model will run at standard speed. Fast mode will be off.",
        confirmLabel: compare
          ? "Add model"
          : newChat
            ? "Start chat"
            : fast
              ? "Switch with Fast"
              : "Switch model",
      })
    },
    [confirm, sampleTab]
  )
}
