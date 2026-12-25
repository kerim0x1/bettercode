import { create } from "zustand"
import { useChatStore, type ChatMessage } from "@/lib/chat-store"
import { HttpError } from "@/lib/errors/types"
import { createLogger } from "@/lib/logger"
import { describeRequestResponseFailure } from "@/lib/pending-provider-requests"
import type { PendingUserInputDraftAnswer } from "@/lib/pending-user-input"
import { saveThreadMessage } from "@/services/backend/coreApi"

const log = createLogger("question-answers")

interface AnswerSubmission {
  readonly sending: boolean
  readonly drafts: Record<string, PendingUserInputDraftAnswer>
  /** The message the last try went out as. */
  readonly message?: ChatMessage
  /** The backend may hold that message, so a new try must reuse its id. */
  readonly mayHaveArrived?: boolean
  /** Ids of all tries. */
  readonly tried?: readonly string[]
}

/**
 * Answers on their way to the agent, and those that came back refused, by
 * question batch. Kept outside the panel, which resets with every chat switch.
 */
export const useAnswerSubmissions = create<Record<string, AnswerSubmission>>(
  () => ({})
)

export function updateAnswerSubmission(
  batchId: string,
  patch: Partial<AnswerSubmission>
): void {
  useAnswerSubmissions.setState((state) => ({
    [batchId]: {
      ...(state[batchId] ?? { sending: false, drafts: {} }),
      ...patch,
    },
  }))
}

export function forgetAnswerSubmission(batchId: string): void {
  const { [batchId]: _forgotten, ...rest } = useAnswerSubmissions.getState()
  useAnswerSubmissions.setState(rest, true)
}

/** A try the backend stored, but did not send to the agent. */
export function isUnsentTry(
  submissions: Record<string, AnswerSubmission>,
  message: ChatMessage
): boolean {
  return (
    (message.dispatchStatus === "failed" ||
      message.dispatchStatus === "uncertain") &&
    Object.values(submissions).some((submission) =>
      submission.tried?.includes(message.id)
    )
  )
}

/** 409s that refuse a repeated id without saying that its message failed. */
const UNSETTLED_DISPATCH_CODES = new Set([
  "dispatch_id_conflict",
  "dispatch_in_progress",
  "dispatch_outcome_unknown",
])

/**
 * After a lost response the backend may still have taken the answers. It
 * accepts one message id only once, so the next try keeps the id until the
 * backend says that this message failed.
 */
async function mayHaveArrived(
  threadId: string,
  messageId: string,
  error: unknown
): Promise<boolean> {
  if (!(error instanceof HttpError)) return true
  if (error.status < 500 && !UNSETTLED_DISPATCH_CODES.has(error.code ?? ""))
    return false
  await useChatStore.getState().hydrateThreadMessages(threadId, true)
  const stored = useChatStore
    .getState()
    .threads.find((thread) => thread.id === threadId)
    ?.messages.find((message) => message.id === messageId)
  return stored?.dispatchStatus !== "failed"
}

/**
 * Sends the answers to a reply's questions as the user's next message. On a
 * refusal the chat is as it was before, and the error is thrown.
 */
export async function sendQuestionAnswers(input: {
  readonly threadId: string
  readonly batchId: string
  readonly answers: { question: string; answer: string }[]
  readonly send: (
    text: string,
    message: ChatMessage
  ) => Promise<{ status?: string } | void>
}): Promise<void> {
  const { threadId, batchId, answers } = input
  const last = useAnswerSubmissions.getState()[batchId]
  const repeated = last?.mayHaveArrived ? last.message : undefined
  const message: ChatMessage = {
    id: repeated?.id ?? crypto.randomUUID(),
    role: "user",
    content: `Answered ${answers.length} question${answers.length > 1 ? "s" : ""}`,
    answeredQuestions: answers,
    createdAt: repeated?.createdAt ?? new Date().toISOString(),
  }
  updateAnswerSubmission(batchId, {
    message,
    tried: [...(last?.tried ?? []), message.id],
  })

  const store = useChatStore.getState()
  const turnRunning = store.streamingByThread[threadId]?.isStreaming === true
  // The backend stores the message when it takes the turn.
  store.addMessage(threadId, message, { persist: false })
  if (!turnRunning) store.appendStreamDelta(threadId, "")
  const placeholder = useChatStore.getState().streamingByThread[threadId]
  const clearPlaceholder = () => {
    if (
      !turnRunning &&
      useChatStore.getState().streamingByThread[threadId] === placeholder
    )
      store.clearStreaming(threadId)
  }

  try {
    const result = await input.send(
      answers.map((pair) => `${pair.question} ${pair.answer}`).join("\n"),
      message
    )
    if (result?.status === "completed") {
      // A repeated id returns the finished turn; no stream follows.
      clearPlaceholder()
      void store.hydrateThreadMessages(threadId, true)
      void store.hydrateThreadActivities(threadId, true)
    }
  } catch (error) {
    clearPlaceholder()
    useChatStore.setState((state) => ({
      threads: state.threads.map((thread) =>
        thread.id === threadId
          ? {
              ...thread,
              messages: thread.messages.filter(({ id }) => id !== message.id),
            }
          : thread
      ),
    }))
    updateAnswerSubmission(batchId, {
      mayHaveArrived: await mayHaveArrived(threadId, message.id, error),
    })
    throw error
  }
  // The stored message has no question and answer pairs yet.
  void saveThreadMessage(threadId, message).catch((error) =>
    log.warn("Failed to save the answered questions", error)
  )
}

export function describeAnswerFailure(error: unknown): string {
  if (error instanceof HttpError && error.code === "turn_active")
    return "This chat is still busy. Try again when the current turn finishes."
  if (error instanceof HttpError && error.code === "dispatch_id_conflict")
    return "An earlier try has already reached the agent. Send changes as a new message."
  return describeRequestResponseFailure(error, "The answers were not sent.")
}
