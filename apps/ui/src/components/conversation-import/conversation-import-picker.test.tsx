// @vitest-environment jsdom
import type {
  ConversationImportCandidate,
  ConversationImportList,
} from "@betterc0de/schema"
import { act, StrictMode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import {
  useAutoConversationImport,
  useConversationImport,
} from "@/hooks/use-conversation-import"
import { readAutoImport, setAutoImport } from "@/lib/conversation-auto-import"
import {
  importConversations,
  listConversationImports,
} from "@/services/backend/conversation-import-api"
import { isRemoteRuntime } from "@/services/backend/runtime"
import { hasElectronApi } from "@/services/ipc-facade"
import { ConversationImportPicker } from "./conversation-import-picker"

vi.mock("@/lib/chat-store", () => ({
  useChatStore: { setState: vi.fn() },
  cacheThreadSettings: vi.fn(),
}))
vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), warning: vi.fn() },
}))
vi.mock("@/hooks/use-persisted-threads", () => ({
  mergePersistedThreadSkeletons: vi.fn(),
}))
vi.mock("@/services/backend/runtime", () => ({ isRemoteRuntime: vi.fn() }))
vi.mock("@/services/ipc-facade", () => ({ hasElectronApi: vi.fn() }))
vi.mock("@/services/backend/conversation-import-api", () => ({
  listConversationImports: vi.fn(),
  importConversations: vi.fn(),
}))

const start = Date.parse("2026-03-10T12:00:00Z")
const at = (minute: number) => new Date(start + minute * 60_000).toISOString()
function chat(
  sessionId: string,
  overrides: Partial<ConversationImportCandidate> = {}
): ConversationImportCandidate {
  return {
    sessionId,
    title: `Fix ${sessionId}`,
    provider: "codex",
    projectPath: "/work/shop",
    projectName: "shop",
    folderExists: true,
    startedAt: at(1),
    updatedAt: at(2),
    messageCount: 6,
    threadId: null,
    archived: false,
    resumable: true,
    sizeBytes: 1200,
    ...overrides,
  }
}
const t3 = chat("checkout", {
  provider: "t3code",
  originProvider: "codex",
  nativeSessionId: "native",
  branch: "feature/billing",
  model: "openai/gpt-5.3-codex",
  resumable: false,
})
const native = chat("native")
const claude = chat("search", { provider: "claude" })
function list(
  candidates: ConversationImportCandidate[]
): ConversationImportList {
  return {
    candidates,
    complete: true,
    sources: [
      { provider: "t3code", found: true, sessions: 1, skipped: 0 },
      { provider: "codex", found: true, sessions: 1, skipped: 0 },
      { provider: "claude", found: true, sessions: 1, skipped: 0 },
    ],
  }
}

function Picker() {
  const state = useConversationImport()
  return (
    <>
      <ConversationImportPicker state={state} />
      <button onClick={() => void state.runImport()}>Confirm</button>
    </>
  )
}

function Startup({ ready = true }: { ready?: boolean }) {
  useAutoConversationImport(ready)
  return null
}

let host: HTMLDivElement
let root: Root
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  vi.setSystemTime(start)
  vi.mocked(hasElectronApi).mockReturnValue(true)
  vi.mocked(isRemoteRuntime).mockReturnValue(false)
  vi.mocked(listConversationImports).mockResolvedValue(
    list([native, t3, claude])
  )
  vi.mocked(importConversations).mockImplementation(async (items) => ({
    results: items.map(({ provider, sessionId }) => ({
      provider,
      sessionId,
      status: "imported",
      threadId: `thread-${sessionId}`,
    })),
  }))
  host = document.createElement("div")
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  localStorage.clear()
  vi.useRealTimers()
  vi.resetAllMocks()
  vi.unstubAllGlobals()
})

async function click(label: string) {
  const button = [...host.querySelectorAll("button")].find(
    (item) =>
      item.textContent === label || item.getAttribute("aria-label") === label
  )!
  await act(async () => button.click())
}

