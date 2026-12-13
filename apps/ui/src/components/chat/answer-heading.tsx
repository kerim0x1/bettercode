import { memo } from "react"
import { LayersIcon } from "lucide-react"
import { getModelInfo } from "@/lib/get-model-info"
import { logoNeedsDarkInvert } from "@/lib/logo-invert"
import { modelVendor } from "@/lib/model-vendor-logo"

interface ActivitySource {
  providerKind?: string
  parentAgentId?: string
  parentTaskId?: string
  parentToolId?: string
}

/** A child tool may use a different model. Only unambiguous top-level
 * activity can identify the author when the message lacks a model id. */
export function turnProvider(
  ...groups: (readonly ActivitySource[] | undefined)[]
) {
  let provider: string | undefined
  for (const group of groups) {
    for (const entry of group ?? []) {
      if (
        !entry.providerKind ||
        entry.parentAgentId ||
        entry.parentTaskId ||
        entry.parentToolId
      )
        continue
      if (provider && provider !== entry.providerKind) return undefined
      provider = entry.providerKind
    }
  }
  return provider
}

export interface AnswerSource {
  modelId?: string | null
  providerKind?: string
}

export function answerIdentity({ modelId, providerKind }: AnswerSource) {
  const model = getModelInfo(modelId ?? undefined)
  const vendor =
    (modelId && modelVendor({ id: modelId, name: model?.name })) ||
    (providerKind && modelVendor({ id: providerKind.replaceAll("_", "-") }))
  const codex =
    vendor &&
    vendor.name === "OpenAI" &&
    (providerKind === "codex" || /\bcodex\b/i.test(modelId ?? ""))
  const name = codex ? "Codex" : vendor ? vendor.name : "Agent"
  const logo = vendor ? vendor.logo : model?.logo
  const detail = model?.name.toLowerCase().startsWith(name.toLowerCase() + " ")
    ? model.name.slice(name.length + 1)
    : model?.name
  return { name, logo, detail: detail === name ? undefined : detail }
}

export function AnswerMark({ logo }: { logo?: string }) {
  return logo ? (
    <img
      alt=""
      src={logo}
      className={
        logoNeedsDarkInvert(logo)
          ? "object-contain dark:invert"
          : "object-contain"
      }
    />
  ) : (
    <LayersIcon aria-hidden="true" />
  )
}

/** Use the model recorded on this turn. A new composer selection belongs to
 * the next request, and should never relabel an earlier answer. */
export const AnswerHeading = memo(function AnswerHeading(source: AnswerSource) {
  const { name, logo, detail } = answerIdentity(source)
  return (
    <div className="not-prose" data-answer-heading="">
      <AnswerMark logo={logo} />
      {name}
      {detail && <span className="truncate">{detail}</span>}
    </div>
  )
})
