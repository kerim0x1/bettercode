import {
  assistantMessageItemText,
  isAssistantMessageItem,
  isAssistantTextStream,
  permissionUpdateSchema,
  type PermissionUpdate,
} from "@betterc0de/schema"
import {
  threadActivityResponseSchema,
  threadMetadataUpdateSchema,
  type ThreadMetadataUpdate,
} from "@betterc0de/schema/http-contracts"
import { providerToolId } from "@betterc0de/schema/activity-tools"
import { asRecord, isRecord } from "@betterc0de/schema/json-read"
import { stripProposedPlanWrapper } from "@betterc0de/schema/pending-requests"
import type {
  PendingRequest,
  PendingRequestKind,
  ThreadActivity,
} from "@/types/remote"

export interface DecodedRuntimeEvent {
  threadId: string
  type: string
  payload: Record<string, unknown>
  /** `null` when the event does not say; never guessed, so Stop cannot reach the wrong agent. */
  providerKind: string | null
  providerInstanceId: string | null
  turnId: string | null
  requestId: string | null
}

/**
 * A `thread.activity` frame: an activity the desktop just recorded, such as
 * an approval answered on the desktop. Unlike runtime events, these are not
 * replayed after a reconnect.
 */
export function decodeActivityFrame(frame: unknown): ThreadActivity | null {
  if (!isRecord(frame) || frame.channel !== "thread.activity") return null
  const parsed = threadActivityResponseSchema.safeParse(frame.data)
  return parsed.success ? parsed.data : null
}

/** A chat renamed on the desktop or another client (`thread.metadata`). */
export function decodeThreadMetadataFrame(
  frame: unknown
): ThreadMetadataUpdate | null {
  if (!isRecord(frame) || frame.channel !== "thread.metadata") return null
  const parsed = threadMetadataUpdateSchema.safeParse(frame.data)
  return parsed.success ? parsed.data : null
}

export function isReplayGapFrame(frame: unknown): boolean {
  return isRecord(frame) && frame.type === "provider_replay_gap"
}

export function decodeRuntimeFrame(frame: unknown): DecodedRuntimeEvent | null {
  if (!isRecord(frame) || frame.channel !== "provider.runtimeEvent") return null
  const data = isRecord(frame.data) ? frame.data : null
  if (!data) return null
  const type = stringValue(data.event_type) ?? stringValue(data.type)
  const threadId = stringValue(data.thread_id) ?? stringValue(data.threadId)
  if (!type || !threadId) return null
  const payload = isRecord(data.payload) ? { ...data, ...data.payload } : data
  return {
    threadId,
    type,
    payload,
    providerKind:
      stringValue(payload.providerKind) ??
      stringValue(payload.provider_kind) ??
      stringValue(data.providerKind) ??
      stringValue(data.provider) ??
      null,
    providerInstanceId:
      stringValue(payload.providerInstanceId) ??
      stringValue(payload.provider_instance_id) ??
      stringValue(data.providerInstanceId) ??
      null,
    turnId: stringValue(payload.turn_id) ?? stringValue(payload.turnId),
    requestId:
      stringValue(payload.requestId) ??
      stringValue(payload.request_id) ??
      stringValue(data.requestId) ??
      null,
  }
}

function streamKind(event: DecodedRuntimeEvent): unknown {
  const { streamKind, stream_kind, kind } = event.payload
  return streamKind ?? stream_kind ?? kind
}

function textChannel(
  event: DecodedRuntimeEvent
): "content" | "reasoning" | null {
  const kind = streamKind(event)
  const role = stringValue(event.payload.role)
  if (role && role !== "assistant") return null
  if (
    kind === "reasoning_text" ||
    kind === "reasoning_summary_text" ||
    kind === "reasoning"
  ) {
    return "reasoning"
  }
  if (!isAssistantTextStream(kind)) return null
  return event.type.startsWith("reasoning") ? "reasoning" : "content"
}

const deltaTypes = new Set([
  "content_delta",
  "content.delta",
  "message.delta",
  "reasoning_delta",
  "reasoning.delta",
])

function readDelta(
  event: DecodedRuntimeEvent,
  channel: "content" | "reasoning"
): string | null {
  if (!deltaTypes.has(event.type) || textChannel(event) !== channel) return null
  return typeof event.payload.delta === "string" ? event.payload.delta : null
}

export function eventDelta(event: DecodedRuntimeEvent): string | null {
  return readDelta(event, "content")
}

