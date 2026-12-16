import { z } from "zod"
import * as field from "./schema-fields"
import {
  modelSelectionSchema,
  type ModelCapabilities,
  type ModelSelection,
} from "./model-selection"
import { sourceProposedPlanReferenceSchema } from "./proposed-plan"
import { chatAttachmentSchema, type ChatAttachment } from "./chat-attachment"
import { designBriefSchema } from "./design"
import { turnDiffFileSummarySchema } from "./checkpointing"
import type {
  ProviderAgent,
  ProviderCatalogEntry,
  ProviderModelCatalog,
  ProviderSkill,
  ProviderSlashCommand,
  ProviderTool,
} from "./provider-instance"

export type ThreadId = string & { readonly __brand: "ThreadId" }
export type TurnId = string & { readonly __brand: "TurnId" }
export type EventId = string & { readonly __brand: "EventId" }
export type ApprovalRequestId = string & {
  readonly __brand: "ApprovalRequestId"
}
export type RuntimeItemId = string & { readonly __brand: "RuntimeItemId" }

export const threadId = (s: string): ThreadId => s as ThreadId
export const turnId = (s: string): TurnId => s as TurnId
export const eventId = (s: string): EventId => s as EventId
export const approvalRequestId = (s: string): ApprovalRequestId =>
  s as ApprovalRequestId
export const runtimeItemId = (s: string): RuntimeItemId => s as RuntimeItemId

export const providerKindSchema = z.enum([
  "codex",
  "codex_cli",
  "claude",
  "claudeAgent",
  "anthropic_cli",
  "cursor",
  "betterc0de",
  "BetterC0de",
  "openai",
  "anthropic",
  "openrouter",
  "grok",
  // xAI's Grok Build CLI (`grok agent stdio`, ACP). Distinct from "grok",
  // which is the legacy xAI API-key adapter.
  "grok_cli",
  // Google Antigravity CLI (`agy acp`, ACP).
  "antigravity",
  "google",
  "lmstudio",
])
export type ProviderKind = z.infer<typeof providerKindSchema>

export const streamKindSchema = z.enum([
  "assistant_text",
  "reasoning_text",
  "reasoning_summary_text",
  "command_output",
  "file_change_output",
  "plan_text",
  "plan_delta",
  "unknown",
])
export type StreamKind = z.infer<typeof streamKindSchema>

export const requestKindSchema = z.enum([
  "tool_approval",
  "user_input",
  "plan_approval",
])
export type RequestKind = z.infer<typeof requestKindSchema>

export const runtimeEventRawSourceSchema = z.union([
  z.enum([
    "codex.app-server.notification",
    "codex.app-server.request",
    "codex.eventmsg",
    "claude.sdk.message",
    "claude.sdk.permission",
    "codex.sdk.thread-event",
    "betterc0de.sdk.event",
    "BetterC0de.sdk.event",
    "acp.jsonrpc",
  ]),
  z.string().regex(/^acp\..*\.extension$/),
])
export type RuntimeEventRawSource = z.infer<typeof runtimeEventRawSourceSchema>

export const runtimeEventRawSchema = z
  .object({
    source: runtimeEventRawSourceSchema,
    method: field.optionalTrimmedText,
    messageType: field.optionalTrimmedText,
    payload: field.unknownValue,
  })
  .superRefine((value, ctx) => {
    // Zod 4 treats a missing `z.unknown()` object key like `undefined`.
    // Raw provider envelopes must still carry the payload field.
    if (!Object.prototype.hasOwnProperty.call(value, "payload")) {
      ctx.addIssue({
        code: "custom",
        path: ["payload"],
        message: "payload is required",
      })
    }
  })
export type RuntimeEventRaw = z.infer<typeof runtimeEventRawSchema>

export const providerRefsSchema = z.object({
  providerTurnId: field.optionalTrimmedText,
  providerItemId: field.optionalTrimmedText,
  providerRequestId: field.optionalTrimmedText,
})
export type ProviderRefs = z.infer<typeof providerRefsSchema>

const canonicalRequestTypeSchema = z
  .enum([
    "command_execution_approval",
    "file_read_approval",
    "file_change_approval",
    "apply_patch_approval",
    "exec_command_approval",
    "tool_user_input",
    "dynamic_tool_call",
    "auth_tokens_refresh",
    "unknown",
  ])
  .or(field.text)

const canonicalItemTypeSchema = z
  .enum([
    "user_message",
    "assistant_message",
    "reasoning",
    "plan",
    "command_execution",
    "file_change",
    "mcp_tool_call",
    "dynamic_tool_call",
    "collab_agent_tool_call",
    "web_search",
    "image_view",
    "review_entered",
    "review_exited",
    "context_compaction",
    "error",
    "unknown",
  ])
  .or(field.text)

const runtimeItemStatusSchema = z
  .enum(["pending", "running", "completed", "failed", "cancelled"])
  .or(field.text)

const itemLifecyclePayloadSchema = z.object({
  itemType: canonicalItemTypeSchema,
  text: field.optionalText,
  role: field.optionalText,
  content: field.optionalUnknown,
  message: field.optionalText,
  status: runtimeItemStatusSchema.optional(),
  title: field.optionalText,
  detail: field.optionalText,
  toolName: field.optionalText,
  input: field.optionalUnknown,
  output: field.optionalUnknown,
  result: field.optionalUnknown,
  error: field.optionalUnknown,
  data: field.optionalUnknown,
})

const contentDeltaPayloadSchema = z.object({
  streamKind: streamKindSchema,
  delta: field.text,
  contentIndex: field.optionalInteger,
  summaryIndex: field.optionalInteger,
})

