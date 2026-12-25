// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { expect, it, vi } from "vitest"
import { useAppUiStore } from "@/lib/app-ui-store"
import { AppModals } from "./app-modals"

const paths = vi.hoisted(() => ({}) as Record<string, string | undefined>)
const dialog = vi.hoisted(
  () => (name: string) => (props: { projectPath?: string; cwd?: string }) => {
    paths[name] = props.projectPath ?? props.cwd
    return null
  }
)
vi.mock("@/components/dialogs/editor-quick-open-dialog", () => ({
  EditorQuickOpenDialog: dialog("quick open"),
}))
vi.mock("@/components/dialogs/editor-workspace-symbols-dialog", () => ({
  EditorWorkspaceSymbolsDialog: dialog("workspace symbols"),
}))
vi.mock("@/components/dialogs/editor-command-palette-dialog", () => ({
  EditorCommandPaletteDialog: dialog("command palette"),
}))
vi.mock("@/components/dialogs/source-control-dialog", () => ({
  SourceControlDialog: dialog("source control"),
}))
vi.mock("@/components/file-editor-modal", () => ({
  FileEditorModal: dialog("file editor"),
}))

it("opens the files of a chat's own worktree, not of the main checkout", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const root = createRoot(document.createElement("div"))
  const noop = () => {}
  const render = (worktreePath: string | null) =>
    act(async () => {
      root.render(
        <AppModals
          activeThread={{ id: "chat", projectPath: "/project", worktreePath }}
          minimalChat={false}
          providers={[]}
          handleSubmit={noop}
          appMode="editor"
          setAppMode={noop}
          setSidebarOpen={noop}
          setFileTreeOpen={noop}
          setEditorSidebarView={noop}
          terminalOpen={false}
          setTerminalOpen={noop}
          voiceModalOpen={false}
          setVoiceModalOpen={noop}
          startVoice={noop}
        />
      )
    })
  try {
    useAppUiStore.setState({
      quickOpenOpen: true,
      workspaceSymbolsOpen: true,
      commandPaletteOpen: true,
      gitModal: true,
      editingFile: "/worktrees/chat/src/a.ts",
    })
    await render("/worktrees/chat")
    await vi.waitFor(() => expect(Object.keys(paths)).toHaveLength(5))
    expect(new Set(Object.values(paths))).toEqual(new Set(["/worktrees/chat"]))
    await render(null)
    expect(new Set(Object.values(paths))).toEqual(new Set(["/project"]))
  } finally {
    act(() => root.unmount())
    vi.unstubAllGlobals()
  }
})
