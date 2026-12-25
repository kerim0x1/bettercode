import { isDeepStrictEqual } from "node:util"
import type { ProviderRuntimeEvent } from "../../contracts"
import type { CodexNativeEvent } from "../CodexSessionRuntime"
import { translateCodexEvent } from "./index"
import { CodexTurnText } from "./turn-text"
import { CodexTurnUsage } from "./turn-usage"
import {
  base,
  codexRecord,
  notificationThreadId,
  normalizeCodexItemType,
  readItemId,
  readOptionalNumber,
  readReasoningSummary,
  readRequestId,
  readTurnId,
} from "./shared"

interface Child {
  readonly id: string
  readonly turnId: string | undefined
  readonly parentAgentId: string
  readonly parentToolId: string | undefined
  readonly label: string
}

/** Native item IDs are scoped to one agent and turn. Child events share
 * the parent turn in the app, so keep their original IDs in providerRefs. */
function childCallId(childId: string, turnId: string | undefined, id: string) {
  return `child:${encodeURIComponent(childId)}:${encodeURIComponent(turnId ?? "")}:${encodeURIComponent(id)}`
}

function scopedChildTool(
  event: ProviderRuntimeEvent,
  child: Child,
  nativeTurn: string | undefined
): ProviderRuntimeEvent {
  const id =
    event.type === "tool.progress"
      ? event.payload.toolUseId
      : "toolId" in event
        ? event.toolId
        : event.itemId
  if (!id) return event
  const scoped = childCallId(child.id, nativeTurn, id)
  const refs = {
    ...event.providerRefs,
    providerItemId: id,
    ...(nativeTurn ? { providerTurnId: nativeTurn } : {}),
  }
  switch (event.type) {
    case "tool.progress":
      return {
        ...event,
        itemId: scoped,
        providerRefs: refs,
        payload: { ...event.payload, toolUseId: scoped },
      }
    case "item.updated":
      return { ...event, itemId: scoped, providerRefs: refs }
    case "tool.started":
    case "tool.delta":
    case "tool.completed":
    case "tool.failed":
      return { ...event, toolId: scoped, itemId: scoped, providerRefs: refs }
    default:
      return event
  }
}

/** One app-server connection multiplexes a root chat and its native agents.
 * Scope deduplication and text snapshots to the current native turn. */
export class CodexEventStream {
  private readonly children = new Map<string, Child>()
  private readonly started = new Set<string>()
  private readonly completed = new Set<string>()
  private readonly approvalItems = new Map<
    string,
    { sender: string; turnId: string; item: Record<string, unknown> }
  >()
  private readonly missingSummaries = new Set<string>()
  private root: string | null = null
  private turnId?: string
  private text = new CodexTurnText()
  private usage = new CodexTurnUsage()
  /** This CLI reports a compaction as an item. */
  private compactsAsItem = false

  constructor(private readonly threadId: string) {}

  /** Only a spawn or subagent activity from the current tree establishes
   * ownership. A turn/started on the shared transport alone does not. */
  ownsChild(root: string, rootTurnId: string, sender: string): boolean {
    return (
      this.root === root &&
      this.turnId === rootTurnId &&
      this.children.get(sender)?.turnId === rootTurnId
    )
  }

  /** Codex multiplexes tool consent and actual user forms on the same RPC.
   * Bind consent to a single live native call, never to the prompt text. */
  takeMcpApproval(params: Record<string, unknown>) {
    const meta = codexRecord(params._meta)
    const input = codexRecord(meta?.tool_params)
    if (
      params.mode !== "form" ||
      params.url != null ||
      params.environmentId != null ||
      meta?.codex_approval_kind !== "mcp_tool_call" ||
      typeof meta.tool_name !== "string" ||
      !/^[a-z0-9_]+$/.test(meta.tool_name) ||
      !input ||
      !isDeepStrictEqual(params.requestedSchema, {
        type: "object",
        properties: {},
      })
    )
      return
    for (const [key, { sender, turnId, item }] of this.approvalItems) {
      if (
        item.type !== "mcpToolCall" ||
        sender !== params.threadId ||
        turnId !== params.turnId ||
        item.server !== params.serverName ||
        item.tool !== meta.tool_name ||
        !isDeepStrictEqual(item.arguments, input)
      )
        continue
      this.approvalItems.delete(key)
      return { tool: `mcp__${item.server}__${item.tool}`, input }
    }
  }