const messageDeltaPayloadSchema = z.object({
  streamKind: streamKindSchema.optional(),
  delta: field.text,
  contentIndex: field.optionalInteger,
  summaryIndex: field.optionalInteger,
})

const contentReplacePayloadSchema = z.object({
  streamKind: streamKindSchema.optional(),
  text: field.text,
  contentIndex: field.optionalInteger,
  summaryIndex: field.optionalInteger,
})

const reasoningDeltaPayloadSchema = z.object({
  streamKind: z.enum(["reasoning_text", "reasoning_summary_text"]).optional(),
  delta: field.text,
  contentIndex: field.optionalInteger,
  summaryIndex: field.optionalInteger,
})

const reasoningReplacePayloadSchema = z.object({
  streamKind: z.enum(["reasoning_text", "reasoning_summary_text"]).optional(),
  text: field.text,
  contentIndex: field.optionalInteger,
  summaryIndex: field.optionalInteger,
})

export const userInputQuestionOptionSchema = z.object({
  label: field.text,
  description: field.optionalText,
})
export const userInputQuestionSchema = z.object({
  id: field.optionalText,
  header: field.optionalText,
  question: field.optionalText,
  text: field.optionalText,
  options: z
    .array(z.union([field.text, userInputQuestionOptionSchema]))
    .optional(),
  multiSelect: field.optionalFlag,
})
export type UserInputQuestion = z.infer<typeof userInputQuestionSchema>

// ── Permission updates (mirror of the Claude Agent SDK `PermissionUpdate`) ──
// Carried on tool-approval requests as `suggestions` and echoed back on
// approval decisions as `updatedPermissions` ("always allow" persistence).
export const permissionRuleValueSchema = z.object({
  toolName: field.text,
  ruleContent: field.optionalText,
})
export type PermissionRuleValue = z.infer<typeof permissionRuleValueSchema>

export const permissionBehaviorSchema = z.enum(["allow", "deny", "ask"])
export type PermissionBehavior = z.infer<typeof permissionBehaviorSchema>

export const permissionUpdateDestinationSchema = z.enum([
  "userSettings",
  "projectSettings",
  "localSettings",
  "session",
  "cliArg",
])
export type PermissionUpdateDestination = z.infer<
  typeof permissionUpdateDestinationSchema
>

export const sdkPermissionModeSchema = z.enum([
  "default",
  "plan",
  "acceptEdits",
  "bypassPermissions",
])
export type SdkPermissionModeValue = z.infer<typeof sdkPermissionModeSchema>

export const permissionUpdateSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("addRules"),
    rules: z.array(permissionRuleValueSchema),
    behavior: permissionBehaviorSchema,
    destination: permissionUpdateDestinationSchema,
  }),
  z.object({
    type: z.literal("replaceRules"),
    rules: z.array(permissionRuleValueSchema),
    behavior: permissionBehaviorSchema,
    destination: permissionUpdateDestinationSchema,
  }),
  z.object({
    type: z.literal("removeRules"),
    rules: z.array(permissionRuleValueSchema),
    behavior: permissionBehaviorSchema,
    destination: permissionUpdateDestinationSchema,
  }),
  z.object({
    type: z.literal("setMode"),
    mode: sdkPermissionModeSchema,
    destination: permissionUpdateDestinationSchema,
  }),
  z.object({
    type: z.literal("addDirectories"),
    directories: z.array(field.text),
    destination: permissionUpdateDestinationSchema,
  }),
  z.object({
    type: z.literal("removeDirectories"),
    directories: z.array(field.text),
    destination: permissionUpdateDestinationSchema,
  }),
])
export type PermissionUpdate = z.infer<typeof permissionUpdateSchema>

const userInputRequestedPayloadSchema = z.object({
  questions: z.array(userInputQuestionSchema),
})

const userInputResolvedPayloadSchema = z.object({
  answers: z.record(field.text, field.unknownValue).default({}),
})

const requestOpenedPayloadSchema = z.object({
  requestType: canonicalRequestTypeSchema,
  detail: field.optionalText,
  args: field.optionalUnknown,
})

const requestResolvedPayloadSchema = z.object({
  requestType: canonicalRequestTypeSchema,
  decision: field.optionalText,
  resolution: field.optionalUnknown,
})

const taskStartedPayloadSchema = z.object({
  taskId: field.text,
  description: field.optionalText,
  taskType: field.optionalText,
})

const taskProgressPayloadSchema = z.object({
  taskId: field.text,
  description: field.text,
  summary: field.optionalText,
  usage: field.optionalUnknown,
  lastToolName: field.optionalText,
})

const taskCompletedPayloadSchema = z.object({
  taskId: field.text,
  status: z.enum(["completed", "failed", "stopped"]),
  summary: field.optionalText,
  usage: field.optionalUnknown,
})

const hookStartedPayloadSchema = z.object({
  hookId: field.text,
  hookName: field.text,
  hookEvent: field.text,
  // Guardrail extensions (in-process agent guard rules; all optional so
  // provider-native hook events keep validating unchanged):
  ruleId: field.optionalText,
  ruleName: field.optionalText,
  ruleAction: field.optionalText,
  tool: field.optionalText,
  matchedPattern: field.optionalText,
  source: z.enum(["guardrail", "provider"]).optional(),
})

const hookProgressPayloadSchema = z.object({
  hookId: field.text,
  output: field.optionalText,
  stdout: field.optionalText,
  stderr: field.optionalText,
  ruleId: field.optionalText,
  ruleName: field.optionalText,
  source: z.enum(["guardrail", "provider"]).optional(),
})

