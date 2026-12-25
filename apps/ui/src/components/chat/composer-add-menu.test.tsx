// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { parseGoalCommand } from "@betterc0de/schema"
import { ConfirmProvider } from "@/components/dialogs/confirm-provider"
import { TooltipProvider } from "@/components/ui/tooltip"
import { useChatStore } from "@/lib/chat-store"
import { useSettingsStore } from "@/lib/settings-store"
import { useOrchestrationDraft } from "@/lib/orchestration-composer-store"
import { NewChat } from "@/preview/new-chat"
import { ChatComposer } from "./chat-composer"
import type { ChatComposerProps } from "./chat-composer-types"

vi.mock("@/lib/ui-preview", () => ({ affectUI: true, demoAvailable: false }))
vi.mock("@/preview/live-dashboard", () => ({ LiveDashboard: () => null }))
vi.mock("@/lib/projects-store", async (original) => ({
  ...(await original<typeof import("@/lib/projects-store")>()),
  loadProjectsCached: async () => [
    { path: "C:\\work\\Pulse", name: "Pulse" },
    { path: "c:/work/pulse/", name: "Pulse" },
    { path: "D:/work/Pulse", name: "Pulse" },
  ],
}))

const main = {
  id: "codex",
  name: "Codex",
  providerKind: "codex",
  providerInstanceId: "main",
  logo: "",
  models: [],
}
const delegate = {
  id: "claude",
  name: "Claude",
  providerKind: "claude",
  providerInstanceId: "local",
  logo: "",
  models: [{ id: "sonnet", name: "Sonnet", context: "1m", tier: "Main" }],
}
const submit = vi.fn()
const setMode = vi.fn()
const initialChat = useChatStore.getState()
const initialOrchestration = useSettingsStore.getState().orchestratorEnabled
const scroll = HTMLElement.prototype.scrollIntoView
let host: HTMLDivElement
let root: Root
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  HTMLElement.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  )
  host = document.createElement("div")
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  HTMLElement.prototype.scrollIntoView = scroll
  useChatStore.setState(initialChat, true)
  useSettingsStore.setState({ orchestratorEnabled: initialOrchestration })
  vi.restoreAllMocks()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

async function render(overrides: Partial<ChatComposerProps> = {}) {
  const props = {
    minimalChat: true,
    newChat: true,
    currentProvider: main,
    selectedProvider: main,
    selectedProviderId: main.id,
    selectedModel: "gpt-6",
    currentModelName: "GPT-6",
    providers: [main, delegate],
    favoriteEntries: [],
    isFavorite: () => false,
    thinkingMode: "High",
    chatMode: "agent",
    setChatMode: setMode,
    permissionLevel: "ask-on-edit",
    deepgram: { isRecording: false },
    handleSubmit: submit,
    checkSlash: vi.fn(),
    checkMention: vi.fn(),
    ...overrides,
  } as unknown as ChatComposerProps
  await act(async () =>
    root.render(
      <ConfirmProvider>
        <TooltipProvider>
          <NewChat
            active={!!props.newChat}
            threadId={props.threadId}
            live
            activatePane={vi.fn()}
          >
            <ChatComposer {...props} />
          </NewChat>
        </TooltipProvider>
      </ConfirmProvider>
    )
  )
}
async function open() {
  const button = host.querySelector<HTMLElement>("[data-composer-add]")!
  await act(async () => {
    button.focus()
    button.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
      })
    )
  })
  expect(document.querySelector('[aria-label="Add to chat"]')).toBeTruthy()
}
function item(text: string) {
  return Array.from(
    document.querySelectorAll<HTMLElement>(
      '.composer-add-menu [role="menuitem"]'
    )
  ).find((el) => el.textContent?.includes(text))
}
async function select(text: string) {
  await act(async () => item(text)!.click())
  // Radix restores focus on a timer after removing a menu.
  await act(async () => new Promise<void>((resolve) => setTimeout(resolve, 10)))
}

