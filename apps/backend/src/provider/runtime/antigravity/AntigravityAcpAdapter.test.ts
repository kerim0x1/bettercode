import { describe, expect, it, vi } from "vitest"
import { ProviderHub } from "../ProviderHub"
import { AcpRpcTimeoutError } from "../acp/AcpJsonRpcClient"
import { ANTIGRAVITY_RUNTIME_PROFILE } from "./AntigravityAcpRuntime"
import type {
  ApprovalRequestId,
  ProviderRuntimeEvent,
  ThreadId,
} from "../contracts"
import type {
  AcpEvent,
  AcpModeState,
  AcpPermissionRequest,
  AcpRuntime,
  AcpSessionConfigOption,
  AcpSessionSetupResult,
  AcpStarted,
} from "../acp/AcpRuntimeBase"
import { AntigravityAcpAdapter } from "./AntigravityAcpAdapter"

class FakeAntigravityRuntime implements AcpRuntime {
  readonly setModelCalls: string[] = []
  readonly setConfigCalls: Array<{ id: string; value: string | boolean }> = []
  readonly setModeCalls: string[] = []
  permissionHandler: ((req: AcpPermissionRequest) => Promise<unknown>) | null =
    null
  private readonly listeners = new Set<(event: AcpEvent) => void>()
  private modeState: AcpModeState = {
    currentModeId: "default",
    availableModes: [
      { id: "default", name: "Default" },
      { id: "accept-edits", name: "Accept edits" },
      { id: "plan", name: "Plan" },
    ],
  }
  private configOptions: AcpSessionConfigOption[] = [
    {
      id: "model",
      name: "Model",
      category: "model",
      type: "select",
      currentValue: "gemini-4-neon",
      options: [
        { value: "gemini-4-neon", name: "Gemini 4 Neon" },
        { value: "claude-opus-5-5", name: "Claude Opus 5.5" },
      ],
    },
    {
      id: "thought_level",
      name: "Thinking Level",
      category: "thought_level",
      type: "select",
      currentValue: "high",
      options: [
        { value: "low", name: "Low" },
        { value: "medium", name: "Medium" },
        { value: "high", name: "High" },
        { value: "xhigh", name: "Extra" },
      ],
    },
  ]

  async start(): Promise<AcpStarted> {
    return {
      sessionId: "agy-session-1",
      resumed: false,
      initializeResult: {
        protocolVersion: 1,
        agentCapabilities: { promptCapabilities: { image: true } },
      },
      sessionSetupResult: {
        sessionId: "agy-session-1",
        modes: this.modeState,
        configOptions: this.configOptions,
      },
      modeState: this.modeState,
      configOptions: this.configOptions,
      modelConfigId: "model",
    }
  }

  getConfigOptions() {
    return this.configOptions
  }

  getModeState() {
    return this.modeState
  }

  async setConfigOption(
    configId: string,
    value: string | boolean
  ): Promise<AcpSessionSetupResult> {
    this.setConfigCalls.push({ id: configId, value })
    return { configOptions: this.configOptions }
  }

  async setModel(model: string): Promise<void> {
    this.setModelCalls.push(model)
  }

  async setMode(modeId: string): Promise<void> {
    this.setModeCalls.push(modeId)
    this.modeState = { ...this.modeState, currentModeId: modeId }
  }

  async prompt(): Promise<Record<string, unknown>> {
    for (const listener of this.listeners) {
      listener({ type: "assistant.started", itemId: "assistant-1" })
      listener({
        type: "content.delta",
        itemId: "assistant-1",
        text: "Hello from Antigravity",
        raw: {},
      })
      listener({
        type: "usage.updated",
        used: 1200,
        size: 1_048_576,
        raw: {},
      })
      listener({ type: "assistant.completed", itemId: "assistant-1" })
    }
    return {
      stopReason: "end_turn",
      usage: { inputTokens: 1000, outputTokens: 200, totalTokens: 1200 },
    }
  }

