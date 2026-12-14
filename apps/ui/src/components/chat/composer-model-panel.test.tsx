import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import type { UiProvider, UiProviderModel } from "@/lib/provider-types"
import { ComposerModelPanel } from "./composer-model-panel"

vi.mock("@/lib/ui-preview", () => ({ affectUI: true, demoAvailable: false }))

function renderMenu(
  models: UiProviderModel[],
  others: UiProvider[] = [],
  fastMode = false
) {
  const provider: UiProvider = {
    id: "codex",
    logo: "codex.svg",
    name: "Codex CLI",
    models,
  }
  const current = models[0]!
  return renderToStaticMarkup(
    <ComposerModelPanel
      threadId={null}
      providers={[provider, ...others]}
      isFavorite={() => false}
      currentProvider={provider}
      selectedModel={current.id}
      currentModelName={current.name}
      thinkingMode={null}
      fastMode={fastMode}
      setFastMode={vi.fn()}
      isLmStudio={false}
      onSelectModel={vi.fn()}
      compare={{
        threadId: null,
        available: false,
        active: false,
        models: [],
        progress: null,
        extraCount: 0,
        isRowSelected: (_, model) => model === current.id,
        handleModelClick: () => false,
        handleModelKeyDown: vi.fn(),
        setThinking: vi.fn(),
        clear: vi.fn(),
      }}
    />
  )
}

describe("compact model menu", () => {
  it("omits the priority compute switch and its empty footer", () => {
    const html = renderMenu([
      {
        id: "gpt-6.3-astra",
        name: "Astra",
        tier: "Runtime",
        context: "runtime",
      },
    ])
    expect(html).not.toMatch(/priority compute|1\.5× cost|role="switch"/i)
    expect(html).not.toContain("space-y-3 border-t")
    expect(html).not.toContain('aria-label="Fast mode"')
  })

  it.each([true, false])(
    "restores Fast as an icon button when the model offers it, pressed=%s",
    (fast) => {
      const html = renderMenu(
        [
          {
            id: "astra",
            name: "Astra",
            tier: "Runtime",
            context: "runtime",
            capabilities: {
              optionDescriptors: [
                {
                  type: "boolean",
                  id: "fastMode",
                  label: "Fast",
                  description: "Priority compute",
                },
              ],
            },
          },
        ],
        [],
        fast
      )
      expect(html).toContain(`aria-label="Fast mode" aria-pressed="${fast}"`)
      expect(html).not.toMatch(
        /priority compute|1\.5× cost|role="switch"|>Fast mode</i
      )
    }
  )

  it("shows a single speed selector when the provider also offers Ultrafast", () => {
    const html = renderMenu([
      {
        id: "astra",
        name: "Astra",
        tier: "Runtime",
        context: "runtime",
        capabilities: {
          optionDescriptors: [
            { type: "boolean", id: "fastMode", label: "Fast" },
            { type: "boolean", id: "ultrafastMode", label: "Ultrafast" },
          ],
        },
      },
    ])
    expect(html).toContain('role="radiogroup" aria-label="Speed"')
    expect(html).not.toContain('aria-label="Fast mode"')
    expect(html.match(/role="radio"/g)).toHaveLength(3)
  })

  it("lists providers in the same order without connection headings", () => {
    const models = [
      { id: "astra", name: "Astra", tier: "Runtime", context: "runtime" },
    ]
    const html = renderMenu(models, [
      { id: "lmstudio", name: "LM Studio", logo: "local.svg", models },
      { id: "anthropic-api", name: "Claude API", logo: "claude.svg", models },
      { id: "claude", name: "Claude CLI", logo: "claude.svg", models },
    ])
    expect(
      Array.from(
        html.matchAll(/data-provider-id="([^"]+)"/g),
        (match) => match[1]
      )
    ).toEqual(["codex", "claude", "anthropic-api", "lmstudio"])
    expect(html).toContain(">Claude<")
    expect(html).toContain(">Claude API<")
    expect(html).not.toContain("provider-heading")
    expect(html).not.toMatch(/aria-label="(CLI|API|Local|Other)"/)
  })

  it("keeps the names and selection while omitting redundant generation headings", () => {
    const html = renderMenu([
      {
        id: "gpt-6.3-astra",
        name: "GPT-6.3-Astra",
        tier: "Runtime",
        context: "runtime",
      },
      {
        id: "gpt-6.2-sol",
        name: "GPT-6.2 Sol",
        tier: "Runtime",
        context: "runtime",
      },
      {
        id: "gpt-6.2-astra",
        name: "GPT-6.2 Astra",
        tier: "Runtime",
        context: "runtime",
      },
    ])
    expect(html).toContain('aria-label="Codex CLI" aria-current="true"')
    expect(html).toContain(
      'data-model-key="codex::gpt-6.3-astra" data-selected="true"'
    )
    expect(html).toContain(">GPT-6.3-Astra<")
    expect(html).toContain(">GPT-6.2 Sol<")
    expect(html).toContain(">GPT-6.2 Astra<")
    expect(html).not.toContain("model-group-title")
    expect(html).not.toContain("model-context")
  })

  it("keeps useful group headings and real context windows, including catalog limits", () => {
    const html = renderMenu([
      {
        id: "gpt-6.3-astra",
        name: "Astra",
        tier: "Runtime",
        context: "runtime",
        catalog: { limit: { context: 1_000_000 } },
      },
      {
        id: "gpt-6.2-sol",
        name: "GPT-6.2 Sol",
        tier: "Runtime",
        context: "256K",
      },
      { id: "gpt-6.2-astra", name: "Astra", tier: "Custom", context: "custom" },
    ])
    expect(html).toContain(">GPT-6.3<")
    expect(html).toContain(">GPT-6.2<")
    expect(html).toContain('title="1M context window"')
    expect(html).toContain('title="256K context window"')
    expect(html).not.toContain("runtime context window")
    expect(html).not.toContain("custom context window")
  })
})
