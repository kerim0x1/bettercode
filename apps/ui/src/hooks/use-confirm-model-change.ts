import { createElement, useCallback, useContext } from "react"
import {
  ArrowRightLeftIcon,
  GitCompareArrowsIcon,
  MessageSquarePlusIcon,
  ZapIcon,
} from "lucide-react"
import { canonicalProviderKindAlias } from "@betterc0de/schema/provider-kind"
import { useConfirm } from "@/components/dialogs/confirm-provider"
import { ModelChangePreview } from "@/components/dialogs/model-change-preview"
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
  currentProvider?: UiProvider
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
      currentProvider,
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
      const target = { provider, modelId }
      if (action === "enable") {
        return confirm({
          icon: ZapIcon,
          title: "Enable Fast mode?",
          preview: createElement(ModelChangePreview, {
            target,
            enable: true,
            fast: true,
            description: "Additional charges",
            billing: CLAUDE_FAST_BILLING,
          }),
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
            : newChat
              ? MessageSquarePlusIcon
              : ArrowRightLeftIcon,
        title: compare
          ? "Add model to comparison?"
          : newChat
            ? "Start a new chat?"
            : "Switch model?",
        preview: createElement(ModelChangePreview, {
          target,
          current:
            action === "switch" && currentModelId
              ? {
                  provider: sameProvider ? provider : currentProvider,
                  modelId: currentModelId,
                }
              : undefined,
          fast,
          description: !claude
            ? `This model runs through ${provider.name}. Your provider’s usage rates apply.`
            : fast
              ? "Fast mode will be on."
              : "Fast mode will be off.",
          billing: claude && fast ? CLAUDE_FAST_BILLING : undefined,
        }),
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