it("detects all sources once, offers the native filter, and imports just one copy per selected chat", async () => {
  await act(async () =>
    root.render(
      <StrictMode>
        <Picker />
      </StrictMode>
    )
  )
  expect(listConversationImports).toHaveBeenCalledExactlyOnceWith({
    refresh: false,
  })
  expect(importConversations).not.toHaveBeenCalled()
  expect(host.textContent).toContain("2 chats")
  expect(host.textContent).toContain("feature/billing")
  expect(host.textContent).toContain("GPT 5.3 Codex")
  expect(host.textContent).toContain("Fix checkout")
  expect(host.textContent).not.toContain("Fix native")
  const radios = host.querySelectorAll<HTMLButtonElement>('[role="radio"]')
  expect(radios).toHaveLength(4)
  await act(async () => {
    radios[0]!.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })
    )
  })
  expect(document.activeElement).toBe(radios[1])
  await click("Select all")
  await act(async () => radios[2]!.click())
  expect(host.textContent).toContain("Fix native")
  expect(host.textContent).toContain("1 hidden")
  await click("Select all")
  await act(async () => radios[0]!.click())
  expect(
    host
      .querySelector('[aria-label="Select every chat in shop"]')
      ?.getAttribute("aria-checked")
  ).toBe("mixed")
  await click("Confirm")
  expect(importConversations).toHaveBeenCalledExactlyOnceWith([native])
  expect(host.textContent).toContain("Imported 1 chat")
  expect(host.textContent).toContain("In BetterC0de")
  expect(host.textContent).toContain("0 selected")
})

it("only starts on an opted-in, hydrated local desktop", async () => {
  await act(async () => root.render(<Startup />))
  expect(listConversationImports).not.toHaveBeenCalled()
  setAutoImport(true, [])
  vi.mocked(isRemoteRuntime).mockReturnValue(true)
  await act(async () => root.render(<Startup key="remote" />))
  vi.mocked(isRemoteRuntime).mockReturnValue(false)
  vi.mocked(hasElectronApi).mockReturnValue(false)
  await act(async () => root.render(<Startup key="web" />))
  vi.mocked(hasElectronApi).mockReturnValue(true)
  await act(async () => root.render(<Startup ready={false} />))
  expect(listConversationImports).not.toHaveBeenCalled()
  await act(async () => root.render(<Startup />))
  expect(listConversationImports).toHaveBeenCalledOnce()
  expect(importConversations).not.toHaveBeenCalled()
})

it("detects new idle chats after opt-in without restarting or competing with an open picker", async () => {
  vi.useFakeTimers()
  vi.setSystemTime(start)
  const visibility = vi.spyOn(document, "hidden", "get").mockReturnValue(false)
  try {
    await act(async () => root.render(<Startup />))
    await act(async () => vi.advanceTimersByTimeAsync(300000))
    expect(listConversationImports).not.toHaveBeenCalled()
    setAutoImport(true, [])
    const idle = chat("later", { startedAt: at(6), updatedAt: at(7) })
    vi.mocked(listConversationImports).mockResolvedValue(
      list([
        idle,
        chat("pending", {
          startedAt: at(6),
          updatedAt: at(7),
          messageCount: null,
        }),
      ])
    )
    await act(async () => vi.advanceTimersByTimeAsync(300000))
    expect(importConversations).not.toHaveBeenCalled()
    await act(async () =>
      root.render(
        <>
          <Startup />
          <Picker />
        </>
      )
    )
    const scans = vi.mocked(listConversationImports).mock.calls.length
    await act(async () => vi.advanceTimersByTimeAsync(300000))
    expect(listConversationImports).toHaveBeenCalledTimes(scans)
    await act(async () => root.render(<Startup />))
    await act(async () => {
      window.dispatchEvent(new Event("focus"))
    })
    expect(importConversations).toHaveBeenCalledExactlyOnceWith([idle])
    setAutoImport(false, [])
    await act(async () => vi.advanceTimersByTimeAsync(300000))
    expect(listConversationImports).toHaveBeenCalledTimes(scans + 1)
  } finally {
    visibility.mockRestore()
  }
})

