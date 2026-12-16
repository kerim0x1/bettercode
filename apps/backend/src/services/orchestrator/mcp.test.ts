import fs from "node:fs/promises"
import { afterEach, describe, expect, it, vi } from "vitest"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import {
  chatSendSchema,
  orchestratorJobSchema,
  orchestratorContextSchema,
  orchestratorTeamSchema,
  providerRuntimeEventSchema,
} from "@betterc0de/schema"
import { OrchestratorService } from "./service"
import { OrchestratorMcpHarness } from "./mcp"
import { selectOrchestrationModels } from "./model-catalog"

const cleanups: Array<() => Promise<unknown>> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})
async function fixture() {
  const cwd = await fs.realpath(process.cwd())
  const settings = {
    orchestrator_enabled: true,
    orchestrator_team: orchestratorTeamSchema.parse({
      main: {
        providerKind: "claude",
        providerInstanceId: "claude",
        modelId: "main",
      },
      members: [
        {
          id: "builder",
          name: "Builder",
          role: "Implement",
          providerKind: "codex",
          providerInstanceId: "codex",
          modelId: "gpt-6-astra",
        },
      ],
    }),
  }
  const dispatch = vi.fn(async () => undefined)
  const service = new OrchestratorService({
    settings: () => settings,
    allowed: () => true,
    load: () => null,
    workerState: () => "available",
    persist: () => {},
    createThread: () => {},
    modelCatalog: async () => settings.orchestrator_team.members,
    readContextSource: (source) => ({
      source,
      title: "Plan",
      body: "Use the agreed plan.",
      truncated: false,
    }),
    dispatch,
    interrupt: async () => {},
    reportError: (error) => {
      throw error
    },
  })
  const harness = new OrchestratorMcpHarness(service)
  cleanups.push(
    () => service.close(),
    () => harness.close()
  )
  const session = await service.start(cwd)
  expect(await harness.resolveServer(cwd, session.threadId)).toBeNull()
  const message = chatSendSchema.parse({
    threadId: session.threadId,
    providerKind: "claude",
    providerInstanceId: "claude",
    modelId: "main",
    projectPath: cwd,
    chatMode: "agent",
    message: "Work",
  })
  service.prepareTurn(message)
  const server = await harness.resolveServer(cwd, session.threadId)
  if (!server) throw new Error("Coordinator tools missing")
  const client = new Client({ name: "orchestrator-test", version: "1.0" })
  cleanups.push(() => client.close())
  await client.connect(
    new StreamableHTTPClientTransport(new URL(server.url), {
      requestInit: { headers: server.headers },
    })
  )
  return {
    service,
    harness,
    settings,
    session,
    server,
    client,
    cwd,
    dispatch,
    message,
  }
}