const hookCompletedPayloadSchema = z.object({
  hookId: field.text,
  outcome: z.enum(["success", "error", "cancelled"]),
  output: field.optionalText,
  stdout: field.optionalText,
  stderr: field.optionalText,
  exitCode: field.optionalInteger,
  ruleId: field.optionalText,
  ruleName: field.optionalText,
  ruleAction: field.optionalText,
  tool: field.optionalText,
  decision: z.enum(["deny", "allow", "ask", "none"]).optional(),
  source: z.enum(["guardrail", "provider"]).optional(),
})

// ── Pipeline events (BetterC0de PipelineRunner; providerKind "betterc0de") ──
const pipelineRunStartedPayloadSchema = z.object({
  runId: field.text,
  pipelineId: field.text,
  pipelineName: field.text,
  totalSteps: z.number().int().positive(),
  userGoal: field.optionalText,
})

const pipelineStepStartedPayloadSchema = z.object({
  runId: field.text,
  stepIndex: field.count,
  stepId: field.text,
  stepName: field.text,
  totalSteps: z.number().int().positive(),
  chatMode: field.optionalText,
  model: field.optionalText,
  permissionLevel: field.optionalText,
  promptPreview: field.optionalText,
})

const pipelineStepCompletedPayloadSchema = z.object({
  runId: field.text,
  stepIndex: field.count,
  stepId: field.text,
  stepName: field.text,
  status: z.enum(["completed", "failed", "skipped", "cancelled"]),
  turnId: field.optionalText,
  outputPreview: field.optionalText,
  error: field.optionalText,
})

const pipelineRunPausedPayloadSchema = z.object({
  runId: field.text,
  stepIndex: field.count,
  reason: z.enum(["stop_point", "user", "restart", "step_failed"]),
})

const pipelineRunResumedPayloadSchema = z.object({
  runId: field.text,
  stepIndex: field.count,
})

const pipelineRunCompletedPayloadSchema = z.object({
  runId: field.text,
  status: z.enum(["completed", "failed", "cancelled"]),
  error: field.optionalText,
})

const toolProgressPayloadSchema = z.object({
  toolUseId: field.optionalText,
  toolName: field.optionalText,
  summary: field.optionalText,
  elapsedSeconds: z.number().optional(),
})

const toolSummaryPayloadSchema = z.object({
  summary: field.text,
  precedingToolUseIds: z.array(field.text).optional(),
})

const authStatusPayloadSchema = z.object({
  isAuthenticating: field.optionalFlag,
  output: z.array(field.text).optional(),
  error: field.optionalText,
})

const accountUpdatedPayloadSchema = z.object({
  account: field.unknownValue,
})

const accountRateLimitsUpdatedPayloadSchema = z.object({
  rateLimits: field.unknownValue,
})

const mcpStatusUpdatedPayloadSchema = z.object({
  status: field.unknownValue,
})

const mcpOauthCompletedPayloadSchema = z.object({
  success: field.flag,
  name: field.optionalText,
  error: field.optionalText,
})

const modelReroutedPayloadSchema = z.object({
  fromModel: field.text,
  toModel: field.text,
  reason: field.text,
})

const configWarningPayloadSchema = z.object({
  summary: field.text,
  details: field.optionalText,
  path: field.optionalText,
  range: field.optionalUnknown,
})

const providerMetadataChangedPayloadSchema = z.object({
  metadataKind: z
    .enum(["skills", "slashCommands", "agents", "tools", "models", "all"])
    .or(field.text)
    .default("all"),
  providerKind: providerKindSchema.optional(),
  providerInstanceId: field.optionalTrimmedText,
  summary: field.optionalText,
  details: field.optionalText,
  cwd: field.nullishText,
  range: field.optionalUnknown,
})

const deprecationNoticePayloadSchema = z.object({
  summary: field.text,
  details: field.optionalText,
})

const filesPersistedPayloadSchema = z.object({
  files: z.array(
    z.object({
      filename: field.text,
      fileId: field.text,
    })
  ),
  failed: z
    .array(
      z.object({
        filename: field.text,
        error: field.text,
      })
    )
    .optional(),
})

export const toolDeniedPayloadSchema = z.object({
  toolName: field.trimmedText,
  toolUseId: field.optionalTrimmedText,
  reason: field.optionalTrimmedText,
  agentId: field.optionalTrimmedText,
})
export type ToolDeniedPayload = z.infer<typeof toolDeniedPayloadSchema>

const sessionStartedPayloadSchema = z.object({
  message: field.optionalText,
  resume: field.optionalUnknown,
})

const sessionConfiguredPayloadSchema = z.object({
  config: z.record(field.text, field.unknownValue),
})

const sessionStateSchema = z
  .enum([
    "starting",
    "ready",
    "running",
    "waiting",
    "closing",
    "closed",
    "stopped",
    "error",
  ])
  .or(field.text)

const sessionStateChangedPayloadSchema = z.object({
  state: sessionStateSchema,
  reason: field.optionalText,
  detail: field.optionalUnknown,
})

const sessionExitedPayloadSchema = z.object({
  reason: field.optionalText,
  recoverable: field.optionalFlag,
  exitKind: z.enum(["graceful", "error"]).or(field.text).optional(),
})

const threadStartedPayloadSchema = z.object({
  providerThreadId: field.optionalText,
})

const threadStateChangedPayloadSchema = z.object({
  state: z
    .enum(["active", "archived", "closed", "compacted", "error"])
    .or(field.text),
  detail: field.optionalUnknown,
})

