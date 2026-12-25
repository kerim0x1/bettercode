import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import { ApiKeyPool } from "../../auth/apiKeyPool"
import { defaultSettings } from "../../settings/schema"
import { ApiModelCatalog, isOpenAiChatModel } from "./apiModelCatalog"
import { ClaudeApiAdapter } from "./claudeApi"
import { makeOpenAiAdapter } from "./factories"

const directories: string[] = []
afterEach(() => {
  for (const directory of directories.splice(0))
    fs.rmSync(directory, { recursive: true, force: true })
})

function temporaryDirectory(): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "betterc0de-models-"))
  directories.push(directory)
  return directory
}

function response(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json" },
  })
}

describe("API model catalogs", () => {
  it("propagates authenticated discovery failures to managed callers even alongside a legacy caller", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            error: {
              code: "credit_balance_exhausted",
              message: "Account credits exhausted",
            },
          }),
          { status: 429, headers: { "Retry-After": "120" } }
        )
    )
    const catalog = new ApiModelCatalog(
      undefined,
      fetchMock as unknown as typeof fetch
    )
    const legacy = catalog.list("openai", "synthetic-account")
    const strict = catalog.list("openai", "synthetic-account", false, true)
    await expect(strict).rejects.toMatchObject({
      status: 429,
      error: { error: { code: "credit_balance_exhausted" } },
    })
    await expect(legacy).resolves.toEqual([])
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await expect(
      catalog.list("openai", "synthetic-account", false, true)
    ).rejects.toMatchObject({ status: 429 })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it("bounds and cancels oversized failed discovery responses", async () => {
    const cancel = vi.fn()
    const fetchMock = vi.fn(
      async () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode("x".repeat(16_384)))
            },
            cancel,
          }),
          { status: 401 }
        )
    )
    const catalog = new ApiModelCatalog(
      undefined,
      fetchMock as unknown as typeof fetch
    )
    await expect(
      catalog.list("openai", "synthetic-account", false, true)
    ).rejects.toMatchObject({ status: 401 })
    expect(cancel).toHaveBeenCalledOnce()
  })

  it("filters unsuitable OpenAI models while accepting new GPT and o chat models", async () => {
    const fetchMock = vi.fn(async () =>
      response({
        data: [
          { id: "gpt-5.6-sol" },
          { id: "gpt-7" },
          { id: "o6" },
          { id: "chatgpt-7" },
          { id: "gpt-image-2" },
          { id: "gpt-5.6-audio" },
          { id: "gpt-5.6-realtime" },
          { id: "text-embedding-3-large" },
        ],
      })
    )
    const models = await new ApiModelCatalog(
      undefined,
      fetchMock as unknown as typeof fetch
    ).list("openai", "account-a")
    expect(models.map((model) => model.slug)).toEqual([
      "o6",
      "gpt-7",
      "gpt-5.6-sol",
      "chatgpt-7",
    ])
    expect(
      models.find((model) => model.slug === "gpt-5.6-sol")?.capabilities
    ).toMatchObject({ optionDescriptors: [{ currentValue: "medium" }] })
    expect(isOpenAiChatModel("gpt-7-mini")).toBe(true)
    expect(isOpenAiChatModel("gpt-7-audio")).toBe(false)
    expect(isOpenAiChatModel("chatgpt-7")).toBe(true)
  })

  it("keeps accounts separate, deduplicates requests, and restores a successful snapshot after restart", async () => {
    const directory = temporaryDirectory()
    const fetchMock = vi.fn(async (_url: string, options: RequestInit) =>
      response({
        data: [
          {
            id:
              options.headers &&
              (options.headers as Record<string, string>).Authorization ===
                "Bearer first"
                ? "gpt-7"
                : "gpt-8",
          },
        ],
      })
    )
    const catalog = new ApiModelCatalog(
      directory,
      fetchMock as unknown as typeof fetch
    )
    const [first, duplicate] = await Promise.all([
      catalog.list("openai", "first"),
      catalog.list("openai", "first"),
    ])
    expect(first).toEqual(duplicate)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect((await catalog.list("openai", "second"))[0]?.slug).toBe("gpt-8")
    const failed = new ApiModelCatalog(
      directory,
      vi.fn(async () => {
        throw new Error("offline")
      }) as unknown as typeof fetch
    )
    expect((await failed.list("openai", "first"))[0]?.slug).toBe("gpt-7")
    expect(await failed.list("openai", "never-seen")).toEqual([])
    const persisted = fs
      .readdirSync(directory)
      .map((file) => fs.readFileSync(path.join(directory, file), "utf8"))
      .join(" ")
    expect(persisted).not.toContain("first")
    expect(persisted).not.toContain("second")
  })

  describe.each(["openai", "anthropic"] as const)(
    "%s adapter with a key pool",
    (provider) => {
      const id = provider === "openai" ? "gpt-7" : "claude-opus-5-5"

      function setup() {
        const settings = defaultSettings()
        const key = {
          id: "primary",
          label: "Primary",
          enabled: true,
          api_key: "synthetic-primary",
        }
        settings.providers[provider] = {
          enabled: true,
          custom_models: [],
          hidden_models: [],
          api_keys: [key],
        }
        const directory = temporaryDirectory()
        // A new pool and catalog, like after a restart of the app.
        const start = (answer: () => Promise<Response>) => {
          const pool = new ApiKeyPool({
            get: () => settings,
            getPublic: () => ({}),
            update: () => settings,
          })
          const catalog = new ApiModelCatalog(
            directory,
            vi.fn(answer) as unknown as typeof fetch
          )
          const adapter =
            provider === "openai"
              ? makeOpenAiAdapter(null, {}, catalog, pool)
              : new ClaudeApiAdapter(null, {}, catalog, pool)
          return async () =>
            (await adapter.discoverModels!(true)).map((model) => model.slug)
        }
        return { key, start }
      }
      const online = async () => response({ data: [{ id }], has_more: false })

      it("offers the saved models while the provider cannot be reached", async () => {
        const { start } = setup()
        expect(await start(online)()).toEqual([id])
        const offline = start(async () => {
          throw new TypeError("fetch failed")
        })
        expect(await offline()).toEqual([id])
        // The key is in its pause now.
        expect(await offline()).toEqual([id])
      })

      it("offers no saved models for a refused or disabled key", async () => {
        const { key, start } = setup()
        expect(await start(online)()).toEqual([id])
        const refused = start(async () => new Response("{}", { status: 401 }))
        expect(await refused()).toEqual([])
        key.enabled = false
        expect(await start(online)()).toEqual([])
      })
    }
  )

  it("uses the full xAI language catalog and exposes its reasoning ladder", async () => {
    const fetchMock = vi.fn(async (_url: string) =>
      response({
        models: [
          {
            id: "grok-4.7",
            context_length: 500_000,
            output_modalities: ["text"],
            capabilities: {
              reasoning_effort: ["low", "medium", "high", "xhigh"],
              default_reasoning_effort: "medium",
            },
          },
          { id: "grok-image", output_modalities: ["image"] },
        ],
      })
    )
    const models = await new ApiModelCatalog(
      undefined,
      fetchMock as unknown as typeof fetch
    ).list("grok", "xai-account")
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "https://api.x.ai/v1/language-models"
    )
    expect(models).toMatchObject([
      {
        slug: "grok-4.7",
        context: "500K",
        capabilities: { optionDescriptors: [{ currentValue: "medium" }] },
      },
    ])
  })

  it("does not add withdrawn Anthropic models from a compiled list", async () => {
    const fetchMock = vi.fn(async () =>
      response({
        data: [{ id: "claude-opus-5-5", display_name: "Claude Opus 5.5" }],
        has_more: false,
      })
    )
    const models = await new ApiModelCatalog(
      undefined,
      fetchMock as unknown as typeof fetch
    ).list("anthropic", "anthropic-account")
    expect(models.map((model) => model.slug)).toEqual(["claude-opus-5-5"])
    expect(models[0]?.context).toBe("1M")
    expect(models[0]?.capabilities).toMatchObject({
      optionDescriptors: [{ currentValue: "medium" }],
    })
  })

  it("removes a withdrawn model after a successful refresh", async () => {
    const fetchMock = vi
      .fn(async (_url: string) => response({ data: [{ id: "gpt-7" }] }))
      .mockResolvedValueOnce(
        response({ data: [{ id: "gpt-6" }, { id: "gpt-7" }] })
      )
    const catalog = new ApiModelCatalog(
      undefined,
      fetchMock as unknown as typeof fetch
    )
    expect(
      (await catalog.list("openai", "account")).map((model) => model.slug)
    ).toContain("gpt-6")
    expect(
      (await catalog.list("openai", "account", true)).map((model) => model.slug)
    ).toEqual(["gpt-7"])
  })
})