  async cancel(): Promise<void> {}
  async close(): Promise<void> {}
  onEvent(listener: (event: AcpEvent) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  onPermissionRequest(
    handler: (request: AcpPermissionRequest) => Promise<unknown>
  ): void {
    this.permissionHandler = handler
  }
  onExtRequest(): void {}
  onExtNotification(): void {}
}

describe("AntigravityAcpAdapter", () => {
  it("allows extra silence for an acknowledged worker until its result arrives", () => {
    const limit = ANTIGRAVITY_RUNTIME_PROFILE.extendedIdleLimitMs!
    const launch = {
      toolCallId: "1",
      status: "completed" as const,
      data: { toolName: "invoke_subagent", rawInput: {} },
    }
    expect(limit([])).toBeUndefined()
    expect(limit([launch])).toBe(1800000)
    expect(limit([{ ...launch, status: "failed" }])).toBeUndefined()
    expect(
      limit([{ ...launch, data: { ...launch.data, rawOutput: "done" } }])
    ).toBeUndefined()
    expect(
      limit([{ ...launch, data: { toolName: "view_file" } }])
    ).toBeUndefined()
  })

  it("correlates a silent prompt failure once and retires the transport before retry", async () => {
    const runtime = new FakeAntigravityRuntime()
    vi.spyOn(runtime, "prompt").mockRejectedValueOnce(
      new AcpRpcTimeoutError("session/prompt", 600000, true)
    )
    const factory = vi
      .fn()
      .mockReturnValueOnce(runtime)
      .mockImplementation(() => new FakeAntigravityRuntime())
    const adapter = new AntigravityAcpAdapter({
      binaryPath: "agy",
      modelAccountIdentity: null,
      runtimeFactory: factory,
    })
    const hub = new ProviderHub({
      instances: [
        {
          instanceId: "antigravity",
          driver: "antigravity",
          provider: "antigravity",
          enabled: true,
          adapter,
        },
      ],
    })
    const events: ProviderRuntimeEvent[] = []
    hub.subscribe((event) => events.push(event))
    const threadId = "agy-retry" as ThreadId
    const input = {
      threadId,
      message: "hello",
      modelId: "gemini-4-neon",
      history: [],
    }
    try {
      const turn = hub.startTurn("antigravity", input)
      await expect(turn.completion).rejects.toBeInstanceOf(AcpRpcTimeoutError)
      const ended = events.filter((event) => event.type === "turn.completed")
      expect(ended).toHaveLength(1)
      expect(ended[0]?.turnId).toBeTruthy()
      expect(events.filter((event) => event.type === "runtime.error")).toEqual([
        expect.objectContaining({
          turnId: ended[0]?.turnId,
          payload: expect.objectContaining({
            message: expect.stringContaining("10 minutes"),
          }),
        }),
      ])
      expect(adapter.hasSession(threadId)).toBe(false)
      await hub.startTurn("antigravity", input).completion
      expect(factory).toHaveBeenCalledTimes(2)
    } finally {
      await adapter.stopAll()
    }
  })

  it("refreshes an existing Gemini session when delegation is switched on or off", async () => {
    const threadId = "neon-chat" as ThreadId
    const cwd = process.cwd()
    const session = {
      threadId,
      cwd,
      modelSelection: { instanceId: "antigravity", model: "gemini-4-neon" },
    }
    let enabled = false
    const servers: unknown[] = []
    const adapter = new AntigravityAcpAdapter({
      binaryPath: "agy",
      modelAccountIdentity: null,
      resolveMcpServers: async () => [],
      resolveOrchestratorServer: async (project, thread) =>
        enabled && thread === threadId && project === cwd
          ? {
              type: "http",
              url: "http://127.0.0.1:1234/mcp",
              headers: { Authorization: "Bearer test-grant" },
            }
          : null,
      runtimeFactory: ({ mcpServers }) => {
        servers.push(mcpServers)
        return new FakeAntigravityRuntime()
      },
    })
    try {
      await adapter.startSession(session)
      expect(servers[0]).toEqual([])
      enabled = true
      expect(await adapter.needsSessionConfigurationRefresh(session)).toBe(true)
      await adapter.startSession(session)
      expect(servers[1]).toEqual([
        {
          name: "betterc0de_orchestrator",
          type: "http",
          url: "http://127.0.0.1:1234/mcp",
          headers: [{ name: "Authorization", value: "Bearer test-grant" }],
        },
      ])
      expect(await adapter.needsSessionConfigurationRefresh(session)).toBe(
        false
      )
      enabled = false
      expect(await adapter.needsSessionConfigurationRefresh(session)).toBe(true)
      await adapter.startSession(session)
      expect(servers[2]).toEqual([])
    } finally {
      await adapter.stopAll()
    }
  })

  it("applies model, thought_level, modes, and emits token usage events", async () => {
    const runtime = new FakeAntigravityRuntime()
    const adapter = new AntigravityAcpAdapter({
      binaryPath: "agy",
      modelAccountIdentity: null,
      runtimeFactory: () => runtime,
    })
    const events: ProviderRuntimeEvent[] = []
    adapter.subscribe((event) => events.push(event))
    const threadId = "agy-thread-1" as ThreadId

    await adapter.sendTurn({
      threadId,
      message: "Plan a refactor",
      modelId: "claude-opus-5-5",
      history: [],
      chatMode: "plan",
      permissionLevel: "ask-on-edit",
      modelSelection: {
        instanceId: "antigravity",
        model: "claude-opus-5-5",
        options: [{ id: "reasoning", value: "xhigh" }],
      },
    })

    expect(runtime.setModelCalls).toContain("claude-opus-5-5")
    expect(runtime.setConfigCalls).toContainEqual({
      id: "thought_level",
      value: "xhigh",
    })
    expect(runtime.setModeCalls).toContain("plan")

    const usageEvent = events.find(
      (event) => event.type === "thread.token-usage.updated"
    )
    expect(usageEvent).toMatchObject({
      providerKind: "antigravity",
      payload: { usage: { usedTokens: 1200, maxTokens: 1_048_576 } },
    })

    const completed = events.find((event) => event.type === "turn.completed")
    expect(completed).toMatchObject({
      payload: {
        state: "completed",
        usage: { inputTokens: 1000, outputTokens: 200, totalTokens: 1200 },
      },
    })

    // Switching back from plan to ask-on-edit must return to `default` mode,
    // and allow-edits must switch to native `accept-edits` mode.
    await adapter.sendTurn({
      threadId,
      message: "Apply with approval",
      modelId: "claude-opus-5-5",
      history: [],
      chatMode: "agent",
      permissionLevel: "ask-on-edit",
    })
    expect(runtime.setModeCalls.at(-1)).toBe("default")

    await adapter.sendTurn({
      threadId,
      message: "Auto-accept edits",
      modelId: "claude-opus-5-5",
      history: [],
      chatMode: "agent",
      permissionLevel: "allow-edits",
    })
    expect(runtime.setModeCalls.at(-1)).toBe("accept-edits")

    await adapter.stopAll()
  })

  it("enforces read-only ceiling on mutating tools and rejects user_input with 409", async () => {
    const runtime = new FakeAntigravityRuntime()
    const adapter = new AntigravityAcpAdapter({
      binaryPath: "agy",
      modelAccountIdentity: null,
      runtimeFactory: () => runtime,
    })
    const events: ProviderRuntimeEvent[] = []
    adapter.subscribe((event) => events.push(event))
    const threadId = "agy-thread-ro" as ThreadId

    await adapter.startSession({
      threadId,
      runtimeMode: "read-only",
    })

    const editDecision = await runtime.permissionHandler!({
      kind: "edit",
      detail: "Edit src/app.ts",
      raw: {
        options: [
          { optionId: "allow-once", kind: "allow_once" },
          { optionId: "reject-once", kind: "reject_once" },
        ],
      },
    })
    expect(editDecision).toEqual({
      outcome: { outcome: "selected", optionId: "reject-once" },
    })
    expect(events.some((event) => event.type === "tool.denied")).toBe(true)

    await expect(
      adapter.respondToRequest(threadId, "req-1" as ApprovalRequestId, {
        kind: "user_input",
        answers: {},
      })
    ).rejects.toMatchObject({
      code: "ANTIGRAVITY_ACP_REQUEST_KIND_UNSUPPORTED",
      statusCode: 409,
    })

    await adapter.stopAll()
  })
})
