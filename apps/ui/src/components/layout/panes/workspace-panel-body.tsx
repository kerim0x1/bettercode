import { useEffect, useState } from "react"
import { ErrorBoundary } from "@/components/error-boundary"
import { TerminalPanel } from "@/components/terminal-panel"
import { DiffPanel } from "@/components/diff-panel"
import { GitPanel } from "@/components/git-panel"
import WorkspaceGit from "@/components/layout/workspace-git"
import LiveWorkspaceFiles from "@/preview/live-workspace-files"
import type { EditorDiffTarget } from "@/lib/editor-diff"
import { resolveWorkspaceFilePath } from "@/lib/editor-path"
import { affectUI } from "@/lib/ui-preview"
import { ProjectFileTree } from "@/components/file-tree/project-file-tree"
import { PlanListBody } from "@/components/layout/panes/plan-list-body"
import { NoFolderEmptyState } from "@/components/layout/panes/no-folder-empty-state"
import type { PaneTabKind } from "@/hooks/use-panes"
import type { SetPlanModalContent } from "@/lib/plan-modal"

/**
 * Renders one non-chat pane tab (terminal / plan / diff / files / git), bound
 * to the pane's own thread + projectPath. Each body is the existing standalone
 * component, just parameterized per-pane instead of reading global state.
 */
export function WorkspacePanelBody({
  kind,
  projectPath,
  threadId,
  setPlanModalContent,
  setEditingFile,
  onOpenTab,
  onCloseToChat,
}: {
  kind: Exclude<PaneTabKind, "chat">
  projectPath: string | null | undefined
  threadId: string | null
  setPlanModalContent: SetPlanModalContent
  setEditingFile: (path: string) => void
  onOpenTab: (kind: "files" | "diff" | "git") => void
  onCloseToChat: () => void
}) {
  const [initialDiff, setInitialDiff] = useState<EditorDiffTarget>()
  useEffect(() => {
    if (kind !== "diff") setInitialDiff(undefined)
  }, [kind])

  // Plans are about the chat thread, not the folder — always available.
  if (kind === "plan") {
    return (
      <PlanListBody
        threadId={threadId}
        setPlanModalContent={setPlanModalContent}
      />
    )
  }

  if (!projectPath) return <NoFolderEmptyState />

  if (kind === "terminal") {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <ErrorBoundary label="Terminal">
          <TerminalPanel
            threadId={threadId}
            open
            onClose={onCloseToChat}
            cwd={projectPath}
            mode="agent"
            variant="fill"
          />
        </ErrorBoundary>
      </div>
    )
  }

  if (kind === "diff") {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <DiffPanel
          open
          onClose={onCloseToChat}
          cwd={projectPath}
          threadId={threadId}
          initialDiff={initialDiff}
          reviewMode={affectUI ? "expandable" : undefined}
          onOpenFile={affectUI ? setEditingFile : undefined}
          onOpenGit={affectUI ? () => onOpenTab("git") : undefined}
        />
      </div>
    )
  }

  if (kind === "git") {
    return (
      <div className="h-full min-h-0">
        <ErrorBoundary label="Git">
          {affectUI ? (
            <WorkspaceGit
              cwd={projectPath}
              threadId={threadId}
              openFile={setEditingFile}
              openFiles={() => onOpenTab("files")}
            />
          ) : (
            <GitPanel cwd={projectPath} appMode="agent" />
          )}
        </ErrorBoundary>
      </div>
    )
  }

  // files
  const openFile = (file: string) =>
    setEditingFile(resolveWorkspaceFilePath(projectPath, file))
  if (affectUI) {
    return (
      <div data-live-workspace="" className="h-full min-h-0 overflow-hidden">
        <LiveWorkspaceFiles
          projectPath={projectPath}
          openFile={openFile}
          openGit={() => onOpenTab("git")}
          review={(target) => {
            setInitialDiff(target)
            onOpenTab("diff")
          }}
        />
      </div>
    )
  }
  return (
    <div className="h-full min-h-0 overflow-y-auto p-2">
      <ProjectFileTree
        projectPath={projectPath}
        defaultOpen
        onFileSelect={openFile}
      />
    </div>
  )
}