export function reasoningDelta(event: DecodedRuntimeEvent): string | null {
  return readDelta(event, "reasoning")
}

export function runtimeItemId(event: DecodedRuntimeEvent): string | null {
  const payload = event.payload
  return (
    stringValue(payload.itemId) ??
    stringValue(payload.item_id) ??
    stringValue(asRecord(payload.providerRefs).providerItemId) ??
    stringValue(asRecord(payload.item).id)
  )
}

function isToolItem(event: DecodedRuntimeEvent): boolean {
  if (!/^item[._](?:started|updated|completed)$/.test(event.type)) return false
  const itemType =
    stringValue(event.payload.itemType) ??
    stringValue(event.payload.item_type) ??
    stringValue(event.payload.kind) ??
    ""
  return (
    !itemType.startsWith("raw:") &&
    /command|tool|file|search|read|write|patch/i.test(itemType)
  )
}

/** A completion can carry the only copy of an assistant item. */
export function completedAssistantItem(
  event: DecodedRuntimeEvent
): { itemId: string | null; text: string | undefined } | null {
  const { type, payload } = event
  if (type !== "item.completed" && type !== "item_completed") return null
  const role = stringValue(payload.role)
  if ((role && role !== "assistant") || !isAssistantMessageItem(payload))
    return null
  return {
    itemId: runtimeItemId(event),
    text: assistantMessageItemText(payload),
  }
}

/** Tools may first arrive as an ACP snapshot or an identified CLI output chunk. */
export function runtimeToolId(event: DecodedRuntimeEvent): string | null {
  const kind = streamKind(event)
  const output =
    (kind === "command_output" || kind === "file_change_output") &&
    (deltaTypes.has(event.type) ||
      event.type === "content.replace" ||
      event.type === "content_replace")
  const isTool =
    output ||
    isToolItem(event) ||
    /^(?:tool[._](?:started|delta|completed|failed|progress|denied)|tool_call(?:_delta)?|tool_result)$/.test(
      event.type
    )
  if (!isTool) return null
  return stringValue(providerToolId(event.payload)) ?? runtimeItemId(event)
}

export function replacementText(event: DecodedRuntimeEvent): {
  kind: "content" | "reasoning"
  text: string
} | null {
  if (
    ![
      "content.replace",
      "content_replace",
      "reasoning.replace",
      "reasoning_replace",
    ].includes(event.type)
  ) {
    return null
  }
  const text = event.payload.text
  const kind = textChannel(event)
  return kind && typeof text === "string" ? { kind, text } : null
}

export function isTurnStarted(type: string): boolean {
  return type === "turn_started" || type === "turn.started"
}

export function isTurnTerminal(type: string): boolean {
  return [
    "turn_completed",
    "turn.completed",
    "turn_interrupted",
    "turn.aborted",
    "turn_error",
    "runtime.error",
  ].includes(type)
}

export function terminalError(event: DecodedRuntimeEvent): string | null {
  const status = event.payload.status ?? event.payload.state
  const failed =
    (event.type === "turn.completed" || event.type === "turn_completed") &&
    status === "failed"
  if (!failed && !["turn_error", "runtime.error"].includes(event.type))
    return null
  return (
    stringValue(event.payload.error) ??
    stringValue(asRecord(event.payload.error).message) ??
    stringValue(event.payload.errorMessage) ??
    stringValue(event.payload.message) ??
    "Provider error"
  )
}

export function pendingRequestFromEvent(
  event: DecodedRuntimeEvent
): PendingRequest | null {
  const requestId = event.requestId
  if (!requestId) return null
  const requestType = stringValue(event.payload.requestType) ?? ""
  const requestKind =
    stringValue(event.payload.requestKind) ??
    stringValue(event.payload.kind) ??
    ""
  // The canonical lane opens every request as `request.opened` and tells
  // the kinds apart by `kind`, the same way the desktop routes them.
  const isUserInput =
    ["user_input_requested", "user-input.requested"].includes(event.type) ||
    (event.type === "request.opened" && requestKind === "user_input")
  const isPlan =
    event.type === "plan_approval_requested" ||
    requestType.includes("plan") ||
    requestKind.includes("plan")
  const isApproval =
    [
      "tool_approval_requested",
      "request.opened",
      "approval.requested",
    ].includes(event.type) && !isPlan
  if (!isUserInput && !isPlan && !isApproval) return null
  return requestCard(event, requestId, { isUserInput, isPlan, isApproval })
}

