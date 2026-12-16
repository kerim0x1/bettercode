import { beforeEach, describe, expect, it, vi } from "vitest"
import { settingsSchema } from "@betterc0de/schema"
import { ChatLlmHelpers, resolveCommitMessageModelSelections } from "./chat"
import { classifyCommitGenerationError } from "./commit-message-generation"
import type { NativeTextGenerator } from "./native-text-generation"
import { HttpError } from "../errors"
import { logger } from "../observability/logger"

/** The backend's native text generations: a fake the tests drive. */
const runNativeTextGeneration = vi.fn<NativeTextGenerator["run"]>()
const nativeTextGeneration = { run: runNativeTextGeneration }
vi.mock("../auth/keyResolution", () => ({
  resolveAnthropicKey: () => null,
  resolveOpenAiKey: () => null,
}))

beforeEach(() => vi.resetAllMocks())

const input = {
  branch: "main",
  stagedSummary: "- apps/shell/browser-preview-preload.cjs",
  stagedPatch: "diff --git a/preview.js b/preview.js\n+keepSelectionAligned()",
  includeBranch: false,
}

describe("commit generation service", () => {
  it("uses low-effort CLI models even with an outdated stored helper model", () => {
    expect(
      resolveCommitMessageModelSelections(
        settingsSchema.parse({
          text_generation_model_selection: {
            instanceId: "codex",
            model: "gpt-5.4-mini",
          },
          providers: { codex: { enabled: true }, claude: { enabled: true } },
        })
      )
    ).toEqual([
      {
        instanceId: "codex",
        model: "gpt-5.6-luna",
        options: [{ id: "reasoningEffort", value: "low" }],
      },
      {
        instanceId: "claude",
        model: "claude-sonnet-5",
        options: [{ id: "effort", value: "low" }],
      },
    ])
  })

  it("keeps a custom CLI account and replaces expensive chat settings", () => {
    const candidates = resolveCommitMessageModelSelections(
      settingsSchema.parse({
        provider_instances: {
          "claude-work": { driver: "claude", enabled: true },
        },
      }),
      {
        instanceId: "claude-work",
        model: "claude-opus-4-7",
        options: [{ id: "effort", value: "max" }],
      }
    )
    expect(candidates[0]).toEqual({
      instanceId: "claude-work",
      model: "claude-sonnet-5",
      options: [{ id: "effort", value: "low" }],
    })
  })

  it("uses the configured commit-message models", () => {
    expect(
      resolveCommitMessageModelSelections(
        settingsSchema.parse({
          providers: { codex: { enabled: true }, claude: { enabled: true } },
          commit_message_codex_model: " gpt-5.7-mini ",
          commit_message_claude_model: "claude-haiku-5-20261001",
        })
      ).map((selection) => selection.model)
    ).toEqual(["gpt-5.7-mini", "claude-haiku-5-20261001"])
  })

  it("restores the defaults for blank models and ignores a model of the other CLI", () => {
    const settings = settingsSchema.parse({
      providers: { codex: { enabled: true }, claude: { enabled: true } },
      commit_message_codex_model: "   ",
      commit_message_claude_model: null,
    })
    expect(settings.commit_message_codex_model).toBe("gpt-5.6-luna")
    expect(settings.commit_message_claude_model).toBe("claude-sonnet-5")
    expect(
      resolveCommitMessageModelSelections({
        ...settings,
        commit_message_codex_model: "claude-sonnet-5",
        commit_message_claude_model: "gpt-5.6-luna",
      }).map((selection) => selection.model)
    ).toEqual(["gpt-5.6-luna", "claude-sonnet-5"])
  })

  it("honors current live CLI models from desktop including Haiku without adaptive effort and ACP CLIs", () => {
    const settings = settingsSchema.parse({
      providers: {
        codex: { enabled: true },
        claude: { enabled: true },
        antigravity: { enabled: true },
        cursor: { enabled: true },
        "grok-cli": { enabled: true },
      },
    })

    expect(
      resolveCommitMessageModelSelections(settings, {
        instanceId: "codex",
        model: "gpt-6-luna",
      })[0]
    ).toEqual({
      instanceId: "codex",
      model: "gpt-6-luna",
      options: [{ id: "reasoningEffort", value: "low" }],
    })

    expect(
      resolveCommitMessageModelSelections(settings, {
        instanceId: "claude",
        model: "claude-haiku-5-5",
      })[0]
    ).toEqual({
      instanceId: "claude",
      model: "claude-haiku-5-5",
    })

    expect(
      resolveCommitMessageModelSelections(settings, {
        instanceId: "antigravity",
        model: "gemini-3.8-flash",
        options: [{ id: "reasoning", value: "xhigh" }],
      })[0]
    ).toEqual({
      instanceId: "antigravity",
      model: "gemini-3.8-flash",
      options: [{ id: "reasoning", value: "low" }],
    })

    expect(
      resolveCommitMessageModelSelections(settings, {
        instanceId: "grok-cli",
        model: "grok-5",
      })[0]
    ).toEqual({
      instanceId: "grok-cli",
      model: "grok-5",
    })

    expect(
      resolveCommitMessageModelSelections(settings, {
        instanceId: "cursor",
        model: "composer-2",
      })[0]
    ).toEqual({
      instanceId: "cursor",
      model: "composer-2",
    })
  })

  it("maps an explicit Claude Terminal selection to the direct Claude CLI", () => {
    const settings = settingsSchema.parse({
      providers: {
        codex: { enabled: true },
        claude: { enabled: true },
        "claude-terminal": { enabled: true },
      },
    })
    expect(
      resolveCommitMessageModelSelections(settings, {
        instanceId: "claude-terminal",
        model: "claude-sonnet-5-5",
      })[0]
    ).toEqual({
      instanceId: "claude",
      model: "claude-sonnet-5-5",
      options: [{ id: "effort", value: "low" }],
    })
  })

  it.each([
    null,
    '{"subject":"Update files","body":""}',
    new Error("Codex unavailable"),
  ])("tries Claude when Codex returns %s", async (firstResult) => {
    const run = vi.mocked(runNativeTextGeneration)
    if (firstResult instanceof Error) run.mockRejectedValueOnce(firstResult)
    else run.mockResolvedValueOnce(firstResult)
    const message = {
      subject: "Keep selections aligned",
      body: "- Update the selection overlay",
    }
    run.mockResolvedValueOnce(JSON.stringify(message))
    const helpers = new ChatLlmHelpers({
      nativeTextGeneration,
      settings: () =>
        settingsSchema.parse({
          providers: { codex: { enabled: true }, claude: { enabled: true } },
          text_generation_model_selection: {
            instanceId: "betterc0de",
            model: "openai/gpt-5",
          },
        }),
    })
    await expect(helpers.generateCommitMessage(input)).resolves.toEqual(message)
    expect(run.mock.calls.map(([args]) => args.modelSelection?.model)).toEqual([
      "gpt-5.6-luna",
      "claude-sonnet-5",
    ])
    expect(run.mock.calls[0][0].timeoutMs).toBeLessThanOrEqual(90_000)
  })

  it("falls back to current models on the same CLI when the default model is rejected", async () => {
    const message = {
      subject: "Update CLI commit fallback",
      body: "- Retry with a current Codex model when the default slug is unavailable",
    }
    const run = vi.mocked(runNativeTextGeneration)
    run
      .mockRejectedValueOnce(
        new Error("Codex CLI command failed: model_not_found: gpt-5.6-luna")
      )
      .mockResolvedValueOnce(JSON.stringify(message))

    const helpers = new ChatLlmHelpers({
      nativeTextGeneration,
      settings: () =>
        settingsSchema.parse({
          providers: { codex: { enabled: true }, claude: { enabled: false } },
        }),
    })

    await expect(helpers.generateCommitMessage(input)).resolves.toEqual(message)
    expect(run.mock.calls.map(([args]) => args.modelSelection?.model)).toEqual([
      "gpt-5.6-luna",
      "gpt-6-luna",
    ])
  })

  it("retries without effort options when a Claude CLI rejects --effort", async () => {
    const message = {
      subject: "Handle older Claude CLI flags",
      body: "- Retry without --effort when unsupported",
    }
    const run = vi.mocked(runNativeTextGeneration)
    run
      .mockRejectedValueOnce(
        new Error("Claude CLI command failed: error: unknown option '--effort'")
      )
      .mockResolvedValueOnce(JSON.stringify(message))

    const helpers = new ChatLlmHelpers({
      nativeTextGeneration,
      settings: () =>
        settingsSchema.parse({
          providers: { codex: { enabled: false }, claude: { enabled: true } },
        }),
    })

    await expect(helpers.generateCommitMessage(input)).resolves.toEqual(message)
    expect(run.mock.calls[0][0].modelSelection).toEqual({
      instanceId: "claude",
      model: "claude-sonnet-5",
      options: [{ id: "effort", value: "low" }],
    })
    expect(run.mock.calls[1][0].modelSelection).toEqual({
      instanceId: "claude",
      model: "claude-sonnet-5",
    })
  })

  it("runs Antigravity CLI when Codex and Claude are disabled", async () => {
    const message = {
      subject: "Support Antigravity commit generation",
      body: "- Route commit generation through Antigravity CLI",
    }
    const run = vi.mocked(runNativeTextGeneration)
    run.mockResolvedValueOnce(JSON.stringify(message))

    const helpers = new ChatLlmHelpers({
      nativeTextGeneration,
      settings: () =>
        settingsSchema.parse({
          providers: {
            codex: { enabled: false },
            claude: { enabled: false },
            antigravity: { enabled: true },
          },
        }),
    })

    await expect(
      helpers.generateCommitMessage({
        ...input,
        modelSelection: {
          instanceId: "antigravity",
          model: "gemini-3.8-flash",
        },
      })
    ).resolves.toEqual(message)
    expect(run.mock.calls[0][0].modelSelection).toEqual({
      instanceId: "antigravity",
      model: "gemini-3.8-flash",
    })
  })

  it("reports disabled CLIs without attempting an API-key provider", async () => {
    const helpers = new ChatLlmHelpers({
      nativeTextGeneration,
      settings: () =>
        settingsSchema.parse({
          providers: {
            codex: { enabled: false },
            claude: { enabled: false },
            betterc0de: { enabled: true },
          },
        }),
    })
    await expect(helpers.generateCommitMessage(input)).rejects.toMatchObject({
      code: "commit_generation_unavailable",
      message: expect.stringContaining("Enable Codex CLI or Claude CLI"),
    })
    expect(runNativeTextGeneration).not.toHaveBeenCalled()
  })

  it("returns actionable, redacted diagnostics without leaking secrets to logs or clients", async () => {
    const warnSpy = vi.spyOn(logger, "warn").mockImplementation(() => {})
    const secret = "sk-proj-supersecretvalue1234567890"
    const run = vi.mocked(runNativeTextGeneration)
    run
      .mockRejectedValueOnce(
        new Error(
          `Codex CLI command failed: 401 unauthorized with Bearer ${secret}`
        )
      )
      .mockRejectedValueOnce(new Error("Claude CLI request timed out"))

    const helpers = new ChatLlmHelpers({
      nativeTextGeneration,
      settings: () =>
        settingsSchema.parse({
          providers: { codex: { enabled: true }, claude: { enabled: true } },
        }),
    })

    try {
      await expect(helpers.generateCommitMessage(input)).rejects.toMatchObject({
        statusCode: 422,
        code: "commit_generation_unavailable",
        message: expect.stringContaining(
          "Codex CLI is not signed in; Claude CLI timed out"
        ),
      })
      const rejection = await helpers
        .generateCommitMessage(input)
        .catch((err: unknown) => err)
      expect(String((rejection as Error).message)).not.toContain(secret)
      expect(JSON.stringify(warnSpy.mock.calls)).not.toContain(secret)
      expect(JSON.stringify(warnSpy.mock.calls)).not.toContain("Bearer")
      expect(warnSpy).toHaveBeenCalledWith(
        expect.objectContaining({ failureKind: "auth" }),
        expect.any(String)
      )
    } finally {
      warnSpy.mockRestore()
    }
  })

  it("stops immediately when native text generation is shutting down", async () => {
    const shutdownErr = Object.assign(
      new Error("Native text generation is shutting down."),
      { code: "NATIVE_TEXT_GENERATION_SHUTDOWN" }
    )
    vi.mocked(runNativeTextGeneration).mockRejectedValue(shutdownErr)
    const helpers = new ChatLlmHelpers({
      nativeTextGeneration,
      settings: () =>
        settingsSchema.parse({
          providers: { codex: { enabled: true }, claude: { enabled: true } },
        }),
    })

    await expect(helpers.generateCommitMessage(input)).rejects.toMatchObject({
      statusCode: 503,
      code: "commit_generation_unavailable",
    })
    expect(runNativeTextGeneration).toHaveBeenCalledTimes(1)
  })

  it("returns an actionable failure instead of the first filename when the provider fails", async () => {
    vi.mocked(runNativeTextGeneration).mockRejectedValue(
      new Error("Provider unavailable")
    )
    const helpers = new ChatLlmHelpers({
      nativeTextGeneration,
      settings: () => settingsSchema.parse({}),
    })
    await expect(helpers.generateCommitMessage(input)).rejects.toMatchObject({
      statusCode: 422,
      code: "commit_generation_unavailable",
    })
  })

  it("returns a subject and detailed body from the configured provider", async () => {
    const message = {
      subject: "Keep browser selections aligned",
      body: "- Reposition the selection overlay when scrolling\n- Preserve element details while inspecting",
    }
    vi.mocked(runNativeTextGeneration).mockResolvedValue(
      JSON.stringify(message)
    )
    const helpers = new ChatLlmHelpers({
      nativeTextGeneration,
      settings: () => settingsSchema.parse({}),
    })
    await expect(helpers.generateCommitMessage(input)).resolves.toEqual(message)
    expect(
      vi.mocked(runNativeTextGeneration).mock.calls[0][0].prompt
    ).toContain("Always include a non-empty body")
  })

  it("rejects an empty generated body as a public error", async () => {
    vi.mocked(runNativeTextGeneration).mockResolvedValue(
      '{"subject":"Update files","body":""}'
    )
    const helpers = new ChatLlmHelpers({
      nativeTextGeneration,
      settings: () => settingsSchema.parse({}),
    })
    await expect(helpers.generateCommitMessage(input)).rejects.toMatchObject({
      statusCode: 422,
      code: "commit_generation_invalid",
    })
    await expect(helpers.generateCommitMessage(input)).rejects.toBeInstanceOf(
      HttpError
    )
  })

  it("classifies CLI failure causes accurately", () => {
    expect(
      classifyCommitGenerationError(
        Object.assign(new Error("spawn codex ENOENT"), { code: "ENOENT" })
      )
    ).toBe("not_installed")
    expect(
      classifyCommitGenerationError(new Error("429 Too Many Requests"))
    ).toBe("rate_limit")
    expect(
      classifyCommitGenerationError(
        new Error("The model gpt-5.6-luna does not exist")
      )
    ).toBe("model_unsupported")
    expect(
      classifyCommitGenerationError(
        new Error("Unsupported reasoning effort 'low'")
      )
    ).toBe("option_unsupported")
  })
})
