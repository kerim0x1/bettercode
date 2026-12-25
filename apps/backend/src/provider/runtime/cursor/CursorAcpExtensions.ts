import { asRecord, readTrimmed } from "@betterc0de/schema"
import { randomUUID } from "node:crypto"
import {
  waitForUserInputAnswers,
  type AcpExtensionContext,
  type UserInputQuestion,
} from "../acp/AcpAdapterBase"
import type { AcpPlanUpdate, AcpRuntime } from "../acp/AcpRuntimeBase"

/**
 * Cursor's vendor extensions on top of plain ACP. Cursor asks the user
 * questions (`cursor/ask_question`), hands over a finished plan
 * (`cursor/create_plan`) and streams its todo list (`cursor/update_todos`)
 * through JSON-RPC methods no other ACP agent speaks. Everything here is
 * projected through the adapter's `raw.source: "acp.cursor.extension"` so
 * the journal can tell a vendor event from a protocol one.
 */

export type { UserInputQuestion }
export { waitForUserInputAnswers }

const CURSOR_EXTENSION_SOURCE = "acp.cursor.extension" as const
const CANCELLED = { outcome: { outcome: "cancelled" } } as const

export function registerCursorExtensions(
  runtime: AcpRuntime,
  ctx: AcpExtensionContext
): void {
  runtime.onExtRequest("cursor/ask_question", async (params) => {
    if (!ctx.isActive()) return CANCELLED
    ctx.logNative("cursor/ask_question", params, CURSOR_EXTENSION_SOURCE)
    const requestId = randomUUID()
    const questions = extractAskQuestions(params)
    const turnId = ctx.activeTurnId()
    const answersPromise = waitForUserInputAnswers(
      ctx.pendingUserInputs,
      requestId,
      questions
    )
    try {
      ctx.emitEvent({
        ...ctx.eventBase(),
        turnId,
        requestId,
        raw: {
          source: CURSOR_EXTENSION_SOURCE,
          method: "cursor/ask_question",
          payload: params,
        },
        type: "user-input.requested",
        payload: { questions: [...questions] },
      })
    } catch (error) {
      ctx.pendingUserInputs.get(requestId)?.resolve({})
      throw error
    }
    const answers = await answersPromise
    if (!ctx.isActive()) return CANCELLED
    ctx.emitEvent({
      ...ctx.eventBase(),
      turnId,
      requestId,
      type: "user-input.resolved",
      payload: { answers },
    })
    return askQuestionReply(params, questions, answers)
  })
  runtime.onExtRequest("cursor/create_plan", async (params) => {
    if (!ctx.isActive()) return CANCELLED
    ctx.logNative("cursor/create_plan", params, CURSOR_EXTENSION_SOURCE)
    ctx.emitEvent({
      ...ctx.eventBase(),
      turnId: ctx.activeTurnId(),
      raw: {
        source: CURSOR_EXTENSION_SOURCE,
        method: "cursor/create_plan",
        payload: params,
      },
      type: "turn.proposed.completed",
      payload: { planMarkdown: extractPlanMarkdown(params) },
    })
    return { outcome: { outcome: "accepted" } }
  })
  runtime.onExtNotification("cursor/update_todos", async (params) => {
    if (!ctx.isActive()) return
    ctx.logNative("cursor/update_todos", params, CURSOR_EXTENSION_SOURCE)
    ctx.emitPlanUpdate(
      extractTodosAsPlan(params),
      params,
      CURSOR_EXTENSION_SOURCE,
      "cursor/update_todos"
    )
  })
}

export function extractAskQuestions(params: unknown): UserInputQuestion[] {
  const rawQuestions = asRecord(params).questions
  const questions: unknown[] = Array.isArray(rawQuestions) ? rawQuestions : []
  return questions.map((entry, index) => {
    const question = asRecord(entry)
    const id = readTrimmed(question, "id") ?? `question-${index + 1}`
    const prompt = readTrimmed(question, "prompt") ?? "Continue?"
    const rawOptions = question.options
    const options = Array.isArray(rawOptions)
      ? rawOptions.map((rawOption) => {
          const option = asRecord(rawOption)
          const label = readTrimmed(option, "label") ?? "OK"
          return { label, description: label }
        })
      : [{ label: "OK", description: "Continue" }]
    return {
      id,
      header: "Question",
      question: prompt,
      options,
      ...(question.allowMultiple === true ? { multiSelect: true } : {}),
    }
  })
}

/**
 * Cursor wants the ids of the chosen options; the user picks labels. Its reply
 * has no field for a typed answer, so that reaches the model as the reason a
 * question was skipped. A reply in any other shape makes Cursor ask again
 * through a permission request that can only pick the first option.
 */
function askQuestionReply(
  params: unknown,
  questions: ReadonlyArray<UserInputQuestion>,
  answers: Record<string, unknown>
) {
  const rawQuestions = asRecord(params).questions
  const replies = questions.map((question, index) => {
    const given = answers[question.id]
    const values = (Array.isArray(given) ? given : [given]).filter(
      (value): value is string => typeof value === "string" && value !== ""
    )
    const rawOptions = asRecord(
      Array.isArray(rawQuestions) ? rawQuestions[index] : undefined
    ).options
    const options = (Array.isArray(rawOptions) ? rawOptions : []).map(asRecord)
    const selectedOptionIds = values.flatMap((value) => {
      const id = options.find(
        (option) => readTrimmed(option, "label") === value
      )?.id
      return typeof id === "string" ? [id] : []
    })
    return { question, values, selectedOptionIds }
  })
  if (replies.every((reply) => reply.values.length === 0)) return CANCELLED
  if (
    replies.some(
      (reply) => reply.selectedOptionIds.length !== reply.values.length
    )
  ) {
    const given = replies.map(
      ({ question, values }) => `${question.question} ${values.join(", ")}`
    )
    return {
      outcome: {
        outcome: "skipped",
        reason: `The user answered in their own words. ${given.join("; ")}`,
      },
    }
  }
  return {
    outcome: {
      outcome: "answered",
      answers: replies.map(({ question, selectedOptionIds }) => ({
        questionId: question.id,
        selectedOptionIds,
      })),
    },
  }
}

export function extractPlanMarkdown(params: unknown): string {
  return (
    readTrimmed(asRecord(params), "plan") ??
    "# Plan\n\n(Cursor did not supply plan text.)"
  )
}

export function extractTodosAsPlan(params: unknown): AcpPlanUpdate {
  const rawTodos = asRecord(params).todos
  const todos: unknown[] = Array.isArray(rawTodos) ? rawTodos : []
  const plan = todos.flatMap((todo) => {
    const record = asRecord(todo)
    const step = readTrimmed(record, "content") ?? readTrimmed(record, "title")
    if (!step) return []
    return [
      {
        step,
        status:
          record.status === "completed"
            ? "completed"
            : record.status === "in_progress" || record.status === "inProgress"
              ? "inProgress"
              : "pending",
      } as const,
    ]
  })
  return { plan }
}