/**
 * The card for a request whose kind is already known. A thread's
 * activities name the kind of each request they leave open
 * (`derivePendingRequests`, shared with the desktop), so it is not guessed
 * from the payload again.
 */
export function pendingRequestOfKind(
  event: DecodedRuntimeEvent,
  requestId: string,
  kind: PendingRequestKind
): PendingRequest {
  return requestCard(event, requestId, {
    isUserInput: kind === "user-input",
    isPlan: kind === "plan",
    isApproval: kind === "approval",
  })
}

function requestCard(
  event: DecodedRuntimeEvent,
  requestId: string,
  {
    isUserInput,
    isPlan,
    isApproval,
  }: { isUserInput: boolean; isPlan: boolean; isApproval: boolean }
): PendingRequest {
  const detail =
    stringValue(event.payload.description) ??
    stringValue(event.payload.detail) ??
    stringValue(event.payload.decisionReason) ??
    stringValue(event.payload.blockedPath) ??
    undefined
  const planMarkdown =
    stringValue(event.payload.planMarkdown) ??
    stringValue(event.payload.plan_markdown) ??
    undefined
  // The plan body, as the desktop shows it: without the model's preamble
  // and the `<proposed_plan>` wrapper.
  const planText = planMarkdown ? stripProposedPlanWrapper(planMarkdown) : ""
  const normalizedQuestions = isUserInput
    ? normalizeQuestions(event.payload.questions)
    : undefined
  const questions =
    isUserInput && normalizedQuestions?.length === 0
      ? [
          {
            id: requestId,
            question: detail ?? "Enter answer",
            options: [],
          },
        ]
      : normalizedQuestions
  return {
    id: requestId,
    threadId: event.threadId,
    kind: isUserInput ? "user-input" : isPlan ? "plan" : "approval",
    // Answering needs the provider; an event without one gets an empty kind,
    // which the desktop refuses, instead of a guessed provider.
    providerKind: event.providerKind ?? "",
    providerInstanceId: event.providerInstanceId,
    title: isUserInput
      ? "Input required"
      : isPlan
        ? "Approve plan"
        : (stringValue(event.payload.title) ??
          stringValue(event.payload.tool) ??
          stringValue(event.payload.toolName) ??
          stringValue(event.payload.detail) ??
          "Approve action"),
    detail: isPlan ? planText || detail : detail,
    input: isPlan ? undefined : (event.payload.input ?? event.payload.args),
    ...(isApproval
      ? {
          toolName:
            stringValue(event.payload.toolName) ??
            stringValue(event.payload.tool_name) ??
            stringValue(event.payload.tool) ??
            undefined,
          suggestions: permissionSuggestions(event.payload.suggestions),
        }
      : {}),
    questions,
  }
}

/**
 * The provider's "Always allow" suggestions that are well-formed. They are
 * only ever offered after `alwaysAllowRules` checked that each is scoped.
 */
function permissionSuggestions(value: unknown): PermissionUpdate[] | undefined {
  if (!Array.isArray(value)) return undefined
  const valid = value.flatMap((item) => {
    const parsed = permissionUpdateSchema.safeParse(item)
    return parsed.success ? [parsed.data] : []
  })
  return valid.length > 0 ? valid : undefined
}

export function resolvedRequestId(event: DecodedRuntimeEvent): string | null {
  if (
    [
      "tool_approval_resolved",
      "approval.resolved",
      "request.resolved",
      "user_input_resolved",
      "user-input.resolved",
      "plan_approval_resolved",
    ].includes(event.type)
  ) {
    return event.requestId
  }
  return null
}

function normalizeQuestions(value: unknown): PendingRequest["questions"] {
  if (!Array.isArray(value)) return []
  return value.map((raw, index) => {
    const question = isRecord(raw) ? raw : {}
    const rawOptions = Array.isArray(question.options) ? question.options : []
    return {
      id: stringValue(question.id) ?? `question-${index + 1}`,
      header: stringValue(question.header) ?? undefined,
      question:
        stringValue(question.question) ??
        stringValue(question.text) ??
        `Question ${index + 1}`,
      options: rawOptions.map((option) =>
        typeof option === "string"
          ? { label: option }
          : {
              label:
                stringValue(isRecord(option) ? option.label : null) ?? "Option",
              description:
                stringValue(isRecord(option) ? option.description : null) ??
                undefined,
            }
      ),
      multiSelect: question.multiSelect === true || question.multiple === true,
    }
  })
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null
}