const threadMetadataUpdatedPayloadSchema = z.object({
  name: field.optionalText,
  metadata: z.record(field.text, field.unknownValue).optional(),
})

const threadTokenUsageSnapshotSchema = z.object({
  usedTokens: field.count,
  totalProcessedTokens: field.optionalCount,
  maxTokens: z.number().int().positive().optional(),
  inputTokens: field.optionalCount,
  cachedInputTokens: field.optionalCount,
  cacheReadTokens: field.optionalCount,
  cacheCreationTokens: field.optionalCount,
  outputTokens: field.optionalCount,
  reasoningOutputTokens: field.optionalCount,
  lastUsedTokens: field.optionalCount,
  lastInputTokens: field.optionalCount,
  lastCachedInputTokens: field.optionalCount,
  lastOutputTokens: field.optionalCount,
  lastReasoningOutputTokens: field.optionalCount,
  toolUses: field.optionalCount,
  durationMs: field.optionalCount,
  totalCostUsd: field.optionalNonnegativeNumber,
  compactsAutomatically: field.optionalFlag,
})

const threadTokenUsageUpdatedPayloadSchema = z.object({
  usage: threadTokenUsageSnapshotSchema,
})

const threadRealtimeStartedPayloadSchema = z.object({
  realtimeSessionId: field.optionalText,
})

const threadRealtimeItemAddedPayloadSchema = z.object({
  item: field.unknownValue,
})

const threadRealtimeAudioDeltaPayloadSchema = z.object({
  audio: field.unknownValue,
})

const threadRealtimeErrorPayloadSchema = z.object({
  message: field.text,
})

const threadRealtimeClosedPayloadSchema = z.object({
  reason: field.optionalText,
})

const turnStartedPayloadSchema = z.object({
  model: field.optionalText,
  effort: field.optionalText,
  dispatchTurnId: field.optionalText,
})

const runtimeTurnStateSchema = z
  .enum(["completed", "failed", "interrupted", "cancelled"])
  .or(field.text)

const turnCompletedPayloadSchema = z.object({
  state: runtimeTurnStateSchema,
  stopReason: field.nullishText,
  usage: field.optionalUnknown,
  modelUsage: z.record(field.text, field.unknownValue).optional(),
  totalCostUsd: z.number().optional(),
  errorMessage: field.optionalText,
  dispatchTurnId: field.optionalText,
})

const turnAbortedPayloadSchema = z.object({
  reason: field.text,
  status: z.enum(["interrupted", "cancelled", "timed_out"]).optional(),
  dispatchTurnId: field.optionalText,
})

const planStepStatusSchema = z.enum([
  "pending",
  "in_progress",
  "inProgress",
  "completed",
])
const turnPlanStepSchema = z.object({
  step: field.text,
  status: planStepStatusSchema.or(field.text),
})

const turnPlanUpdatedPayloadSchema = z.object({
  explanation: field.nullishText,
  plan: z.array(turnPlanStepSchema),
})

const turnProposedDeltaPayloadSchema = z.object({
  delta: field.text,
})

const turnProposedCompletedPayloadSchema = z.object({
  planMarkdown: field.text,
})

const turnDiffEditSchema = z.object({
  path: z.string().min(1),
  operation: z.enum(["write", "edit"]),
  preimageHash: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .nullable(),
  resultHash: z.string().regex(/^[a-f0-9]{64}$/),
  patchComplete: field.flag,
})

const turnDiffUpdatedPayloadSchema = z.object({
  unifiedDiff: field.text,
  files: z.array(turnDiffFileSummarySchema).optional(),
  edits: z.array(turnDiffEditSchema).optional(),
  diffTruncated: field.optionalFlag,
  diffTruncationReason: z.literal("output_limit").optional(),
  diffFileCount: field.optionalCount,
  diffFilesTruncated: field.optionalFlag,
  checkpointRef: field.optionalText,
  checkpoint_ref: field.optionalText,
  turnIndex: field.optionalCount,
  turn_index: field.optionalCount,
  checkpointTurnCount: field.optionalCount,
  checkpoint_turn_count: field.optionalCount,
})

export const runtimeErrorClassSchema = z.enum([
  "provider_error",
  "transport_error",
  "permission_error",
  "validation_error",
  "unknown",
  "auth_error",
  "rate_limit",
  "internal",
])
export type RuntimeErrorClass = z.infer<typeof runtimeErrorClassSchema>

const runtimeWarningPayloadSchema = z.object({
  message: field.text,
  detail: field.optionalUnknown,
})

const runtimeErrorPayloadSchema = z.object({
  message: field.text,
  class: runtimeErrorClassSchema.optional(),
  detail: field.optionalUnknown,
})

const baseEvent = z.object({
  threadId: field.text,
  provider: field.optionalText,
  providerKind: providerKindSchema.optional(),
  providerInstanceId: field.optionalText,
  eventId: field.text,
  createdAt: field.optionalText,
  at: z.number().int().nonnegative().optional().default(0),
  turnId: field.optionalText,
  itemId: field.optionalText,
  requestId: field.optionalText,
  sessionId: field.optionalText,
  taskId: field.optionalText,
  parentTaskId: field.optionalText,
  agentId: field.optionalText,
  parentAgentId: field.optionalText,
  parentEventId: field.optionalText,
  parentToolId: field.optionalText,
  providerRefs: providerRefsSchema.optional(),
  raw: runtimeEventRawSchema.optional(),
})