  translate(
    native: CodexNativeEvent,
    root: string | null
  ): ProviderRuntimeEvent[] {
    if (
      !root ||
      (native.kind !== "notification" && native.kind !== "server-request")
    )
      return translateCodexEvent(this.threadId, native)

    const params = codexRecord(native.params) ?? {}
    const sender = notificationThreadId(params) ?? root
    const turnId = readTurnId(params)
    if (native.kind === "server-request" || native.requestId) {
      // Recent app-servers send just the item ID for a file approval. Use
      // the live changes from this exact agent/turn for scoped file grants.
      if (
        native.method === "item/fileChange/requestApproval" &&
        turnId &&
        params.changes == null
      ) {
        const key = JSON.stringify([sender, turnId, readItemId(params)])
        const item = this.approvalItems.get(key)?.item
        if (item?.type === "fileChange")
          native = { ...native, params: { ...params, changes: item.changes } }
      }
      if (sender === root) return translateCodexEvent(this.threadId, native)
      const child = this.children.get(sender)
      if (!child || !this.turnId || !this.ownsChild(root, this.turnId, sender))
        return []
      // The hub correlates approvals and answers to the parent dispatch.
      // Keep native ids as references rather than treating a child as a new turn.
      const request = native.kind === "server-request" && readRequestId(params)
      return translateCodexEvent(this.threadId, native).map((event) => ({
        ...event,
        turnId: child.turnId,
        agentId: sender,
        taskId: sender,
        parentAgentId: child.parentAgentId,
        parentToolId: child.parentToolId,
        providerRefs: {
          providerTurnId: turnId,
          ...(request ? { providerRequestId: request } : {}),
        },
      }))
    }
    const startsTurn = sender === root && native.method === "turn/started"
    if (this.root !== root || (startsTurn && turnId !== this.turnId)) {
      this.children.clear()
      this.started.clear()
      this.completed.clear()
      this.approvalItems.clear()
      this.missingSummaries.clear()
      this.text = new CodexTurnText()
      if (this.root !== root) this.usage = new CodexTurnUsage()
      else this.usage.startTurn()
      this.root = root
      this.turnId = sender === root ? turnId : undefined
    }
    const child = this.children.get(sender)
    if (sender !== root && !child) return []
    // Do not mix delayed text from a preceding turn into the next snapshot.
    // Background tool results can still arrive with their original turn id.
    if (sender === root && this.turnId && turnId && turnId !== this.turnId) {
      return translateCodexEvent(this.threadId, native).filter((event) =>
        event.type.startsWith("tool.")
      )
    }
    // Some versions send the deprecated notification next to the item.
    if (native.method === "thread/compacted" && this.compactsAsItem) return []
    if (native.method?.toLowerCase().endsWith("delta")) {
      const id = readItemId(params)
      if (id && this.completed.has(JSON.stringify([sender, turnId, id])))
        return []
    }

    if (
      native.method === "turn/completed" ||
      native.method === "turn/aborted"
    ) {
      for (const [key, call] of this.approvalItems) {
        if (!child || (call.sender === sender && call.turnId === turnId))
          this.approvalItems.delete(key)
      }
    }
    if (native.method === "turn/completed") {
      // Some app-server versions include terminal-only items on the turn.
      // Replay only unseen items in provider order, before closing the turn.
      const items = codexRecord(params.turn)?.items
      const events: ProviderRuntimeEvent[] = []
      if (Array.isArray(items)) {
        for (const raw of items) {
          const item = codexRecord(raw)
          if (
            !item ||
            !readItemId(item) ||
            item.status === "inProgress" ||
            !snapshotTypes.has(normalizeCodexItemType(item.type))
          )
            continue
          events.push(
            ...this.translate(
              {
                kind: "notification",
                method: "item/completed",
                params: { threadId: sender, turnId, item },
              },
              root
            )
          )
        }
      }
      if (!child) {
        this.missingSummaries.clear()
        const duration = codexRecord(params.turn)?.durationMs
        const terminal = translateCodexEvent(this.threadId, native).map(
          (event) => this.usage.finish(event, duration)
        )
        this.usage.startTurn()
        this.text = new CodexTurnText()
        this.turnId = undefined
        return [...events, ...terminal]
      }
      // A child finishing one turn does not close its parent, or even the
      // agent's task. Codex reports the latter through subAgentActivity.
      return events
    }

    if (
      native.method === "item/started" ||
      native.method === "item/completed"
    ) {
      const item = codexRecord(params.item) ?? {}
      const type = normalizeCodexItemType(item.type)
      const id = readItemId(item) ?? readItemId(params)
      if (type === "context compaction") this.compactsAsItem = true
      if (id) {
        const key = JSON.stringify([sender, turnId, id])
        if (this.completed.has(key)) {
          // The terminal turn can fill a summary omitted at item completion.
          // Recover only the public summary, never a second item lifecycle.
          if (
            native.method === "item/completed" &&
            type === "reasoning" &&
            this.missingSummaries.has(key)
          ) {
            const text = readReasoningSummary(item.summary, "\n\n")
            if (text) {
              this.missingSummaries.delete(key)
              return this.text.apply(
                {
                  ...base(this.threadId),
                  type: "reasoning.replace",
                  streamKind: "reasoning_summary_text",
                  itemId: id,
                  turnId,
                  text,
                },
                false
              )
            }
          }
          return []
        }
        if (native.method === "item/started") {
          if (this.started.has(key)) return []
          this.started.add(key)
          if (
            turnId &&
            (item.type === "mcpToolCall" || item.type === "fileChange") &&
            item.environmentId == null
          )
            this.approvalItems.set(key, { sender, turnId, item })
        } else {
          this.approvalItems.delete(key)
          this.completed.add(key)
          this.started.delete(key)
          if (
            !child &&
            type === "reasoning" &&
            !readReasoningSummary(item.summary, "\n\n")
          ) {
            this.missingSummaries.add(key)
            this.text.reserveSummary(id)
          }
        }
      }

      if (!child && id && type === "agent message")
        this.text.observeItem(id, item.phase)
      const register = (target: unknown, label?: unknown) => {
        if (
          typeof target !== "string" ||
          !target ||
          target === root ||
          target === sender
        )
          return
        const existing = this.children.get(target)
        this.children.set(target, {
          id: target,
          turnId: child?.turnId ?? turnId,
          parentAgentId: existing?.parentAgentId ?? sender,
          parentToolId:
            existing?.parentToolId ??
            (child && id ? childCallId(child.id, turnId, id) : id),
          label:
            typeof label === "string" && label
              ? label
              : (existing?.label ?? "Subagent"),
        })
      }
      if (type === "sub agent activity") {
        const target = item.agentThreadId ?? item.agent_thread_id
        // A child interacting with the root must never register it as a child.
        if (target === root || target === sender) return []
        if (item.kind === "started" || item.kind === "interacted") {
          register(target, item.agentPath ?? item.agent_path)
        }
      } else if (
        type === "collab agent tool call" &&
        item.tool === "spawnAgent"
      ) {
        const recipients = item.receiverThreadIds ?? item.receiver_thread_ids
        if (Array.isArray(recipients)) {
          for (const recipient of recipients) register(recipient)
        }
      }
    }
    if (!child) {
      const realtime =
        native.method?.startsWith("thread/realtime/transcript/") ?? false
      if (
        native.method === "turn/aborted" ||
        native.method === "thread/realtime/closed"
      ) {
        this.text = new CodexTurnText()
        this.turnId = undefined
        this.missingSummaries.clear()
      }
      return translateCodexEvent(this.threadId, native).flatMap((event) => {
        if (
          event.type === "thread.token-usage.updated" &&
          this.turnId &&
          event.turnId === this.turnId
        )
          this.usage.observe(event.payload.usage)
        return this.text.apply(
          event,
          realtime,
          event.type === "reasoning.delta"
            ? readOptionalNumber(params, ["summaryIndex", "summary_index"])
            : undefined
        )
      })
    }
    if (!native.method?.startsWith("item/")) return []
    return translateCodexEvent(
      this.threadId,
      native
    ).flatMap<ProviderRuntimeEvent>((event) => {
      const fields = {
        turnId: child.turnId,
        agentId: child.id,
        taskId: child.id,
        parentAgentId: child.parentAgentId,
        parentToolId: child.parentToolId,
      }
      switch (event.type) {
        case "task.started":
        case "task.progress":
        case "task.completed":
          return [
            {
              ...event,
              turnId: child.turnId,
              parentAgentId: child.id,
              parentTaskId: child.id,
            },
          ]
        case "content.replace":
          return [
            {
              ...base(this.threadId),
              ...fields,
              itemId: event.itemId,
              type: "task.progress",
              payload: {
                taskId: child.id,
                description: child.label,
                summary: event.text,
              },
            },
          ]
        case "tool.started":
        case "tool.delta":
        case "tool.progress":
        case "tool.completed":
        case "tool.failed":
        case "item.updated":
        case "turn.diff.updated":
          return [{ ...scopedChildTool(event, child, turnId), ...fields }]
        default:
          return []
      }
    })
  }
}

// Terminal snapshots can also carry a copy of the user's prompt, attachments
// and internal app-server records. Only recover known transcript items.
const snapshotTypes = new Set([
  "agent message",
  "assistant message",
  "reasoning",
  "plan",
  "command execution",
  "file change",
  "mcp tool call",
  "dynamic tool call",
  "collab agent tool call",
  "sub agent activity",
  "image generation",
  "image view",
  "view image",
  "web search",
  "function call output",
])
