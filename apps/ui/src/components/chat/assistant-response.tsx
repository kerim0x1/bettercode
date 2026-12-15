import { memo, useMemo } from "react"
import { UserRoundIcon } from "lucide-react"
import {
  MessageResponse,
  type MessageResponseProps,
} from "@/components/ai-elements/message"
import {
  splitAssistantDialogue,
  type DialogueTurn,
} from "@/lib/assistant-dialogue"
import { modelVendor } from "@/lib/model-vendor-logo"
import { affectUI } from "@/lib/ui-preview"
import { AnswerMark, answerIdentity, type AnswerSource } from "./answer-heading"
import "./assistant-response.css"

type ResponseProps = AnswerSource &
  Pick<
    MessageResponseProps,
    "concealCodeBlocks" | "workspaceRoot" | "streaming"
  > & { children: string }

function Speaker({
  turn,
  author,
  claudeModel,
}: {
  turn: DialogueTurn
  author: ReturnType<typeof answerIdentity>
  claudeModel?: string
}) {
  const vendor =
    turn.kind === "provider" ? modelVendor({ id: turn.name }) : null
  const label =
    turn.kind === "self" && author.name !== "Agent"
      ? author.name
      : /^claude$/i.test(turn.name)
        ? claudeModel
        : undefined
  return (
    <div
      className="not-prose"
      data-dialogue-speaker={vendor?.name ?? turn.kind}
    >
      {turn.kind === "person" ? (
        <UserRoundIcon aria-hidden="true" />
      ) : (
        <AnswerMark logo={vendor?.logo ?? author.logo} />
      )}
      <span>{turn.name}</span>
      <span className="sr-only">: </span>
      {label && (
        <small
          title={
            turn.kind === "self"
              ? "Answer provider"
              : "Model mentioned in the answer"
          }
        >
          {label}
        </small>
      )}
    </div>
  )
}

/** Quoted speakers are part of one answer. Copy, retry, find and persistence
 * still operate on the original message and its recorded author. */
export const AssistantResponse = memo(function AssistantResponse({
  children,
  modelId,
  providerKind,
  ...markdown
}: ResponseProps) {
  const parts = useMemo(
    () => (affectUI ? splitAssistantDialogue(children) : null),
    [children]
  )
  if (!parts) return <MessageResponse {...markdown}>{children}</MessageResponse>

  const author = answerIdentity({ modelId, providerKind })
  return (
    <div data-assistant-response="">
      {parts.map((part, index) =>
        part.type === "markdown" ? (
          <MessageResponse key={index} {...markdown}>
            {part.text}
          </MessageResponse>
        ) : (
          <ol
            key={index}
            aria-label="Quoted dialogue"
            data-assistant-dialogue=""
          >
            {part.turns.map((turn, i) => (
              <li key={i}>
                <Speaker
                  turn={turn}
                  author={author}
                  claudeModel={part.claudeModel}
                />
                <MessageResponse {...markdown}>{turn.text}</MessageResponse>
              </li>
            ))}
          </ol>
        )
      )}
    </div>
  )
})
