import { memo, useMemo } from "react"
import { ArrowUpRightIcon, UserRoundIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { openChatFromList } from "@/lib/chat-list-nav"
import { useChatStore } from "@/lib/chat-store"
import { getModelInfo } from "@/lib/get-model-info"
import type { TurnTeam, WorkerSpeaker } from "@/lib/team-activity"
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
  > & { children: string; team?: TurnTeam; leadId?: string | null }

function WorkerHeading({
  name,
  worker,
  leadId,
}: {
  name: string
  worker: WorkerSpeaker
  leadId?: string | null
}) {
  const { threadId, modelId, providerKind, modelName } = worker
  const chatTitle = useChatStore((state) =>
    leadId
      ? state.threads.find(
          (thread) => thread.id === threadId && thread.parentThreadId === leadId
        )?.title
      : undefined
  )
  const label =
    modelName && modelName !== name ? modelName : getModelInfo(modelId)?.name
  const identity = answerIdentity({ modelId: modelId ?? label, providerKind })
  const content = (
    <>
      <AnswerMark logo={identity.logo} />
      <span className="truncate">{name}</span>
      {label && label !== name && <small className="truncate">{label}</small>}
    </>
  )
  if (chatTitle === undefined)
    return (
      <div className="not-prose" data-dialogue-speaker="worker">
        {content}
      </div>
    )
  return (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      className="not-prose"
      data-dialogue-speaker="worker"
      aria-label={`Open chat with ${name}`}
      title={`Open chat with ${name}`}
      onClick={() => openChatFromList(threadId, chatTitle)}
    >
      {content}
      <ArrowUpRightIcon aria-hidden="true" className="size-3" />
    </Button>
  )
}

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
  team,
  leadId,
  ...markdown
}: ResponseProps) {
  const parts = useMemo(
    () => (affectUI ? splitAssistantDialogue(children, team?.speakers) : null),
    [children, team?.speakers]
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
                {turn.worker ? (
                  <WorkerHeading
                    name={turn.name}
                    worker={turn.worker}
                    leadId={leadId}
                  />
                ) : (
                  <Speaker
                    turn={turn}
                    author={author}
                    claudeModel={part.claudeModel}
                  />
                )}
                <MessageResponse {...markdown}>{turn.text}</MessageResponse>
              </li>
            ))}
          </ol>
        )
      )}
    </div>
  )
})
