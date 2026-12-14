import { ArrowRightIcon, CoinsIcon, InfoIcon, ZapIcon } from "lucide-react"
import { ProviderIcon } from "@/components/provider-icon"
import { getProviderModel } from "@/lib/model-capabilities"
import { displayModelName } from "@/lib/model-display-name"
import { modelIconProvider } from "@/lib/model-vendor-logo"
import type { UiProvider } from "@/lib/provider-types"
import "./model-change-preview.css"

type Selection = { provider?: UiProvider; modelId: string }

function ModelLabel({
  provider,
  modelId,
  caption,
}: Selection & { caption?: "Current" | "New" }) {
  const providerName = provider?.name.replace(/\s+\(?CLI\)?$/i, "")
  const name = displayModelName(
    modelId,
    getProviderModel(provider, modelId)?.name
  )
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      {provider?.logo && (
        <span data-model-mark="" aria-hidden="true">
          <ProviderIcon
            provider={modelIconProvider(provider, { id: modelId, name })}
            className="size-5"
          />
        </span>
      )}
      <div className="min-w-0">
        <div className="text-xs leading-4">
          {caption && <>{caption} · </>}
          <bdi>{providerName || "Model"}</bdi>
        </div>
        <div className="mt-0.5 text-sm leading-5 font-semibold text-popover-foreground">
          <bdi>{name}</bdi>
        </div>
      </div>
    </div>
  )
}

export function ModelChangePreview({
  current,
  target,
  enable,
  fast,
  billing,
  description,
}: {
  current?: Selection
  target: Selection
  enable?: boolean
  fast?: boolean
  billing?: string
  description: string
}) {
  const NoticeIcon = billing ? CoinsIcon : InfoIcon
  return (
    <div data-model-preview="">
      <div data-model-route={current ? "switch" : "single"}>
        {current ? (
          <>
            <ModelLabel {...current} caption="Current" />
            <span data-model-arrow="" aria-hidden="true">
              <ArrowRightIcon size={15} />
            </span>
            <ModelLabel {...target} caption="New" />
          </>
        ) : (
          <>
            <ModelLabel {...target} />
            <div className="flex items-center gap-2 text-xs">
              {enable && (
                <>
                  Standard <ArrowRightIcon aria-hidden="true" size={14} />
                  <span className="sr-only">to</span>
                </>
              )}
              {fast ? (
                <span data-model-fast="">
                  <ZapIcon size={12} fill="currentColor" aria-hidden="true" />
                  Fast
                </span>
              ) : (
                "Standard"
              )}
            </div>
          </>
        )}
      </div>
      <div data-model-notice={billing ? "billing" : "info"}>
        <NoticeIcon size={16} aria-hidden="true" />
        <div>
          <div className="font-medium text-popover-foreground">
            {description}
          </div>
          {billing && <p className="mt-0.5">{billing}</p>}
        </div>
      </div>
    </div>
  )
}
