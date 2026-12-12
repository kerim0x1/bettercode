import { describe, expect, it } from "vitest"
import { groupModelsByGeneration, modelGeneration } from "./model-generations"

const ids = (groups: ReturnType<typeof groupModelsByGeneration>) =>
  groups?.map((group) => [group.label, group.models.map((model) => model.id)])

describe("modelGeneration", () => {
  it("puts Claude point releases under their half-generation", () => {
    expect(modelGeneration("claude-opus-5-5")?.label).toBe("Claude 5.5")
    expect(modelGeneration("claude-fable-5-2")?.label).toBe("Claude 5")
    expect(modelGeneration("claude-opus-5")?.label).toBe("Claude 5")
    expect(modelGeneration("claude-haiku-4-5-20251001")?.label).toBe(
      "Claude 4.5"
    )
    expect(modelGeneration("claude-opus-4-8")?.label).toBe("Claude 4.5")
  })

  it("names GPT by its exact version", () => {
    expect(modelGeneration("gpt-6.2-sol")?.label).toBe("GPT-6.2")
    expect(modelGeneration("gpt-6-astra")?.label).toBe("GPT-6")
    expect(modelGeneration("gpt-5.6-luna")?.label).toBe("GPT-5.6")
    expect(modelGeneration("openai/gpt-5.5")?.label).toBe("GPT-5.5")
  })

  it("names Gemini by its exact version", () => {
    expect(modelGeneration("gemini-4-neon")?.label).toBe("Gemini 4")
    expect(modelGeneration("gemini-3.5-pro")?.label).toBe("Gemini 3.5")
  })

  it("has no generation for aliases and other makers", () => {
    expect(modelGeneration("default")).toBeNull()
    expect(modelGeneration("opus")).toBeNull()
    expect(modelGeneration("gemini-pro-orchestrator")).toBeNull()
    expect(modelGeneration("qwen/qwen3.8-max")).toBeNull()
  })
})

describe("groupModelsByGeneration", () => {
  it("orders Claude newest first, families in their usual order", () => {
    const models = [
      "default",
      "claude-opus-5-5",
      "claude-fable-5-2",
      "claude-sonnet-5-5",
      "claude-haiku-5-5",
      "claude-fable-5-1",
      "claude-haiku-4-5",
      "claude-sonnet-5",
      "claude-opus-5",
    ].map((id) => ({ id }))
    expect(ids(groupModelsByGeneration(models))).toEqual([
      [null, ["default"]],
      [
        "Claude 5.5",
        ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"],
      ],
      [
        "Claude 5",
        [
          "claude-fable-5-2",
          "claude-fable-5-1",
          "claude-opus-5",
          "claude-sonnet-5",
        ],
      ],
      ["Claude 4.5", ["claude-haiku-4-5"]],
    ])
  })

  it("keeps the catalog order inside a GPT generation", () => {
    const models = [
      "gpt-6-astra",
      "gpt-6.2-sol",
      "gpt-6.2-astra",
      "gpt-6.1-terra",
      "gpt-6-sol",
      "gpt-5.6-luna",
      "codex-mini-latest",
      "o4-mini",
    ].map((id) => ({ id }))
    expect(ids(groupModelsByGeneration(models))).toEqual([
      [null, ["codex-mini-latest"]],
      ["GPT-6.2", ["gpt-6.2-sol", "gpt-6.2-astra"]],
      ["GPT-6.1", ["gpt-6.1-terra"]],
      ["GPT-6", ["gpt-6-astra", "gpt-6-sol"]],
      ["GPT-5.6", ["gpt-5.6-luna"]],
      ["Other", ["o4-mini"]],
    ])
  })

  it("splits a mixed catalog by maker, with named variants together", () => {
    const models = [
      { id: "gemini-4-neon", name: "Gemini 4 Neon" },
      { id: "gemini-4-carbon", name: "Gemini 4 Carbon" },
      { id: "gemini-pro-orchestrator-neon", name: "Orchestrator (Neon)" },
      { id: "gemini-pro-orchestrator", name: "Orchestrator (Carbon)" },
      { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" },
      { id: "claude-opus-5-5", name: "Claude Opus 5.5" },
    ]
    expect(ids(groupModelsByGeneration(models))).toEqual([
      ["Gemini 4", ["gemini-4-neon", "gemini-4-carbon"]],
      [
        "Orchestrator",
        ["gemini-pro-orchestrator-neon", "gemini-pro-orchestrator"],
      ],
      ["Claude 5.5", ["claude-opus-5-5", "claude-sonnet-5-5"]],
    ])
  })

  it("leaves a catalog with one generation to another grouping", () => {
    expect(
      groupModelsByGeneration([{ id: "gpt-6-sol" }, { id: "gpt-6-luna" }])
    ).toBeNull()
    expect(groupModelsByGeneration([{ id: "qwen/qwen3.8-max" }])).toBeNull()
  })
})
