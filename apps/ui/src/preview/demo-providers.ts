import type { UiProvider, UiProviderModel } from "@/lib/provider-types"

// Sample names and context windows for a browser without a local runtime.
// Never merge sample entries into a discovered catalog or change auth status.
function model(id: string, name: string, context = "1M"): UiProviderModel {
  return { id, name, context, tier: "" }
}

const claude = [
  model("claude-fable-5-1", "Fable 5.1"),
  model("claude-opus-5", "Opus 5"),
  model("claude-sonnet-5", "Sonnet 5"),
  model("claude-opus-4-8", "Opus 4.8"),
  model("claude-opus-4-6", "Opus 4.6"),
  model("claude-sonnet-4-6", "Sonnet 4.6"),
  model("claude-haiku-4-5", "Haiku 4.5", "200K"),
  model("claude-opus-5-5", "Opus 5.5"),
  model("claude-sonnet-5-5", "Sonnet 5.5"),
]

const codex = [
  model("gpt-6.2-astra", "GPT-6.2 Astra"),
  model("gpt-6-sol", "GPT-6 Sol"),
  model("gpt-6-mini", "GPT-6 Mini", "400K"),
  model("gpt-5.6-luna", "GPT-5.6 Luna"),
  model("gpt-5.5", "GPT-5.5"),
  model("gpt-5.4", "GPT-5.4"),
  model("gpt-5.4-mini", "GPT-5.4 Mini", "400K"),
]

const grok = [model("grok-5", "Grok 5"), model("grok-4", "Grok 4", "256K")]

const catalog: Readonly<Record<string, UiProviderModel[] | undefined>> = {
  claude,
  codex: codex.map(
    (entry): UiProviderModel =>
      entry.id === "gpt-6.2-astra"
        ? {
            ...entry,
            capabilities: {
              optionDescriptors: [
                { type: "boolean", id: "fastMode", label: "Fast" },
              ],
            },
          }
        : entry
  ),
  "openai-api": codex,
  "anthropic-api": claude,
  cursor: [
    model("composer-2", "Composer 2", "200K"),
    ...claude.slice(1, 3),
    ...codex.slice(0, 2),
  ],
  antigravity: [
    model("gemini-3.8-pro", "Gemini 3.8 Pro"),
    model("gemini-3.8-flash", "Gemini 3.8 Flash"),
    model("gemini-3.1-pro", "Gemini 3.1 Pro"),
  ],
  grok,
  "grok-cli": grok,
  openrouter: [
    model("anthropic/claude-sonnet-5", "Claude Sonnet 5"),
    model("openai/gpt-5.4", "GPT-5.4"),
    model("google/gemini-3.1-pro", "Gemini 3.1 Pro"),
  ],
  lmstudio: [
    model("qwen3-coder-next", "Qwen 3 Coder Next", "256K"),
    model("gpt-oss-20b", "GPT OSS 20B", "128K"),
  ],
}

export function sampleModelInfo(providerId: string, modelId: string) {
  return catalog[providerId]?.find((entry) => entry.id === modelId)
}

export function sampleModel(name: string) {
  for (const selectedProviderId of ["claude", "codex", "antigravity"]) {
    const match = catalog[selectedProviderId]?.find(
      (entry) => entry.name === name
    )
    if (match) return { selectedProviderId, selectedModel: match.id }
  }
}

export function isDemoProvider(provider: UiProvider): boolean {
  return catalog[provider.id] === provider.models
}

export function withDemoModels(providers: UiProvider[]): UiProvider[] {
  return providers.map((provider) => {
    const models = catalog[provider.id]
    return models && provider.models.length === 0 && !provider.modelsReady
      ? { ...provider, models }
      : provider
  })
}
