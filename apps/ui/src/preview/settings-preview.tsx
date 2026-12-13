import type { CSSProperties } from "react"
import type { ThemeTemplate } from "@/lib/appearance-store"
import type { AppMode } from "@/lib/preferences-store"
import { SIDEBAR_REFERENCE_VIEWPORT } from "@/lib/editor-layout"
import {
  ArrowUp,
  Check,
  FileCode2,
  Files,
  Folder,
  GitCompare,
  Layers,
  MessageSquare,
  Moon,
  PanelLeft,
  PanelRight,
  Plus,
  SquareTerminal,
  Sun,
} from "lucide-react"

const panelIcons = {
  sidebar: PanelLeft,
  panel: PanelRight,
  files: Files,
  review: GitCompare,
}
type Panel = keyof typeof panelIcons

// The same little workbench illustrates theme choices and reflects the live
// panel switches. Only the theme swatches use their own template's palette.
function MiniWorkspace({
  left,
  right,
  consoleOpen,
  editor,
}: {
  left?: Panel
  right?: Panel
  consoleOpen?: boolean
  editor?: boolean
}) {
  const rail = (panel: Panel) => {
    const Icon = panelIcons[panel]
    return (
      <span className="settings-mini-rail">
        <Icon />
        {panel === "files" && <Folder />}
        <i />
        <i />
        <i />
        {panel === "review" && <i />}
      </span>
    )
  }
  return (
    <span aria-hidden="true" className="settings-mini">
      {left && rail(left)}
      <span className="settings-mini-main">
        <span>
          {editor ? <FileCode2 /> : <MessageSquare />}
          <i />
        </span>
        <span className="settings-mini-lines">
          {!editor && <i />}
          <i />
          <i />
          <i />
        </span>
        {!editor && (
          <span className="settings-mini-input">
            <Plus />
            <ArrowUp />
          </span>
        )}
        {consoleOpen && (
          <span className="settings-mini-console">
            <SquareTerminal />
            Console <i />
          </span>
        )}
      </span>
      {right && rail(right)}
    </span>
  )
}

export function ThemeSample({
  theme,
  selected,
}: {
  theme: ThemeTemplate
  selected: boolean
}) {
  const Icon = theme.mode === "dark" ? Moon : Sun
  const palette = {
    "--mini-surface": theme.preview.bg,
    "--mini-sidebar": theme.preview.sidebar,
    "--mini-ink": theme.preview.accent,
  } as CSSProperties
  return (
    <>
      <span className="settings-swatch" style={palette}>
        <MiniWorkspace left="sidebar" />
      </span>
      <span className="settings-swatch-title">
        <Icon aria-hidden="true" />
        {theme.name}
        {selected && <Check aria-hidden="true" />}
      </span>
    </>
  )
}

export function LayoutSample({
  sidebar,
  width,
  panel,
  files,
  diff,
  consoleOpen,
  mode,
}: {
  sidebar: boolean
  width: number
  panel: boolean
  files: boolean
  diff: boolean
  consoleOpen: boolean
  mode: AppMode
}) {
  const editor = mode !== "agent"
  const view = files ? "files" : diff ? "review" : undefined
  const left = sidebar ? (editor && view) || "sidebar" : undefined
  const right = panel && !editor ? (view ?? "panel") : undefined
  return (
    <div
      className="settings-layout-sample"
      style={
        {
          "--mini-width": (width / SIDEBAR_REFERENCE_VIEWPORT) * 100 + "%",
        } as CSSProperties
      }
    >
      <div>
        <Layers aria-hidden="true" />
        {mode === "design" ? "Canvas" : editor ? "Editor" : "Agent"}
      </div>
      <MiniWorkspace
        left={left}
        right={right}
        editor={editor}
        consoleOpen={consoleOpen}
      />
    </div>
  )
}