describe("coordinator-scoped MCP harness", () => {
  it("exposes Auto tools to Codex, then runs only the five requested Neon tool calls", async () => {
    const f = await fixture()
    const text = "spawn mal 5 neon 4 gemini sub agents die hallo sagen"
    const threadId = "codex-agent"
    f.settings.orchestrator_team.members.push(
      {
        id: "coordinator",
        name: "Orchestrator (Neon)",
        role: "Coordinator",
        providerKind: "antigravity",
        providerInstanceId: "google-work",
        modelId: "gemini-pro-orchestrator-neon",
      },
      {
        id: "neon",
        name: "Gemini 4 Neon",
        role: "Worker",
        providerKind: "antigravity",
        providerInstanceId: "google-work",
        modelId: "gemini-4-neon",
      }
    )
    await f.service.prepareForTurn(
      chatSendSchema.parse({
        threadId,
        providerKind: "codex",
        providerInstanceId: "codex",
        modelId: "gpt-6.3-astra",
        projectPath: f.cwd,
        chatMode: "agent",
        permissionLevel: "ask-on-edit",
        message: text,
        userMessageContent: text,
        userMessageId: "ask-1",
        orchestrationPrompt: true,
        orchestration: { enabled: false },
      })
    )
    const server = await f.harness.resolveServer(f.cwd, threadId)
    if (!server) throw new Error("Missing Codex coordinator tools")
    const client = new Client({ name: "codex-auto-test", version: "1.0" })
    cleanups.push(() => client.close())
    await client.connect(
      new StreamableHTTPClientTransport(new URL(server.url), {
        requestInit: { headers: server.headers },
      })
    )
    expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual(
      expect.arrayContaining(["available_models", "spawn_agent", "wait_task"])
    )
    const catalog = await client.callTool({
      name: "available_models",
      arguments: {},
    })
    expect(catalog.structuredContent).toMatchObject({
      models: [
        { modelKey: "builder", providerKind: "codex" },
        {
          modelKey: "neon",
          providerKind: "antigravity",
          modelId: "gemini-4-neon",
        },
      ],
    })
    expect(f.dispatch).not.toHaveBeenCalled()
    const spawn = (index: number) =>
      client.callTool({
        name: "spawn_agent",
        arguments: {
          modelKey: "neon",
          requestId: `hello-${index}`,
          name: `Neon ${index}`,
          role: "Greeting",
          task: "Sag Hallo",
        },
      })
    const replies = await Promise.all([1, 2, 3, 4, 5].map(spawn))
    const jobs = replies.map((reply) =>
      orchestratorJobSchema.parse(reply.structuredContent)
    )
    expect(new Set(jobs.map((job) => job.threadId)).size).toBe(5)
    expect(
      orchestratorJobSchema.parse((await spawn(1)).structuredContent).threadId
    ).toBe(jobs[0].threadId)
    expect(f.service.status(threadId)?.jobs).toHaveLength(5)
    expect(f.dispatch).toHaveBeenCalledTimes(4)
    f.service.onEvent(
      providerRuntimeEventSchema.parse({
        type: "turn.completed",
        threadId: jobs.find((job) => job.status === "running")!.threadId,
        eventId: crypto.randomUUID(),
        at: Date.now(),
        status: "completed",
      })
    )
    await new Promise((resolve) => setImmediate(resolve))
    expect(f.dispatch).toHaveBeenCalledTimes(5)
    for (let i = 1; i <= 5; i++)
      expect(f.dispatch).toHaveBeenNthCalledWith(
        i,
        expect.objectContaining({
          provider_kind: "antigravity",
          provider_instance_id: "google-work",
          model_id: "gemini-4-neon",
          user_message_content: "Sag Hallo",
        })
      )
    f.service.endFullAccess(threadId)
    expect(await f.harness.resolveServer(f.cwd, threadId)).toBeNull()
  })

  it("dispatches the project's Gemini model on the selected Antigravity account with worker-only tools", async () => {
    const f = await fixture()
    const members = selectOrchestrationModels(
      [
        {
          driver: "antigravity",
          instanceId: "google-work",
          displayName: "Antigravity",
          enabled: true,
          configured: true,
          availability: "available",
          models: [
            { slug: "claude-opus-5-5", name: "Claude Opus 5.5" },
            { slug: "gemini-4-neon", name: "Gemini 4 Neon" },
          ],
        },
      ],
      {
        enabledProviders: [],
        disabledProviders: [],
        providers: [{ id: "antigravity", whitelist: ["gemini-4-neon"] }],
      },
      ["antigravity"]
    )
    f.settings.orchestrator_team.members = members
    await f.service.prepareForTurn({
      ...f.message,
      orchestration: { enabled: true, providers: ["antigravity"] },
    })
    expect(
      (await f.client.callTool({ name: "available_models", arguments: {} }))
        .structuredContent
    ).toMatchObject({
      models: [{ modelKey: members[0]!.id, modelId: "gemini-4-neon" }],
    })
    const job = orchestratorJobSchema.parse(
      (
        await f.client.callTool({
          name: "spawn_agent",
          arguments: {
            modelKey: members[0]!.id,
            requestId: "gemini-review",
            name: "Reviewer",
            role: "Code review",
            task: "Review the diff",
          },
        })
      ).structuredContent
    )
    expect(f.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        thread_id: job.threadId,
        provider_kind: "antigravity",
        provider_instance_id: "google-work",
        model_id: "gemini-4-neon",
      })
    )
    const server = await f.harness.resolveServer(f.cwd, job.threadId)
    if (!server) throw new Error("Missing Gemini worker tools")
    const client = new Client({ name: "gemini-worker", version: "1.0" })
    cleanups.push(() => client.close())
    await client.connect(
      new StreamableHTTPClientTransport(new URL(server.url), {
        requestInit: { headers: server.headers },
      })
    )
    expect(
      (await client.listTools()).tools.map((tool) => tool.name).sort()
    ).toEqual(["context_inbox", "read_context", "share_context"])
  })

  it("exposes delegation tools to an Antigravity chat and dispatches the selected Codex worker", async () => {
    const f = await fixture()
    const body = chatSendSchema.parse({
      threadId: "gemini-chat",
      providerKind: "antigravity",
      providerInstanceId: "antigravity",
      modelId: "gemini-4-neon",
      projectPath: f.cwd,
      chatMode: "agent",
      permissionLevel: "bypass",
      message: "Review my changes",
      orchestration: { enabled: true, providers: ["codex"] },
    })
    const turn = await f.service.prepareForTurn(body)
    expect(turn.message).toContain("spawn_agent")
    const server = await f.harness.resolveServer(f.cwd, body.thread_id)
    if (!server) throw new Error("Missing Gemini coordinator tools")
    const client = new Client({ name: "antigravity-test", version: "1.0" })
    cleanups.push(() => client.close())
    await client.connect(
      new StreamableHTTPClientTransport(new URL(server.url), {
        requestInit: { headers: server.headers },
      })
    )
    const job = orchestratorJobSchema.parse(
      (
        await client.callTool({
          name: "spawn_agent",
          arguments: {
            modelKey: "builder",
            name: "Reviewer",
            role: "Code review",
            task: "Review the diff",
            requestId: "review",
          },
        })
      ).structuredContent
    )
    expect(f.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        thread_id: job.threadId,
        provider_kind: "codex",
        model_id: "gpt-6-astra",
        permission_level: "bypass",
      })
    )
  })

  it("requires a fresh Full Access credential and honors a live reduction on the same connection", async () => {
    const f = await fixture()
    const threadId = f.session.threadId
    f.service.prepareTurn({ ...f.message, permission_level: "bypass" })
    const server = await f.harness.resolveServer(f.cwd, threadId)
    if (!server) throw new Error("Missing Full Access coordinator tools")
    const spawn = (requestId: string) => ({
      name: "spawn_task",
      arguments: { memberId: "builder", requestId, task: "Build" },
    })
    await expect(f.client.callTool(spawn("stale"))).rejects.toThrow()
    expect(f.dispatch).not.toHaveBeenCalled()
    const client = new Client({ name: "coordinator", version: "1.0" })
    cleanups.push(() => client.close())
    await client.connect(
      new StreamableHTTPClientTransport(new URL(server.url), {
        requestInit: { headers: server.headers },
      })
    )
    await client.callTool(spawn("one"))
    expect(f.dispatch).toHaveBeenLastCalledWith(
      expect.objectContaining({ permission_level: "bypass" })
    )
    f.service.restrictWorkerPermissions(threadId, "ask-on-edit")
    await client.callTool(spawn("two"))
    expect(f.dispatch).toHaveBeenLastCalledWith(
      expect.objectContaining({ permission_level: "ask-on-edit" })
    )
  })

  it("gives workers scoped context tools without delegation or arbitrary thread reads", async () => {
    const f = await fixture()
    const job = f.service.spawn(
      f.session.threadId,
      "builder",
      "Use the plan",
      "worker"
    )
    const grant = f.service.grantContext({
      threadId: f.session.threadId,
      requestId: "grant",
      recipient: { kind: "member", memberId: "builder" },
      content: { kind: "plan", threadId: "source" },
    })
    const server = await f.harness.resolveServer(f.cwd, job.threadId)
    if (!server) throw new Error("Worker context server missing")
    const client = new Client({ name: "worker-context-test", version: "1" })
    cleanups.push(() => client.close())
    await client.connect(
      new StreamableHTTPClientTransport(new URL(server.url), {
        requestInit: { headers: server.headers },
      })
    )
    expect(
      (await client.listTools()).tools.map((tool) => tool.name).sort()
    ).toEqual(["context_inbox", "read_context", "share_context"])
    const inbox = await client.callTool({
      name: "context_inbox",
      arguments: {},
    })
    expect(inbox.structuredContent).toMatchObject({
      self: { kind: "member", memberId: "builder" },
      items: [{ id: grant.id }],
    })
    expect(JSON.stringify(inbox.structuredContent)).not.toContain(
      "Use the agreed plan."
    )
    const read = orchestratorContextSchema.parse(
      (
        await client.callTool({
          name: "read_context",
          arguments: { contextId: grant.id },
        })
      ).structuredContent
    )
    expect(read.body).toBe("Use the agreed plan.")
    expect(read.readBy).toHaveLength(1)
    expect(
      (
        await client.callTool({
          name: "share_context",
          arguments: {
            requestId: "steal",
            recipient: { kind: "team" },
            content: { kind: "thread", threadId: "unrelated" },
          },
        })
      ).isError
    ).toBe(true)
    expect(
      (
        await client.callTool({
          name: "spawn_task",
          arguments: {
            requestId: "forbidden",
            memberId: "builder",
            task: "Delegate",
          },
        })
      ).isError
    ).toBe(true)
    const forwarded = orchestratorContextSchema.parse(
      (
        await client.callTool({
          name: "share_context",
          arguments: {
            requestId: "forward",
            recipient: { kind: "main" },
            content: { kind: "forward", contextId: grant.id },
          },
        })
      ).structuredContent
    )
    expect(f.service.readContext(f.session.threadId, forwarded.id).body).toBe(
      read.body
    )
    expect(
      (await f.client.callTool({ name: "team_members", arguments: {} }))
        .structuredContent
    ).toMatchObject({ session: { context: [] } })
    await f.service.cancelTask(f.session.threadId, job.id)
    await expect(
      client.callTool({ name: "context_inbox", arguments: {} })
    ).rejects.toThrow()
  })
  it("runs real MCP discovery, delegation, result collection and cancellation with typed output", async () => {
    const f = await fixture()
    const tools = (await f.client.listTools()).tools
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      "available_models",
      "cancel_task",
      "context_inbox",
      "read_context",
      "share_context",
      "spawn_agent",
      "spawn_task",
      "task_status",
      "team_members",
      "wait_task",
    ])
    expect(tools.every((tool) => tool.outputSchema)).toBe(true)
    expect(
      (await f.client.callTool({ name: "available_models", arguments: {} }))
        .structuredContent
    ).toEqual({
      models: [
        {
          modelKey: "builder",
          name: "Builder",
          providerKind: "codex",
          providerInstanceId: "codex",
          modelId: "gpt-6-astra",
          reasoningEffort: null,
        },
      ],
    })
    const job = orchestratorJobSchema.parse(
      (
        await f.client.callTool({
          name: "spawn_agent",
          arguments: {
            modelKey: "builder",
            name: "Config engineer",
            role: "Own configuration and its tests",
            requestId: "one",
            task: "Update the config",
          },
        })
      ).structuredContent
    )
    expect(f.dispatch).toHaveBeenCalledOnce()
    expect(job).toMatchObject({
      name: "Config engineer",
      role: "Own configuration and its tests",
    })
    expect(await f.harness.resolveServer(f.cwd, job.threadId)).not.toBeNull()
    f.service.onEvent(
      providerRuntimeEventSchema.parse({
        type: "content.delta",
        eventId: "delta",
        threadId: job.threadId,
        at: Date.now(),
        streamKind: "assistant_text",
        delta: "Config updated. Tests pass.",
      })
    )
    f.service.onEvent(
      providerRuntimeEventSchema.parse({
        type: "turn.completed",
        eventId: "done",
        threadId: job.threadId,
        at: Date.now(),
        status: "completed",
      })
    )
    const result = orchestratorJobSchema.parse(
      (
        await f.client.callTool({
          name: "wait_task",
          arguments: { taskId: job.id },
        })
      ).structuredContent
    )
    expect(result).toMatchObject({
      status: "completed",
      output: "Config updated. Tests pass.",
    })
    const next = orchestratorJobSchema.parse(
      (
        await f.client.callTool({
          name: "spawn_agent",
          arguments: {
            modelKey: "builder",
            name: job.name,
            role: "Verify",
            requestId: "follow-up",
            task: "Check the resulting config",
          },
        })
      ).structuredContent
    )
    expect(next).toMatchObject({
      threadId: job.threadId,
      id: "follow-up",
      output: "",
    })
    expect(f.dispatch).toHaveBeenCalledTimes(2)
    expect(await f.harness.resolveServer(f.cwd, next.threadId)).not.toBeNull()
    expect(
      (
        await f.client.callTool({
          name: "spawn_task",
          arguments: { memberId: "unknown", requestId: "two", task: "Work" },
        })
      ).isError
    ).toBe(true)
    expect(
      (
        await f.client.callTool({
          name: "spawn_task",
          arguments: { memberId: "builder", requestId: "three", task: "" },
        })
      ).isError
    ).toBe(true)
  })

  it("denies forged credentials, browser origins, thread impersonation and revoked capabilities", async () => {
    const f = await fixture()
    const request = (headers: Record<string, string>) =>
      fetch(f.server.url, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      })
    expect((await request({})).status).toBe(403)
    expect(
      (await request({ Authorization: "Bearer forged.invalid" })).status
    ).toBe(403)
    expect(
      (await request({ ...f.server.headers, Origin: "http://attacker.test" }))
        .status
    ).toBe(403)
    const authorization = f.server.headers.Authorization
    const signature = authorization?.split(".").at(-1)
    const forgedScope = Buffer.from(
      JSON.stringify({ cwd: f.cwd, threadId: "another-thread" })
    ).toString("base64url")
    expect(
      (await request({ Authorization: `Bearer ${forgedScope}.${signature}` }))
        .status
    ).toBe(403)
    f.settings.orchestrator_enabled = false
    f.service.settingsChanged()
    expect((await request({ ...f.server.headers })).status).toBe(403)
    expect(await f.harness.resolveServer(f.cwd, f.session.threadId)).toBeNull()
  })
})
