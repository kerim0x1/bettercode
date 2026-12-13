import { memo } from "react"
import { LayersIcon } from "lucide-react"
import { getModelInfo } from "@/lib/get-model-info"
import { logoNeedsDarkInvert } from "@/lib/logo-invert"
import { cn } from "@/lib/utils"

/** Use the model recorded on this turn. A new composer selection belongs to
 * the next request, and should never relabel an earlier answer. */
export const AnswerHeading = memo(function AnswerHeading({
  modelId,
}: {
  modelId?: string | null
}) {
  const model = getModelInfo(modelId ?? undefined)
  return (
    <div className="not-prose" data-answer-heading="">
      {model?.logo ? (
        <img
          alt=""
          src={model.logo}
          className={cn(
            "object-contain",
            logoNeedsDarkInvert(model.logo) && "dark:invert"
          )}
        />
      ) : (
        <LayersIcon aria-hidden="true" />
      )}
      Agent
      {model && <span className="truncate">{model.name}</span>}
    </div>
  )
})
