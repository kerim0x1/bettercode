import { describe, expect, it, vi } from "vitest"
import type { AcpExtensionContext } from "../acp/AcpAdapterBase"
import type { AcpRuntime } from "../acp/AcpRuntimeBase"
import type { ProviderRuntimeEvent, TurnId } from "../contracts"
import { registerCursorExtensions } from "./CursorAcpExtensions"

const SCOPE = {
  id: "scope",
  prompt: "Scope?",
  options: [
    { id: "opt-file", label: "This file" },
    { id: "opt-workspace", label: "Workspace" },
  ],
}

function fixture() {
  const handlers = new Map<string, (params: unknown) => Promise<unknown>>()
  const events: ProviderRuntimeEvent[] = []
  let active = true
  let turnId = "initial-turn" as TurnId
  const ctx: AcpExtensionContext = {
    threadKey: "thread",
    pendingUserInputs: new Map(),
    isActive: () => active,
    activeTurnId: () => turnId,
    eventBase: () => ({
      threadId: "thread",
      provider: "cursor",
      providerKind: "cursor",
      providerInstanceId: "cursor",
      eventId: "event",
      at: Date.now(),
    }),
    emitEvent: (event) => events.push(event),
    logNative: vi.fn(),
    emitPlanUpdate: vi.fn(),
  }
  registerCursorExtensions(
    {
      onExtRequest: (
        method: string,
        handler: (params: unknown) => Promise<unknown>
      ) => handlers.set(method, handler),
      onExtNotification: vi.fn(),
    } as unknown as AcpRuntime,
    ctx
  )
  return {
    ctx,
    events,
    ask: (questions: unknown = [SCOPE]) =>
      handlers.get("cursor/ask_question")!({ questions }),
    createPlan: () => handlers.get("cursor/create_plan")!({ plan: "# Plan" }),
    answer: (answers: Record<string, unknown>) => {
      for (const pending of ctx.pendingUserInputs.values())
        pending.resolve(answers)
    },
    stop: () => {
      active = false
    },
    nextTurn: () => {
      turnId = "later-turn" as TurnId
    },
  }
}

describe("Cursor question lifecycle", () => {
  it("registers the waiter before an immediate response and retains the initiating turn", async () => {
    const f = fixture()
    f.ctx.emitEvent = (event) => {
      f.events.push(event)
      if (event.type === "user-input.requested") {
        const pending = f.ctx.pendingUserInputs.get(event.requestId!)
        expect(pending).toBeDefined()
        f.nextTurn()
        pending!.resolve({ scope: "Workspace" })
      }
    }
    await expect(f.ask()).resolves.toEqual({
      outcome: {
        outcome: "answered",
        answers: [
          { questionId: "scope", selectedOptionIds: ["opt-workspace"] },
        ],
      },
    })
    expect(f.events.at(-1)).toMatchObject({
      type: "user-input.resolved",
      turnId: "initial-turn",
    })
    expect(f.ctx.pendingUserInputs.size).toBe(0)
  })

  it("does not publish a resolution after the session stops", async () => {
    const f = fixture()
    const answer = f.ask()
    f.stop()
    for (const pending of f.ctx.pendingUserInputs.values()) pending.resolve({})
    await expect(answer).resolves.toEqual({
      outcome: { outcome: "cancelled" },
    })
    expect(f.events.map((event) => event.type)).toEqual([
      "user-input.requested",
    ])
  })

  it("clears a waiter if publishing the request fails", async () => {
    const f = fixture()
    f.ctx.emitEvent = () => {
      throw new Error("subscriber failed")
    }
    await expect(f.ask()).rejects.toThrow("subscriber failed")
    expect(f.ctx.pendingUserInputs.size).toBe(0)
  })
})

// The reply shapes are the ones Cursor's ACP client reads (cursor-agent
// 2026.09.26). Anything else makes it ask again through a permission request.
describe("Cursor replies", () => {
  it("returns every chosen option id of several questions", async () => {
    const f = fixture()
    const reply = f.ask([
      SCOPE,
      {
        id: "checks",
        prompt: "Checks?",
        allowMultiple: true,
        options: [
          { id: "1", label: "Lint" },
          { id: "2", label: "Types" },
          { id: "3", label: "Tests" },
        ],
      },
    ])
    f.answer({ scope: "This file", checks: ["Lint", "Tests"] })
    await expect(reply).resolves.toEqual({
      outcome: {
        outcome: "answered",
        answers: [
          { questionId: "scope", selectedOptionIds: ["opt-file"] },
          { questionId: "checks", selectedOptionIds: ["1", "3"] },
        ],
      },
    })
  })

  it("passes a typed answer on as the reason, because Cursor has no field for it", async () => {
    const f = fixture()
    const reply = f.ask([
      SCOPE,
      { id: "name", prompt: "Name?", options: [{ id: "1", label: "Default" }] },
    ])
    f.answer({ scope: "Workspace", name: "billing-api" })
    await expect(reply).resolves.toEqual({
      outcome: {
        outcome: "skipped",
        reason:
          "The user answered in their own words. Scope? Workspace; Name? billing-api",
      },
    })
  })

  it("reports a dismissed question as cancelled and settles it", async () => {
    const f = fixture()
    const reply = f.ask()
    f.answer({})
    await expect(reply).resolves.toEqual({ outcome: { outcome: "cancelled" } })
    expect(f.events.at(-1)?.type).toBe("user-input.resolved")
  })

  it("accepts a plan in the shape Cursor reads", async () => {
    const f = fixture()
    await expect(f.createPlan()).resolves.toEqual({
      outcome: { outcome: "accepted" },
    })
  })
})