export const providerRuntimeEventSchema = z.discriminatedUnion("type", [
  baseEvent.extend({
    type: z.literal("message.delta"),
    delta: field.optionalText,
    streamKind: streamKindSchema.optional(),
    payload: messageDeltaPayloadSchema.optional(),
  }),
  baseEvent.extend({
    type: z.literal("content.delta"),
    streamKind: streamKindSchema.optional(),
    delta: field.optionalText,
    payload: contentDeltaPayloadSchema.optional(),
  }),
  baseEvent.extend({
    type: z.literal("content.replace"),
    streamKind: streamKindSchema.optional(),
    text: field.optionalText,
    payload: contentReplacePayloadSchema.optional(),
  }),
  baseEvent.extend({
    type: z.literal("reasoning.delta"),
    streamKind: z.enum(["reasoning_text", "reasoning_summary_text"]).optional(),
    delta: field.optionalText,
    payload: reasoningDeltaPayloadSchema.optional(),
  }),
  baseEvent.extend({
    type: z.literal("reasoning.replace"),
    streamKind: z.enum(["reasoning_text", "reasoning_summary_text"]).optional(),
    text: field.optionalText,
    payload: reasoningReplacePayloadSchema.optional(),
  }),
  baseEvent.extend({
    type: z.literal("item.started"),
    kind: field.optionalText,
    payload: itemLifecyclePayloadSchema.or(field.unknownValue).optional(),
  }),
  baseEvent.extend({
    type: z.literal("item.completed"),
    kind: field.optionalText,
    payload: itemLifecyclePayloadSchema.or(field.unknownValue).optional(),
  }),
  baseEvent.extend({
    type: z.literal("item.updated"),
    kind: field.optionalText,
    payload: itemLifecyclePayloadSchema.or(field.unknownValue).optional(),
  }),
  baseEvent.extend({
    type: z.literal("tool.started"),
    toolId: field.optionalText,
    toolName: field.optionalText,
    toolKind: field.optionalText,
    input: field.optionalUnknown,
    title: field.optionalText,
    detail: field.optionalText,
    payload: z.record(field.text, field.unknownValue).optional(),
  }),
  baseEvent.extend({
    type: z.literal("tool.delta"),
    toolId: field.text,
    toolName: field.optionalText,
    delta: field.text,
    streamKind: streamKindSchema.optional(),
  }),
  baseEvent.extend({
    type: z.literal("tool.completed"),
    toolId: field.optionalText,
    toolName: field.optionalText,
    toolKind: field.optionalText,
    input: field.optionalUnknown,
    title: field.optionalText,
    detail: field.optionalText,
    output: field.optionalUnknown,
    payload: z.record(field.text, field.unknownValue).optional(),
  }),
  baseEvent.extend({
    type: z.literal("tool.failed"),
    toolId: field.text,
    toolName: field.text,
    input: field.optionalUnknown,
    error: field.text,
    output: field.optionalUnknown,
  }),
  baseEvent.extend({
    type: z.literal("tool.denied"),
    payload: toolDeniedPayloadSchema,
  }),
  baseEvent.extend({
    type: z.literal("request.opened"),
    kind: requestKindSchema.optional(),
    // Applied by the host after evaluating a tool request. The journal keeps
    // the request, but the client must not offer to answer it a second time.
    autoDecision: z.enum(["approve", "deny"]).optional(),
    // An adapter with an explicit project/session ask must keep the prompt.
    requiresUserApproval: field.optionalFlag,
    tool: field.optionalText,
    input: field.optionalUnknown,
    questions: z.array(userInputQuestionSchema).optional(),
    // Rich tool-approval context (Claude Agent SDK canUseTool options):
    title: field.optionalText,
    description: field.optionalText,
    decisionReason: field.optionalText,
    blockedPath: field.optionalText,
    suggestions: z.array(permissionUpdateSchema).optional(),
    // Plan-approval context (kind === "plan_approval"):
    planMarkdown: field.optionalText,
    payload: requestOpenedPayloadSchema.optional(),
  }),
  baseEvent.extend({
    type: z.literal("request.resolved"),
    // Enum stays approve|deny|answer for backward compat; plan approvals
    // carry their extra context in the optional fields below.
    decision: z.enum(["approve", "deny", "answer"]).optional(),
    requestKind: requestKindSchema.optional(),
    permissionMode: field.optionalText,
    message: field.optionalText,
    payload: requestResolvedPayloadSchema.optional(),
  }),
  baseEvent.extend({
    type: z.literal("approval.requested"),
    requestKind: field.optionalText,
    detail: field.optionalText,
    tool: field.optionalText,
    input: field.optionalUnknown,
    payload: z.record(field.text, field.unknownValue).optional(),
  }),
  baseEvent.extend({
    type: z.literal("approval.resolved"),
    decision: z.enum(["approve", "deny", "accept", "reject"]).optional(),
    payload: z.record(field.text, field.unknownValue).optional(),
  }),
  baseEvent.extend({
    type: z.literal("user-input.requested"),
    requestId: field.text,
    payload: userInputRequestedPayloadSchema,
  }),
  baseEvent.extend({
    type: z.literal("user-input.resolved"),
    requestId: field.text,
    payload: userInputResolvedPayloadSchema,
  }),
  baseEvent.extend({
    type: z.literal("task.started"),
    payload: taskStartedPayloadSchema,
  }),
  baseEvent.extend({
    type: z.literal("task.progress"),
    payload: taskProgressPayloadSchema,
  }),
  baseEvent.extend({
    type: z.literal("task.completed"),
    payload: taskCompletedPayloadSchema,
  }),
  baseEvent.extend({
    type: z.literal("hook.started"),
    payload: hookStartedPayloadSchema,
  }),
  baseEvent.extend({
    type: z.literal("hook.progress"),
    payload: hookProgressPayloadSchema,
  }),
  baseEvent.extend({
    type: z.literal("hook.completed"),
    payload: hookCompletedPayloadSchema,
  }),
  baseEvent.extend({
    type: z.literal("pipeline.run.started"),
    payload: pipelineRunStartedPayloadSchema,
  }),
  baseEvent.extend({
    type: z.literal("pipeline.step.started"),
    payload: pipelineStepStartedPayloadSchema,
  }),
  baseEvent.extend({
    type: z.literal("pipeline.step.completed"),
    payload: pipelineStepCompletedPayloadSchema,
  }),
  baseEvent.extend({
    type: z.literal("pipeline.run.paused"),
    payload: pipelineRunPausedPayloadSchema,
  }),
  baseEvent.extend({
    type: z.literal("pipeline.run.resumed"),
    payload: pipelineRunResumedPayloadSchema,
  }),
  baseEvent.extend({
    type: z.literal("pipeline.run.completed"),
    payload: pipelineRunCompletedPayloadSchema,
  }),
  baseEvent.extend({
    type: z.literal("tool.progress"),
    payload: toolProgressPayloadSchema,
  }),
  baseEvent.extend({
    type: z.literal("tool.summary"),
    payload: toolSummaryPayloadSchema,
  }),
  baseEvent.extend({
    type: z.literal("auth.status"),
    payload: authStatusPayloadSchema,
  }),
  baseEvent.extend({
    type: z.literal("account.updated"),
    payload: accountUpdatedPayloadSchema,
  }),
  baseEvent.extend({
    type: z.literal("account.rate-limits.updated"),
    payload: accountRateLimitsUpdatedPayloadSchema,
  }),
  baseEvent.extend({
    type: z.literal("mcp.status.updated"),
    payload: mcpStatusUpdatedPayloadSchema,
  }),
  baseEvent.extend({
    type: z.literal("mcp.oauth.completed"),
    payload: mcpOauthCompletedPayloadSchema,
  }),
  baseEvent.extend({
    type: z.literal("model.rerouted"),
    payload: modelReroutedPayloadSchema,
  }),
  baseEvent.extend({
    type: z.literal("config.warning"),
    payload: configWarningPayloadSchema,
  }),
  baseEvent.extend({
    type: z.literal("provider.metadata.changed"),
    payload: providerMetadataChangedPayloadSchema,
  }),
  baseEvent.extend({
    type: z.literal("deprecation.notice"),
    payload: deprecationNoticePayloadSchema,
  }),
  baseEvent.extend({
    type: z.literal("files.persisted"),
    payload: filesPersistedPayloadSchema,
  }),
  baseEvent.extend({
    type: z.literal("thread.started"),
    payload: threadStartedPayloadSchema,
  }),
  baseEvent.extend({
    type: z.literal("thread.state.changed"),
    payload: threadStateChangedPayloadSchema,
  }),
  baseEvent.extend({
    type: z.literal("thread.metadata.updated"),
    payload: threadMetadataUpdatedPayloadSchema,
  }),
  baseEvent.extend({
    type: z.literal("thread.token-usage.updated"),
    payload: threadTokenUsageUpdatedPayloadSchema,
  }),
  baseEvent.extend({
    type: z.literal("thread.realtime.started"),
    payload: threadRealtimeStartedPayloadSchema,
  }),
  baseEvent.extend({
    type: z.literal("thread.realtime.item-added"),
    payload: threadRealtimeItemAddedPayloadSchema,
  }),
  baseEvent.extend({
    type: z.literal("thread.realtime.audio.delta"),
    payload: threadRealtimeAudioDeltaPayloadSchema,
  }),
  baseEvent.extend({
    type: z.literal("thread.realtime.error"),
    payload: threadRealtimeErrorPayloadSchema,
  }),
  baseEvent.extend({
    type: z.literal("thread.realtime.closed"),
    payload: threadRealtimeClosedPayloadSchema,
  }),
  baseEvent.extend({
    type: z.literal("turn.started"),
    payload: turnStartedPayloadSchema.optional(),
  }),
  baseEvent.extend({
    type: z.literal("turn.completed"),
    status: z.enum(["completed", "failed", "interrupted"]).optional(),
    error: field.optionalText,
    payload: turnCompletedPayloadSchema.optional(),
  }),
  baseEvent.extend({
    type: z.literal("turn.aborted"),
    payload: turnAbortedPayloadSchema,
  }),
  baseEvent.extend({
    type: z.literal("turn.plan.updated"),
    payload: turnPlanUpdatedPayloadSchema,
  }),
  baseEvent.extend({
    type: z.literal("turn.proposed.delta"),
    payload: turnProposedDeltaPayloadSchema,
  }),
  baseEvent.extend({
    type: z.literal("turn.proposed.completed"),
    payload: turnProposedCompletedPayloadSchema,
  }),
  baseEvent.extend({
    type: z.literal("turn.diff.updated"),
    payload: turnDiffUpdatedPayloadSchema,
  }),
  baseEvent.extend({
    type: z.literal("session.started"),
    message: field.optionalText,
    resume: field.optionalUnknown,
    payload: sessionStartedPayloadSchema.optional(),
  }),
  baseEvent.extend({
    type: z.literal("session.configured"),
    payload: sessionConfiguredPayloadSchema,
  }),
  baseEvent.extend({
    type: z.literal("session.exited"),
    reason: field.optionalText,
    recoverable: field.optionalFlag,
    exitKind: z.enum(["graceful", "error"]).or(field.text).optional(),
    payload: sessionExitedPayloadSchema.optional(),
  }),
  baseEvent.extend({
    type: z.literal("token.usage"),
    usage: z.object({
      inputTokens: z.number().int().nonnegative().default(0),
      outputTokens: z.number().int().nonnegative().default(0),
      totalTokens: z.number().int().nonnegative().default(0),
      cachedInputTokens: field.optionalCount,
      cacheReadTokens: field.optionalCount,
      cacheCreationTokens: field.optionalCount,
      reasoningOutputTokens: field.optionalCount,
      toolUses: field.optionalCount,
      durationMs: field.optionalCount,
      totalCostUsd: field.optionalNonnegativeNumber,
      compactsAutomatically: field.optionalFlag,
    }),
  }),
  baseEvent.extend({
    type: z.literal("runtime.warning"),
    message: field.optionalText,
    willRetry: z.boolean().default(false),
    detail: field.optionalUnknown,
    payload: runtimeWarningPayloadSchema.optional(),
  }),
  baseEvent.extend({
    type: z.literal("runtime.error"),
    message: field.optionalText,
    class: runtimeErrorClassSchema.optional(),
    detail: field.optionalUnknown,
    payload: runtimeErrorPayloadSchema.optional(),
  }),
  baseEvent.extend({
    type: z.literal("session.state.changed"),
    state: sessionStateSchema.optional(),
    status: sessionStateSchema.optional(),
    reason: field.optionalText,
    detail: field.optionalUnknown,
    payload: sessionStateChangedPayloadSchema.optional(),
  }),
])
export type ProviderRuntimeEvent = z.infer<typeof providerRuntimeEventSchema>

