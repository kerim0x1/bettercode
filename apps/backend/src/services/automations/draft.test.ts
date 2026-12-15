import { settingsSchema } from "@betterc0de/schema"
import { describe, expect, it, vi } from "vitest"
import { ChatLlmHelpers } from "../chat"
import {
  automationDraftOutputSchema,
  buildAutomationDraftPrompt,
  parseAutomationDraft,
} from "./draft"

const now = new Date(2026, 11, 14, 11, 45)
const task = {
  name: "Review changes",
  prompt: "Summarize yesterday's changes.",
}
const daily = {
  ...task,
  trigger: {
    type: "schedule",
    schedule: { kind: "daily", time: "09:00", weekdays: [1, 2, 3, 4, 5] },
  },
}

describe("automation drafting", () => {
  it("uses the configured model for a single structured request, without a workspace", async () => {
    const run = vi.fn(async () => JSON.stringify(daily))
    const helper = new ChatLlmHelpers({
      settings: () =>
        settingsSchema.parse({
          textGenerationModelSelection: {
            instanceId: "codex",
            model: "test-model",
          },
        }),
      nativeTextGeneration: { run },
    })
    await expect(
      helper.generateAutomationDraft("Werktags um neun")
    ).resolves.toEqual(daily)
    expect(run).toHaveBeenCalledWith(
      expect.objectContaining({
        cwd: null,
        schemaName: "automationDraft",
        prompt: expect.stringContaining("Werktags um neun"),
        modelSelection: expect.objectContaining({
          instanceId: "codex",
          model: "test-model",
        }),
      })
    )
    expect(automationDraftOutputSchema()).toMatchObject({
      additionalProperties: false,
      required: ["name", "prompt", "trigger"],
      properties: { trigger: { anyOf: expect.any(Array) } },
    })
    expect(JSON.stringify(automationDraftOutputSchema())).not.toContain("oneOf")
  })

  it("limits the text sent and omits attachments, tools and failed sends", () => {
    const prompt = buildAutomationDraftPrompt(
      "Daily report",
      [
        { role: "user", content: "too old" },
        ...Array.from({ length: 4 }, () => ({
          role: "assistant",
          content: "x".repeat(9000),
        })),
        { role: "user", content: "CI", attachments: ["secret"] },
        { role: "assistant", content: "Tests", toolCalls: ["secret"] },
        { role: "user", content: "secret", dispatchStatus: "failed" },
        { role: "tool", content: "secret" },
      ],
      now
    )
    expect(prompt).toContain("2026-12-14T11:45")
    expect(prompt).not.toContain("too old")
    const { priorChat, request } = JSON.parse(prompt.split("\n").at(-1)!)
    expect(JSON.stringify(priorChat)).not.toContain("secret")
    expect(priorChat.slice(-2)).toEqual([
      { role: "user", content: "CI" },
      { role: "assistant", content: "Tests" },
    ])
    expect(
      priorChat.map((turn: { content: string }) => turn.content).join("")
    ).toHaveLength(12000)
    expect(request).toBe("Daily report")
    expect(buildAutomationDraftPrompt("No chat")).not.toContain('"priorChat":')
  })

  it("masks recognizable credentials in the description and selected chat", () => {
    const prompt = buildAutomationDraftPrompt("Check API_KEY=private-key", [
      { role: "user", content: "Authorization: Bearer private-token" },
    ])
    expect(prompt).not.toContain("private-key")
    expect(prompt).not.toContain("private-token")
    expect(prompt).toContain("[REDACTED]")
  })

  it("reports missing context and does not retry a selected chat with a fallback model", async () => {
    const run = vi.fn(async () => {
      throw new Error("provider details")
    })
    const helper = new ChatLlmHelpers({
      settings: () => settingsSchema.parse({}),
      nativeTextGeneration: { run },
    })
    await expect(
      helper.generateAutomationDraft("Test", [])
    ).rejects.toMatchObject({ code: "automation_context_empty" })
    expect(run).not.toHaveBeenCalled()
    await expect(
      helper.generateAutomationDraft("Test", [
        { role: "user", content: "Example" },
      ])
    ).rejects.toMatchObject({ code: "automation_draft_unavailable" })
    expect(run).toHaveBeenCalledTimes(1)
  })

  it("interprets future one-off times in the host's local timezone and handles fenced JSON", () => {
    const value = {
      ...task,
      trigger: {
        type: "schedule",
        schedule: { kind: "once", at: "2027-07-14T09:30" },
      },
    }
    expect(
      parseAutomationDraft("```json\n" + JSON.stringify(value) + "\n```", now)
    ).toMatchObject({
      trigger: { schedule: { at: new Date(2027, 6, 14, 9, 30).toISOString() } },
    })
    const webhook = {
      ...task,
      trigger: { type: "webhook", verifyGithubSignature: true },
    }
    expect(parseAutomationDraft(JSON.stringify(webhook))).toEqual(webhook)
  })

  it.each([
    { ...daily, permissionLevel: "bypass" },
    { ...daily, projectPath: "/elsewhere" },
    { ...daily, webhookSecret: "malicious" },
    ...[
      { kind: "once", at: "2026-12-14T10:00" },
      { kind: "once", at: "2027-02-31T12:00" },
      { kind: "interval", every: 1, unit: "minutes" },
      { kind: "cron", expression: "oops" },
    ].map((schedule) => ({ ...task, trigger: { type: "schedule", schedule } })),
    {},
  ])("rejects unsafe or invalid output %#", (value) => {
    expect(() => parseAutomationDraft(JSON.stringify(value), now)).toThrow(
      /invalid draft/
    )
  })
})