it("keeps earlier choices, skips active pairs and archives, and never restores deleted imports", async () => {
  vi.mocked(listConversationImports).mockResolvedValueOnce(list([claude]))
  await act(async () => root.render(<Picker />))
  await click("Automatically import new chats")
  expect(readAutoImport()?.seen).toEqual(["claude:search"])
  vi.setSystemTime(start + 10 * 60_000)
  vi.mocked(listConversationImports).mockResolvedValue(
    list([
      t3,
      { ...native, updatedAt: at(9) },
      claude,
      chat("pre-existing", { startedAt: at(-3) }),
      chat("archive", { archived: true }),
      chat("linked", { threadId: "existing" }),
      chat("new"),
    ])
  )
  await click("Rescan local chats")
  expect(importConversations).toHaveBeenCalledExactlyOnceWith([chat("new")])
  vi.setSystemTime(start + 15 * 60_000)
  await act(async () =>
    root.render(
      <StrictMode>
        <Startup />
      </StrictMode>
    )
  )
  expect(importConversations).toHaveBeenCalledTimes(2)
  expect(importConversations).toHaveBeenLastCalledWith([t3])
  // Backend now reports the same ids as importable after deletion.
  vi.mocked(listConversationImports).mockResolvedValue(
    list([t3, native, chat("new"), chat("linked")])
  )
  await act(async () => root.render(<Picker />))
  expect(importConversations).toHaveBeenCalledTimes(2)
  await click("Automatically import new chats")
  expect(readAutoImport()).toBeNull()
})

it("retries transport and per-chat failures without reimporting successful copies", async () => {
  vi.useFakeTimers()
  vi.setSystemTime(start)
  setAutoImport(true, [])
  vi.setSystemTime(start + 10 * 60_000)
  const visibility = vi.spyOn(document, "hidden", "get").mockReturnValue(false)
  const retry = chat("retry")
  const success = chat("success")
  vi.mocked(listConversationImports).mockResolvedValue(list([retry, success]))
  vi.mocked(importConversations)
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({
      results: [
        {
          provider: "codex",
          sessionId: "retry",
          status: "failed",
          threadId: null,
          error: "busy",
        },
        {
          provider: "codex",
          sessionId: "success",
          status: "imported",
          threadId: "copy",
        },
      ],
    })
  try {
    await act(async () => root.render(<Startup />))
    expect(readAutoImport()?.seen).toEqual([])
    await act(async () => vi.advanceTimersByTimeAsync(300000))
    expect(readAutoImport()?.seen).toEqual(["codex:success"])
    await act(async () => vi.advanceTimersByTimeAsync(300000))
    expect(importConversations).toHaveBeenLastCalledWith([retry])
    await act(async () => vi.advanceTimersByTimeAsync(300000))
    expect(importConversations).toHaveBeenCalledTimes(3)
  } finally {
    visibility.mockRestore()
  }
})

it("still lets people turn automatic import off when a scan fails", async () => {
  setAutoImport(true, [])
  vi.mocked(listConversationImports).mockRejectedValueOnce(
    new Error("Cannot connect")
  )
  await act(async () => root.render(<Picker />))
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(
    "Cannot connect"
  )
  await click("Automatically import new chats")
  expect(readAutoImport()).toBeNull()
  await click("Retry")
  expect(host.textContent).toContain("Fix checkout")
  expect(importConversations).not.toHaveBeenCalled()
})

it("stops a batch sequence on transport failure and keeps the failed chats selectable", async () => {
  vi.mocked(listConversationImports).mockResolvedValue(
    list(Array.from({ length: 7 }, (_, index) => chat(String(index))))
  )
  vi.mocked(importConversations).mockRejectedValue(new Error("Cannot connect"))
  await act(async () => root.render(<Picker />))
  await click("Select all")
  await click("Confirm")
  expect(importConversations).toHaveBeenCalledOnce()
  expect(host.textContent).toContain("7 selected")
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(
    "Cannot connect"
  )
})
