import { ModePicker } from "./sidebar"
import { useDemo } from "./demo"
import { PanelLeftIcon, PanelRightIcon } from "lucide-react"
import { Button } from "@/components/ui/button"

import type {
  TitlebarProps,
  WorkspaceRightPanelProps,
} from "@/hooks/use-app-shell-bundles"

type PreviewNavigationProps = Pick<
  TitlebarProps,
  "appMode" | "setSidebarOpen"
> &
  Pick<WorkspaceRightPanelProps, "rightSidebarOpen" | "setRightSidebarOpen"> & {
    onSelectMode: (mode: TitlebarProps["appMode"]) => void
    pageOpen: boolean
    sidebarOpen: boolean
  }

/** Navigate one panel at a time in narrow browser windows without writing
 * responsive layout choices to the desktop's saved panel preferences. */
export function PreviewNavigation({
  appMode,
  pageOpen,
  onSelectMode,
  sidebarOpen,
  setSidebarOpen,
  rightSidebarOpen,
  setRightSidebarOpen,
}: PreviewNavigationProps) {
  const panel = useDemo((s) => s.mobile)
  const setPanel = (target: "left" | "right" | null) =>
    useDemo.setState({ mobile: target ?? "main" })
  const left = panel === "left" && sidebarOpen
  const right = !pageOpen && panel === "right" && rightSidebarOpen
  return (
    <nav
      data-preview-nav={left ? "left" : right ? "right" : "main"}
      aria-label="Workspace panels"
    >
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Navigation"
        aria-pressed={left}
        onClick={() => {
          if (!sidebarOpen) setSidebarOpen(true)
          setPanel(left ? null : "left")
        }}
      >
        <PanelLeftIcon />
      </Button>
      {!left && !right ? (
        <ModePicker
          mode={appMode}
          select={onSelectMode}
          collapse={() => setSidebarOpen(false)}
        />
      ) : (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setPanel(null)}
          aria-pressed={!left && !right}
        >
          {pageOpen
            ? "Back to page"
            : appMode === "agent"
              ? "Back to chat"
              : "Back to workspace"}
        </Button>
      )}
      {appMode === "agent" && !pageOpen ? (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Workspace"
          aria-pressed={right}
          onClick={() => {
            if (!rightSidebarOpen) setRightSidebarOpen(true)
            setPanel(right ? null : "right")
          }}
        >
          <PanelRightIcon />
        </Button>
      ) : (
        <span />
      )}
    </nav>
  )
}
