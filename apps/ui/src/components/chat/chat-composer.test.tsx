import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import { ConfirmProvider } from "@/components/dialogs/confirm-provider"
import { TooltipProvider } from "@/components/ui/tooltip"
import type { UiProvider } from "@/lib/provider-types"
import { useChatStore } from "@/lib/chat-store"
import { ChatComposer } from "./chat-composer"
import type { ChatComposerProps } from "./chat-composer-types"

const preview = vi.hoisted(() => ({ affectUI: false, demoAvailable: false }))
vi.mock("@/lib/ui-preview", () => preview)

const codex: UiProvider = {
  id: "work",
  providerKind: "codex",
  name: "Work",
  logo: "",
  models: [],
}

function render(overrides: Partial<ChatComposerProps> = {}) {
  const props = {
    minimalChat: true,
    currentProvider: codex,
    selectedProvider: codex,
    selectedProviderId: codex.id,
    selectedModel: "gpt-6",
    currentModelName: "GPT-6",
    providers: [codex],
    thinkingMode: "High",
    chatMode: "agent",
    permissionLevel: "ask-on-edit",
    deepgram: { isRecording: false },
    ...overrides,
  } as ChatComposerProps
  return renderToStaticMarkup(
    <ConfirmProvider>
      <TooltipProvider>
        <ChatComposer {...props} />
      </TooltipProvider>
    </ConfirmProvider>
  )
}

describe("Simple chat input", () => {
  it("keeps orchestration off in both footers regardless of the draft until opted in", () => {
    const threadId = "agents"
    preview.affectUI = true
    try {
      for (const draft of [
        "spawn mal 5 neon 4 gemini sub agents die hallo sagen",
        "Can you help me?",
        "spawn mal 20 agents",
      ]) {
        useChatStore.getState().setDraft(threadId, draft)
        for (const minimalChat of [true, false]) {
          const html = render({ threadId, minimalChat })
          expect(html).toContain(draft)
          expect(html).toContain('aria-label="Orchestration: Off"')
          expect(html).not.toContain("will coordinate")
          expect(html).not.toContain('aria-label="Selected agent models"')
        }
      }
    } finally {
      useChatStore.getState().setDraft(threadId, "")
      preview.affectUI = false
    }
  })

  it("keeps a single set of controls in the browser preview", () => {
    preview.affectUI = true
    try {
      const html = render()
      expect(html.match(/<textarea/g)).toHaveLength(1)
      expect(html).not.toContain("data-project-picker")
      expect(html).not.toContain(">CLI<")
      expect(html).not.toContain('aria-label="Choose project"')
      expect(html.match(/aria-label="Reasoning effort:/g)).toHaveLength(1)
      expect(html).toContain('aria-label="Orchestration: Off"')
      expect(html).toMatch(
        /aria-label="Add".*<textarea.*What should we build\?.*GPT-6.*Reasoning effort: High.*voice input.*Submit/
      )
      expect(html).not.toContain("data-project-strip")
      expect(html).toMatch(/<button[^>]*type="submit"[^>]*disabled/)
      expect(render({ isStreaming: true })).toContain('aria-label="Stop"')
    } finally {
      preview.affectUI = false
    }
  })

  it("offers a single editor and visible permissions on the new chat dashboard", () => {
    preview.affectUI = true
    try {
      const html = render({ newChat: true })
      expect(html.match(/<textarea/g)).toHaveLength(1)
      expect(html).toContain("Help me brainstorm ideas for…")
      expect(html).not.toContain(">CLI<")
      expect(html).toContain('aria-label="Request approval"')
      expect(html).toContain('aria-label="Reasoning effort: High"')
      expect(html).not.toContain('aria-label="Choose project"')
      expect(html).toMatch(/<button[^>]*type="submit"[^>]*disabled/)
    } finally {
      preview.affectUI = false
    }
  })

  it("places a single editor between Add and the model controls", () => {
    const html = render()
    expect(html.match(/<textarea/g)).toHaveLength(1)
    expect(html).toMatch(
      /aria-label="Add".*<textarea.*What should we build\?.*GPT-6/
    )
    expect(html).not.toContain(">CLI<")
    expect(html).toContain('aria-label="Reasoning effort: High"')
    expect(html).toContain('aria-label="Choose project"')
    expect(html).toMatch(/<button[^>]*type="submit"[^>]*disabled/)
  })

  it("omits CLI and reasoning for a local model", () => {
    const local = { id: "lmstudio", name: "LM Studio", logo: "", models: [] }
    const html = render({
      currentProvider: local,
      selectedProvider: local,
      selectedProviderId: local.id,
      providers: [local],
      isLmStudio: true,
    })
    expect(html).not.toContain(">CLI<")
    expect(html).not.toContain('aria-label="Reasoning effort:')
  })

  it("keeps plan approval and Stop usable without a draft", () => {
    const plan = render({ planFollowUpActive: true })
    expect(plan).toContain(">Implement</button>")
    expect(plan).not.toMatch(/<button[^>]*type="submit"[^>]*disabled/)
    expect(render({ isStreaming: true })).toContain('aria-label="Stop"')
  })
})
