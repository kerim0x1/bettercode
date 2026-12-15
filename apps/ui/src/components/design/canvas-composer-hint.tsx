import { FrameIcon, XIcon } from "lucide-react"
import {
  PromptInputHeader,
  usePromptInputController,
} from "@/components/ai-elements/prompt-input"
import { CANVAS_COMMAND, useCanvasAgentBridge } from "@/lib/canvas-agent-bridge"
import { findComposerTextarea } from "@/lib/composer-input"

export function CanvasComposerHint({ threadId }: { threadId: string | null }) {
  const { textInput } = usePromptInputController()
  const selected = useCanvasAgentBridge((state) =>
    state?.threadId === threadId ? state.selected : null
  )
  const issue = useCanvasAgentBridge((state) => state?.issue)
  if (selected === null || !CANVAS_COMMAND.test(textInput.value.trimStart()))
    return null
  return (
    <PromptInputHeader className="px-3 pt-2 pb-0 [[data-composer-layout=full]_&]:pt-10">
      <div className="flex w-full items-center gap-2 rounded-lg border border-border/70 bg-muted/40 py-1 pr-1 pl-2 text-[11px] leading-4 font-normal text-muted-foreground">
        <FrameIcon aria-hidden="true" className="size-3.5 shrink-0" />
        <span role="status" className="min-w-0 flex-1">
          {issue ??
            (selected
              ? `Share layout and up to 500 characters from each of ${selected} selected ${selected === 1 ? "item" : "items"}.`
              : "Describe what to draw. Select items on the canvas to share and edit them.")}
        </span>
        <button
          type="button"
          aria-label="Remove canvas command"
          onClick={() => {
            textInput.setInput(
              textInput.value.trimStart().replace(CANVAS_COMMAND, "")
            )
            findComposerTextarea(threadId)?.focus()
          }}
          className="grid size-6 shrink-0 place-items-center rounded-md hover:bg-accent hover:text-accent-foreground focus-visible:outline-2 focus-visible:outline-ring"
        >
          <XIcon className="size-3.5" />
        </button>
      </div>
    </PromptInputHeader>
  )
}
