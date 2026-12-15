import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, describe, expect, it, vi } from "vitest"
import { useEditorStore, type EditorTab } from "@/lib/editor-store"
import { getFileIconUrl } from "@/lib/file-icons"
import { EDITOR_FILE_ACTIVATE_EVENT } from "@/lib/preview-events"
import type { useWorkspaceRepoMap } from "@/preview/live-workspace-repo-map"
import { EditorPanel } from "./editor-panel"

// SSR reads Zustand's initial state. Select the live fixture state for these
// tests so that the panel can exercise its real navigation and diff actions.
vi.mock("@/lib/editor-store", async (original) => {
  const actual = await original<typeof import("@/lib/editor-store")>()
  const store = actual.useEditorStore
  return {
    ...actual,
    useEditorStore: Object.assign(
      <T,>(selector: (state: ReturnType<typeof store.getState>) => T) =>
        selector(store.getState()),
      store
    ),
  }
})
vi.mock("@/lib/chat-store", () => ({ useChatStore: () => false }))
const map = vi.hoisted(() =>
  vi.fn((_options: Parameters<typeof useWorkspaceRepoMap>[0]) => ({
    loading: true,
  }))
)
vi.mock("@/preview/live-workspace-repo-map", () => ({
  useWorkspaceRepoMap: map,
}))
vi.mock("@/components/monaco-editor-wrapper", () => ({
  MonacoEditorWrapper: () => null,
}))
vi.mock("@/components/diff-panel", () => ({ DiffPanel: () => null }))

const file: EditorTab = {
  id: "doc",
  fileName: "index.tsx",
  filePath: "/repo/src/index.tsx",
  language: "typescript",
  originalContent: "",
  content: "a\nß",
  isDirty: true,
  isLoading: false,
  isPinned: true,
  isPreview: false,
  aiBaselineContent: null,
  cursorLine: 2,
  cursorColumn: 1,
  selectionLineCount: 1,
  selectionCharCount: 1,
  revision: 1,
  readGeneration: 0,
  documentVersion: 0,
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  useEditorStore.setState(useEditorStore.getInitialState(), true)
})

describe("Editor documents", () => {
  it("opens on the Repo Map with no document and no inactive split controls", () => {
    const html = renderToStaticMarkup(<EditorPanel projectPath="/repo" />)
    expect(html).toMatch(/aria-label="Repo Map"[^>]+aria-selected="true"/)
    expect(html).toContain('aria-label="Workspace overview"')
    expect(html).not.toContain('aria-label="Split editor right"')
    expect(html).not.toContain('aria-label="Save file"')
  })

  it("keeps the home tab alongside pinned files, breadcrumbs and real cursor and size data", () => {
    useEditorStore.setState({ tabs: [file], activeTabId: file.id })
    const html = renderToStaticMarkup(<EditorPanel projectPath="/repo" />)
    expect(map).not.toHaveBeenCalled()
    expect(html).toMatch(/aria-label="Repo Map"[^>]+aria-selected="false"/)
    expect(html).toContain(getFileIconUrl(file.filePath))
    expect(html).toContain('aria-label="Unpin editor"')
    expect(html).toContain('aria-label="Close (unsaved changes)"')
    expect(html).toContain('aria-label="Save file"')
    expect(html).toContain('title="Reveal src in Explorer"')
    expect(html).toContain('aria-label="Editor display options"')
    expect(html).toContain("Ln 2, Col 1")
    expect(html).toContain("Sel 1 char")
    expect(html).toContain("2 lines · 4 B")
  })

  it("reactivates an existing document from the map without replacing unsaved edits", () => {
    renderToStaticMarkup(<EditorPanel projectPath="/repo" />)
    useEditorStore.setState({ tabs: [file], activeTabId: file.id })
    const events = new EventTarget()
    const activated = vi.fn()
    events.addEventListener(EDITOR_FILE_ACTIVATE_EVENT, activated)
    vi.stubGlobal("window", events)
    map.mock.calls[0]![0].openFile("src/index.tsx")
    expect(activated).toHaveBeenCalledOnce()
    expect(useEditorStore.getState().tabs).toEqual([file])
  })

  it("preserves the original tab and omits text controls when comparing the same path", () => {
    renderToStaticMarkup(<EditorPanel projectPath="/repo" />)
    useEditorStore.setState({ tabs: [file], activeTabId: file.id })
    const options = map.mock.calls[0]![0]
    options.review({ cwd: "/repo", path: "src/index.tsx", source: "staged" })
    const html = renderToStaticMarkup(<EditorPanel projectPath="/repo" />)
    expect(html).toContain('aria-label="Close (unsaved changes)"')
    expect(html).toContain("Staged · Read-only comparison")
    expect(html).not.toContain('aria-label="Save file"')
    expect(html).not.toContain('aria-label="Editor display options"')
    expect(html.match(/aria-selected="true"/g)).toHaveLength(1)
  })
})