export const providerApprovalDecisionSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("tool_approval"),
    decision: z.enum(["approve", "deny"]),
    // Optional deny feedback forwarded to the model verbatim.
    message: field.optionalText,
    // "Always allow" rules echoed into the SDK PermissionResult.
    updatedPermissions: z.array(permissionUpdateSchema).optional(),
  }),
  z.object({
    kind: z.literal("user_input"),
    answers: z.record(field.text, field.unknownValue),
  }),
  z.object({
    kind: z.literal("user_input_reject"),
  }),
  z.object({
    kind: z.literal("plan_approval"),
    decision: z.enum(["approve", "deny"]),
    // approve + acceptEdits = "Approve & implement (auto-accept edits)";
    // approve + default = "Approve (manual approvals)".
    permissionMode: z.enum(["acceptEdits", "default"]).optional(),
    // deny feedback: what the user wants changed about the plan.
    message: field.optionalText,
  }),
])
export type ProviderApprovalDecision = z.infer<
  typeof providerApprovalDecisionSchema
>

export const providerSessionSchema = z.object({
  threadId: field.text,
  providerInstanceId: field.nullishText,
  providerThreadId: field.nullableText,
  resumeCursor: z.unknown().nullable().optional(),
  continuationKey: field.nullishText,
  status: z.enum([
    "starting",
    "ready",
    "running",
    "closing",
    "closed",
    "interrupted",
    "stopped",
    "error",
  ]),
  cwd: field.nullableText,
  activeTurnId: field.nullableText,
  runtimeMode: field.nullishText,
  createdAt: field.count,
  updatedAt: field.count,
})
export type ProviderSession = z.infer<typeof providerSessionSchema>

