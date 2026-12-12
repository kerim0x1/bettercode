import { describe, expect, it } from "vitest"
import type { AcpStarted } from "../acp/AcpRuntimeBase"
import {
  buildAntigravityAcpSpawnInput,
  buildAntigravityDiscoveredModels,
} from "./AntigravityAcpSupport"

describe("AntigravityAcpSupport", () => {
  it("builds `agy acp` spawn input", () => {
    expect(
      buildAntigravityAcpSpawnInput(
        { binaryPath: "/usr/local/bin/agy" },
        "/repo"
      )
    ).toEqual({
      command: "/usr/local/bin/agy",
      args: ["acp"],
      cwd: "/repo",
    })
  })

  it("derives per-model Thinking Level capabilities from configOptions and session model variants", () => {
    const started: AcpStarted = {
      sessionId: "sess-1",
      resumed: false,
      initializeResult: { protocolVersion: 1 },
      configOptions: [
        {
          id: "model",
          name: "Model",
          category: "model",
          type: "select",
          currentValue: "gemini-4-neon",
          options: [
            { value: "gemini-4-neon", name: "Gemini 4 Neon" },
            { value: "claude-opus-5-5", name: "Claude Opus 5.5" },
            {
              value: "gemini-pro-orchestrator-neon",
              name: "Orchestrator (Neon)",
            },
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
      ],
      sessionSetupResult: {
        sessionId: "sess-1",
        models: {
          currentModelId: "gemini-4-neon-high",
          availableModels: [
            { modelId: "gemini-4-neon-low", name: "Gemini 4 Neon (Low)" },
            { modelId: "gemini-4-neon-medium", name: "Gemini 4 Neon (Medium)" },
            { modelId: "gemini-4-neon-high", name: "Gemini 4 Neon (High)" },
            { modelId: "gemini-4-neon-xhigh", name: "Gemini 4 Neon (XHigh)" },
            {
              modelId: "gemini-pro-orchestrator-neon",
              name: "Orchestrator (Neon)",
            },
            { modelId: "claude-opus-5-5-low", name: "Claude Opus 5.5 (Low)" },
            {
              modelId: "claude-opus-5-5-medium",
              name: "Claude Opus 5.5 (Medium)",
            },
            { modelId: "claude-opus-5-5-high", name: "Claude Opus 5.5 (High)" },
          ],
        },
      },
    }

    const models = buildAntigravityDiscoveredModels(started)
    expect(models.map((m) => m.slug)).toEqual([
      "gemini-4-neon",
      "claude-opus-5-5",
      "gemini-pro-orchestrator-neon",
    ])

    const neon = models.find((m) => m.slug === "gemini-4-neon")!
    expect(neon.capabilities?.optionDescriptors?.[0]).toMatchObject({
      id: "reasoning",
      label: "Thinking Level",
      type: "select",
      currentValue: "high",
    })
    const neonOptionIds =
      neon.capabilities?.optionDescriptors?.[0]?.type === "select"
        ? neon.capabilities.optionDescriptors[0].options.map((o) => o.id)
        : []
    expect(neonOptionIds).toEqual(["low", "medium", "high", "xhigh"])

    const opus = models.find((m) => m.slug === "claude-opus-5-5")!
    const opusOptionIds =
      opus.capabilities?.optionDescriptors?.[0]?.type === "select"
        ? opus.capabilities.optionDescriptors[0].options.map((o) => o.id)
        : []
    expect(opusOptionIds).toEqual(["low", "medium", "high"])

    const orch = models.find((m) => m.slug === "gemini-pro-orchestrator-neon")!
    expect(orch.capabilities?.optionDescriptors ?? []).toEqual([])
  })
})