describe.each([true, false])("Add menu (minimal=%s)", (minimalChat) => {
  it("leaves delegation to the main agent and keeps its prompt editable after cancellation", async () => {
    submit.mockResolvedValueOnce(false)
    useSettingsStore.setState({ orchestratorEnabled: true })
    await render({ minimalChat })
    const trigger = host.querySelector('[aria-label="Orchestration: Auto"]')
    expect(trigger).not.toBeNull()
    const editor = host.querySelector<HTMLTextAreaElement>(
      ".start-prompt textarea"
    )!
    const text = "spawn mal 5 neon 4 gemini sub agents die hallo sagen"
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value"
      )!.set!.call(editor, text)
      editor.dispatchEvent(new Event("input", { bubbles: true }))
    })
    expect(host.textContent).not.toContain("will coordinate")
    expect(host.querySelector('[aria-label="Orchestration: Auto"]')).toBe(
      trigger
    )
    expect(useOrchestrationDraft.getState().selection.enabled).toBe(false)
    await act(async () => {
      editor.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          cancelable: true,
        })
      )
    })
    expect(submit).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ text })
    )
    expect(editor.value).toBe(text)
  })

  it("returns to Ask when exiting Plan using the visible mode chip", async () => {
    await render({ minimalChat, chatMode: "ask" })
    await open()
    await select("Plan mode")
    expect(setMode).toHaveBeenLastCalledWith("plan")
    await render({ minimalChat, chatMode: "plan" })
    const chip = [...host.querySelectorAll("button")].find(
      (button) => button.textContent?.trim() === "Plan"
    )
    expect(chip).toBeTruthy()
    await act(async () => chip!.click())
    expect(setMode).toHaveBeenLastCalledWith("ask")
    expect(submit).not.toHaveBeenCalled()
  })

  it.each([
    main,
    {
      ...main,
      id: "antigravity",
      name: "Antigravity",
      providerKind: "antigravity",
    },
  ])(
    "opens Claude's models from $name without changing or sending the draft",
    async (provider) => {
      await render({
        minimalChat,
        currentProvider: provider,
        selectedProvider: provider,
        selectedProviderId: provider.id,
        providers: [provider, delegate],
      })
      await open()
      expect(item("skill")).toBeUndefined()
      await select("Attach Claude")
      expect(document.querySelector("[role=menu]")?.textContent).toContain(
        "Sonnet"
      )
      expect(useOrchestrationDraft.getState().selection.enabled).toBe(false)
      expect(submit).not.toHaveBeenCalled()
    }
  )

  it("preserves text when setting a goal, focuses the draft and toggles plan mode", async () => {
    await render({ minimalChat })
    const editor = host.querySelector("textarea")!
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value"
      )!.set!.call(editor, "Finish tests")
      editor.dispatchEvent(new Event("input", { bubbles: true }))
    })
    for (let i = 0; i < 2; i++) {
      await open()
      await select("Goal")
      expect(editor.value).toBe("/goal Finish tests")
      expect(document.activeElement).toBe(editor)
    }
    await open()
    await select("Plan mode")
    expect(setMode).toHaveBeenLastCalledWith("plan")
    await render({ minimalChat, chatMode: "plan" })
    await open()
    await select("Plan mode")
    expect(setMode).toHaveBeenLastCalledWith("agent")
    expect(submit).not.toHaveBeenCalled()
  })
})

it.each(["Edit the README", "Set the timeout to 5s", "pause"])(
  "makes the whole draft %j the goal",
  async (draft) => {
    await render()
    const editor = host.querySelector("textarea")!
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value"
      )!.set!.call(editor, draft)
      editor.dispatchEvent(new Event("input", { bubbles: true }))
    })
    await open()
    await select("Goal")
    expect(parseGoalCommand(editor.value)).toEqual({
      action: "set",
      objective: draft,
    })
  }
)

it("omits unconfigured delegates and hands focus to the project picker", async () => {
  await render({ providers: [] })
  await open()
  expect(item("Attach Claude")).toBeUndefined()
  await select("Work in a folder")
  expect(document.activeElement?.getAttribute("placeholder")).toBe(
    "Search projects"
  )
  const paths = [
    ...document.querySelectorAll('[role="dialog"] [cmdk-item] bdi'),
  ]
  expect(paths.map((path) => path.textContent)).toEqual([
    "C:\\work\\Pulse",
    "D:/work/Pulse",
  ])
  expect(submit).not.toHaveBeenCalled()
})