export interface ProviderThreadSnapshot {
  readonly threadId: ThreadId
  readonly turns: ReadonlyArray<{
    readonly id: TurnId
    readonly items: ReadonlyArray<unknown>
  }>
}

export const historyMessageSchema = z.object({
  role: field.text,
  content: field.text,
  // Durable tool-call history (in-house agent loop): assistant turns carry
  // `tool_calls`, and `role:"tool"` messages carry `tool_call_id`.
  tool_calls: z
    .array(
      z.object({ id: field.text, name: field.text, input: field.unknownValue })
    )
    .optional(),
  tool_call_id: field.optionalText,
})
export type HistoryMessage = z.infer<typeof historyMessageSchema>

export const providerSendTurnInputSchema = z.object({
  providerInstanceId: field.optionalText,
  /** Hub-generated admission identity used to reject delayed lifecycle events
   * from an older turn on the same provider session. */
  dispatchTurnId: field.optionalText,
  threadId: z
    .string({ error: "threadId is required" })
    .min(1, "threadId is required"),
  message: z
    .string({ error: "message is required" })
    .min(1, "message is required"),
  modelId: z
    .string({ error: "modelId is required" })
    .min(1, "modelId is required"),
  modelSelection: modelSelectionSchema.optional(),
  history: z.array(historyMessageSchema).default([]),
  attachments: z.array(chatAttachmentSchema).optional(),
  projectPath: field.nullishText,
  systemInstruction: field.nullishText,
  permissionLevel: field.optionalText,
  reasoningEffort: field.nullishText,
  chatMode: field.nullishText,
  appMode: z.enum(["agent", "editor", "design"]).nullable().optional(),
  designContext: designBriefSchema.nullable().optional(),
  collaborationMode: field.optionalUnknown,
  fastMode: z.boolean().nullable().optional(),
  sourceProposedPlan: sourceProposedPlanReferenceSchema.nullable().optional(),
  // "interactive" (default): ExitPlanMode opens a plan_approval request and
  // waits for the user. "capture": legacy capture-and-deny behavior — used by
  // pipeline-driven turns where the stop point is the human gate instead.
  planApprovalMode: z.enum(["interactive", "capture"]).nullable().optional(),
})
export type ProviderSendTurnInput = Omit<
  z.infer<typeof providerSendTurnInputSchema>,
  "attachments"
