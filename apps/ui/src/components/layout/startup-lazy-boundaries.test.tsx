// @vitest-environment jsdom
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { MainAreaProps } from "@/hooks/use-app-shell-bundles"
import { MainArea } from "./main-area"

const terminalLoadSpy = vi.hoisted(() => vi.fn())
const terminalRenderSpy = vi.hoisted(() => vi.fn())

vi.mock("@/lib/ui-preview", () => ({ affectUI: true, demoAvailable: false }))
vi.mock("@/preview/demo", () => ({
  useDemo: (selector: (state: { enabled: boolean }) => unknown) =>
    selector({ enabled: false }),
}))
vi.mock("@/components/layout/panes/pane-grid", () => ({
  PaneGrid: () => <div data-testid="pane-grid" />,
}))
vi.mock("@/components/layout/chat-column", () => ({
  ChatColumn: () => <div data-testid="chat-column" />,
}))
vi.mock("@/components/layout/agent-terminal-diff", () => {
  terminalLoadSpy()
  return {
    AgentTerminal: ({ open }: { open: boolean }) => {
      terminalRenderSpy(open)
      return <div data-testid="agent-terminal" data-open={String(open)} />
    },
  }
})

function buildMainAreaProps(
  overrides: Partial<MainAreaProps> = {}
): MainAreaProps {
  return {
    wsReady: true,
    appMode: "agent",
    setAppMode: vi.fn(),
    activeThread: null,
    activeThreadId: null,
    sidebarOpen: true,
    setSidebarOpen: vi.fn(),
    minimalChat: false,
    chatPanelWidth: 420,
    setChatPanelWidth: vi.fn(),
    handleInlineEdit: vi.fn(),
    providers: [],
    selectedModel: "claude",
    selectedProviderId: "claude",
    setSelectedModel: vi.fn(),
    setSelectedProviderId: vi.fn(),
    setContextWindow: vi.fn(),
    terminalOpen: false,
    setTerminalOpen: vi.fn(),
    diffOpen: false,
    setDiffOpen: vi.fn(),
    setConfirmAction: vi.fn(),
    setFileTreeSidebar: vi.fn(),
    setGitModal: vi.fn(),
    composerTabs: [],
    activeComposerTab: "tab-1",
    setActiveComposerTab: vi.fn(),
    closeComposerTab: vi.fn(),
    addComposerTab: vi.fn(),
    maxComposerTabs: 4,
    splitTabIds: [],
    splitMode: false,
    maxSplit: 2,
    enterSplitMode: vi.fn(),
    exitSplitMode: vi.fn(),
    addTabToSplit: vi.fn(),
    removeTabFromSplit: vi.fn(),
    addSplitColumn: vi.fn(),
    reorderTab: vi.fn(),
    insertIntoSplit: vi.fn(),
    paneLayout: {
      columns: [],
      panes: [],
      activePaneId: "pane-1",
      maximizedPaneId: null,
    },
    addPane: vi.fn(),
    closePane: vi.fn(),
    setActivePane: vi.fn(),
    maximizePane: vi.fn(),
    restorePane: vi.fn(),
    addTab: vi.fn(),
    setActiveTab: vi.fn(),
    closeTab: vi.fn(),
    moveTabToPane: vi.fn(),
    openThreadOnPane: vi.fn(),
    setEditingFile: vi.fn(),
    swarmActive: false,
    isStreaming: false,
    handleSubmit: vi.fn(),
    setPlanModalContent: vi.fn(),
    chatMode: "agent",
    selectedProvider: undefined,
    thinkingMode: null,
    setThinkingMode: vi.fn(),
    specialMode: null,
    permissionLevel: "default",
    deepgram: {} as MainAreaProps["deepgram"],
    composerProps: {} as MainAreaProps["composerProps"],
    consolePanelOpen: false,
    consolePanelHeight: 200,
    setConsolePanelHeight: vi.fn(),
    setConsolePanelOpen: vi.fn(),
    setChatSearch: vi.fn(),
    setSystemBrowserOpen: vi.fn(),
    setSystemBrowserIntent: vi.fn(),
    appModals: <></>,
    ...overrides,
  }
}

describe("desktop cold-start lazy boundaries", () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    terminalLoadSpy.mockClear()
    terminalRenderSpy.mockClear()
    host = document.createElement("div")
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  })

  it("keeps dev-only demo workspace and grid modules off the static shell entry", () => {
    const dir = path.dirname(fileURLToPath(import.meta.url))
    const appShellSource = fs.readFileSync(
      path.join(dir, "app-shell.tsx"),
      "utf8"
    )
    const mainAreaSource = fs.readFileSync(
      path.join(dir, "main-area.tsx"),
      "utf8"
    )
    expect(appShellSource).not.toMatch(
      /^\s*import\s+.*["']@\/preview\/workspace["']/m
    )
    expect(mainAreaSource).not.toMatch(
      /^\s*import\s+.*["']@\/preview\/sample-grid["']/m
    )
  })

  it("does not load AgentTerminal on cold start while closed, and keeps it mounted once opened", async () => {
    await act(async () => {
      root.render(<MainArea {...buildMainAreaProps({ terminalOpen: false })} />)
    })
    expect(terminalLoadSpy).not.toHaveBeenCalled()
    expect(host.querySelector('[data-testid="agent-terminal"]')).toBeNull()

    await act(async () => {
      root.render(<MainArea {...buildMainAreaProps({ terminalOpen: true })} />)
    })
    expect(terminalLoadSpy).toHaveBeenCalledTimes(1)
    expect(
      host
        .querySelector('[data-testid="agent-terminal"]')
        ?.getAttribute("data-open")
    ).toBe("true")

    await act(async () => {
      root.render(<MainArea {...buildMainAreaProps({ terminalOpen: false })} />)
    })
    expect(
      host
        .querySelector('[data-testid="agent-terminal"]')
        ?.getAttribute("data-open")
    ).toBe("false")
  })
})