it("locks delegation while streaming and opens the file browser from an existing chat", async () => {
  await render({ isStreaming: true, newChat: false })
  const choose = vi
    .spyOn(HTMLInputElement.prototype, "click")
    .mockImplementation(() => {})
  await open()
  expect(item("Attach Claude")?.getAttribute("aria-disabled")).toBe("true")
  expect(item("Switch project")).toBeTruthy()
  expect(document.body.textContent).not.toContain("Suggested prompts")
  await select("Files and folders")
  expect(choose).toHaveBeenCalledTimes(1)
  expect(submit).not.toHaveBeenCalled()
})

function thread(id: string) {
  return {
    id,
    title: id,
    projectName: "Pulse",
    projectPath: "D:/work/Pulse",
    messages: [],
    createdAt: "2026-01-01",
    updatedAt: "2026-01-01",
  }
}

function mockPreviews() {
  const revoke = vi.fn()
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL = () => "blob:local-attachment"
      static revokeObjectURL = revoke
    }
  )
  return revoke
}

async function attach(name: string) {
  const input = host.querySelector<HTMLInputElement>("input[type=file]")!
  Object.defineProperty(input, "files", {
    value: [new File(["test"], name, { type: "text/plain" })],
    configurable: true,
  })
  await act(async () => {
    input.dispatchEvent(new Event("change", { bubbles: true }))
  })
  expect(host.textContent).toContain(name)
}

it("keeps a new draft and its attachment on folder selection, then isolates later chats", async () => {
  const createThread = vi.fn(() => "chosen")
  const revoke = mockPreviews()
  useChatStore.setState({
    createThread,
    setActiveThread: vi.fn(),
    setDraft: vi.fn(),
  })
  await render()
  await open()
  await select("Goal")
  await attach("notes.txt")
  await open()
  await select("Work in a folder")
  const rows = document.querySelectorAll<HTMLElement>("[cmdk-item] bdi")
  await act(async () => rows[1]!.click())
  expect(createThread).toHaveBeenCalledExactlyOnceWith(
    "New Task",
    "Pulse",
    "D:/work/Pulse"
  )
  await act(async () =>
    useChatStore.setState({ threads: [thread("chosen"), thread("another")] })
  )
  await render({ threadId: "chosen" })
  expect(host.querySelector("textarea")?.value).toBe("/goal ")
  expect(host.textContent).toContain("notes.txt")
  expect(revoke).not.toHaveBeenCalled()
  await render({ threadId: "another" })
  expect(host.querySelector("textarea")?.value).toBe("")
  expect(host.textContent).not.toContain("notes.txt")
  expect(revoke).toHaveBeenCalledWith("blob:local-attachment")
  await render({ threadId: "chosen" })
  expect(host.textContent).toContain("notes.txt")
  await render({ threadId: "another" })
  expect(host.textContent).not.toContain("notes.txt")
  await act(async () => useChatStore.setState({ threads: [thread("another")] }))
  await render({ threadId: "chosen" })
  expect(host.textContent).not.toContain("notes.txt")
  expect(submit).not.toHaveBeenCalled()
})

it.each([true, false])(
  "finishes a delayed send in the original chat only (success=%s)",
  async (success) => {
    mockPreviews()
    useChatStore.setState({
      threads: [thread("one"), thread("two")],
      draftsByThread: { one: "Same text", two: "Same text" },
    })
    let settle!: (ok: boolean) => void
    submit.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          settle = resolve
        })
    )
    await render({ threadId: "one" })
    await attach("original.txt")
    await act(async () => {
      host
        .querySelector("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
      await vi.waitFor(() => expect(submit).toHaveBeenCalledOnce())
    })
    await render({ threadId: "two" })
    await attach("second.txt")
    await act(async () => settle(success))
    expect(host.querySelector("textarea")?.value).toBe("Same text")
    expect(host.textContent).toContain("second.txt")
    expect(host.textContent).not.toContain("original.txt")
    await render({ threadId: "one" })
    expect(host.querySelector("textarea")?.value).toBe(
      success ? "" : "Same text"
    )
    expect(host.textContent?.includes("original.txt")).toBe(!success)
    expect(host.textContent).not.toContain("second.txt")
  }
)