> & {
  attachments?: ChatAttachment[]
}

export const providerRollbackConversationSchema = z.object({
  threadId: z
    .string({ error: "threadId is required" })
    .min(1, "threadId is required"),
  numTurns: field.count,
  providerKind: providerKindSchema.optional(),
  providerInstanceId: field.nullishText,
})
export type ProviderRollbackConversationInput = z.infer<
  typeof providerRollbackConversationSchema
>

export const providerCapabilitiesSchema = z.object({
  supportsStreaming: field.flag,
  supportsTools: field.flag,
  supportsApprovals: field.flag,
  supportsResume: field.flag,
  managesOwnLifecycle: field.flag,
})
export type ProviderCapabilities = z.infer<typeof providerCapabilitiesSchema>

export interface ProviderModel {
  readonly slug: string
  readonly name: string
  readonly shortName?: string
  readonly subProvider?: string
  readonly isCustom?: boolean
  readonly capabilities?: ModelCapabilities | null
  readonly context?: string
  readonly tier?: string
  readonly catalog?: ProviderModelCatalog
}

/** A user message for a provider's running turn ("steering"). */
export interface ProviderSteerTurnInput {
  readonly threadId: ThreadId
  readonly message: string
  /** File inputs only; metadata-only attachments are left out. */
  readonly attachments?: ReadonlyArray<ChatAttachment>
}

/**
 * How a steer went. Anything but `steered` means nothing reached the turn:
 * `unsupported` (this provider or its version takes no input mid-turn),
 * `not_running` (no turn to add it to) or `not_steerable` (the running
 * step, such as a review or a compaction, takes no input).
 */
export type ProviderSteerTurnResult =
  | { readonly status: "steered"; readonly turnId: string | null }
  | {
      readonly status: "unsupported" | "not_running" | "not_steerable"
      readonly reason?: string
    }

/** Only account-level app names and availability leave the provider adapter. */
export interface ProviderAccountConnectors {
  readonly source: "claude-ai" | "codex-app"
  readonly observedAt: string
  readonly items: ReadonlyArray<{
    readonly name: string
    readonly source: "claude-ai" | "codex-app"
    readonly status: "available" | "disabled" | "unavailable"
    readonly observedAt: string
  }>
}

export interface ProviderAdapterShape {
  readonly provider: ProviderKind
  readonly displayName: string
  readonly capabilities: ProviderCapabilities
  isConfigured(): boolean
  availableModels(input?: {
    readonly force?: boolean
  }): Promise<ReadonlyArray<ProviderModel>>
  listAccountConnectors?(input?: {
    readonly force?: boolean
  }): Promise<ProviderAccountConnectors>
  availableSkills?(input?: {
    readonly cwd?: string | null
    readonly force?: boolean
  }): Promise<ReadonlyArray<ProviderSkill>>
  availableSlashCommands?(input?: {
    readonly cwd?: string | null
    readonly force?: boolean
  }): Promise<ReadonlyArray<ProviderSlashCommand>>
  availableAgents?(input?: {
    readonly cwd?: string | null
    readonly force?: boolean
  }): Promise<ReadonlyArray<ProviderAgent>>
  availableTools?(input?: {
    readonly cwd?: string | null
    readonly force?: boolean
  }): Promise<ReadonlyArray<ProviderTool>>
  availableProviderCatalog?(input?: {
    readonly cwd?: string | null
    readonly force?: boolean
  }): Promise<ReadonlyArray<ProviderCatalogEntry>>
  invalidateMetadata?(input?: { readonly cwd?: string | null }): void
  /** Checked under turn admission. True restarts the idle runtime with its resume cursor before sending. */
  needsSessionConfigurationRefresh?(input: {
    readonly threadId: ThreadId
    readonly cwd?: string | null
  }): Promise<boolean>
  startSession(input: {
    threadId: ThreadId
    cwd?: string | null
    modelSelection?: ModelSelection | null
    resumeCursor?: unknown | null
    runtimeMode?: string | null
  }): Promise<ProviderSession>
  listSessions?(): Promise<ReadonlyArray<ProviderSession>>
  sendTurn(input: ProviderSendTurnInput): Promise<void>
  interruptTurn(threadId: ThreadId): Promise<void>
  /**
   * Adds the user's message to the running turn without ending it. Optional:
   * a provider without mid-turn input leaves it out, and the app stops the
   * turn and sends the message as the next one instead.
   */
  steerTurn?(input: ProviderSteerTurnInput): Promise<ProviderSteerTurnResult>
  /**
   * Switch the provider-native permission mode. Applies live to a running
   * turn when the provider supports mid-stream control, otherwise queued
   * for the next turn.
   */
  setPermissionMode?(
    threadId: ThreadId,
    mode: SdkPermissionModeValue
  ): Promise<{ applied: "live" | "queued" }>
  readThread?(threadId: ThreadId): Promise<ProviderThreadSnapshot>
  respondToRequest(
    threadId: ThreadId,
    requestId: ApprovalRequestId,
    decision: ProviderApprovalDecision
  ): Promise<void>
  rollbackThread?(
    threadId: ThreadId,
    numTurns: number
  ): Promise<ProviderThreadSnapshot | void>
  stopSession(threadId: ThreadId): Promise<void>
  hasSession(threadId: ThreadId): boolean
  subscribe(listener: (event: ProviderRuntimeEvent) => void): () => void
  stopAll(): Promise<void>
}
