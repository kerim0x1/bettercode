import { useMemo, useRef } from "react"
import { Files, Folders, GitBranch, Globe, Search } from "lucide-react"
import { formatByteSize } from "@betterc0de/schema/output-bounds"
import { Button } from "@/components/ui/button"
import { ProjectFolderIcon } from "@/components/file-tree/project-tree-header"
import { GitCopyButton } from "@/components/git-panel/git-copy-button"
import { useChatStore } from "@/lib/chat-store"
import { usePreferencesStore } from "@/lib/preferences-store"
import { buildCodebaseOverview } from "@/lib/codebase-overview"
import type { EditorDiffTarget } from "@/lib/editor-diff"
import type { WorkspaceMapFile } from "@/services/backend/workspaceApi"
import { useWorkspaceRepoMap } from "@/preview/live-workspace-repo-map"
import { FileGlyph } from "@/preview/patch-ui"
import { RepoMapPanel } from "@/preview/repo-map-panel"
import { repoPath } from "@/preview/repo-map-layout"
import "./codebase-overview.css"

interface CodebaseOverviewProps {
  projectPath: string
  onOpenFile: (relativePath: string) => void
  onOpenBrowser: () => void
  onReviewFile: (target: EditorDiffTarget) => void
}

// Derive the project details from the same inventory as the map. Count each
// ancestor only once, including intermediate directories without direct files.
function projectDetails(files: WorkspaceMapFile[]) {
  const directories = new Set<string>()
  const entries = files.map((file) => {
    const path = repoPath(file.path)
    let end = path.lastIndexOf("/")
    while (end > 0) {
      const parent = path.slice(0, end)
      if (directories.has(parent)) break
      directories.add(parent)
      end = path.lastIndexOf("/", end - 1)
    }
    return { path, name: file.name, is_dir: false }
  })
  for (const path of directories) {
    entries.push({
      path,
      name: path.slice(path.lastIndexOf("/") + 1),
      is_dir: true,
    })
  }
  return buildCodebaseOverview(entries)
}

export function CodebaseOverview({
  projectPath,
  onOpenFile,
  onOpenBrowser,
  onReviewFile,
}: CodebaseOverviewProps) {
  const threadId = useChatStore((s) => s.activeThreadId)
  const scroller = useRef<HTMLElement>(null)
  const { inventory, panel, loading, notice } = useWorkspaceRepoMap({
    projectPath,
    threadId,
    openFile: onOpenFile,
    review: onReviewFile,
  })
  const details = useMemo(
    () => inventory && projectDetails(inventory.files),
    [inventory]
  )
  const folderName =
    inventory?.rootName ||
    repoPath(projectPath).split("/").filter(Boolean).at(-1) ||
    projectPath
  const shortcut =
    typeof navigator !== "undefined" &&
    /Mac|iPhone|iPad/.test(navigator.platform)
      ? "⌘ P"
      : "Ctrl P"

  return (
    <section
      ref={scroller}
      aria-label="Workspace overview"
      className="workspace-overview"
    >
      <div className="workspace-overview-content">
        <header className="workspace-overview-header">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <ProjectFolderIcon path={projectPath} open />
              <h2 className="truncate" title={folderName}>
                {folderName}
              </h2>
              {panel?.branch && (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  className="workspace-overview-branch"
                  title={panel.branch}
                  aria-label={`Open Git for ${panel.branch}`}
                  onClick={() =>
                    usePreferencesStore.getState().setMultiple({
                      sidebarOpen: true,
                      editorSidebarView: "source-control",
                    })
                  }
                >
                  <GitBranch className="size-3.5" aria-hidden />
                  <span className="truncate">{panel.branch}</span>
                </Button>
              )}
            </div>
            <div className="workspace-overview-path">
              <p
                className="truncate font-mono text-[11px] select-text"
                title={projectPath}
              >
                {projectPath}
              </p>
              <GitCopyButton value={projectPath} label="Copy workspace path" />
            </div>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-label="Quick open"
            title={"Quick open (" + shortcut + ")"}
            onClick={() =>
              window.dispatchEvent(new Event("betterc0de:open-quick-open"))
            }
          >
            <Search />
            <span>Quick open</span>
            <kbd>{shortcut}</kbd>
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            title="Browser preview"
            aria-label="Browser preview"
            onClick={onOpenBrowser}
          >
            <Globe />
            <span>Preview</span>
          </Button>
        </header>
        {inventory && panel && details ? (
          <>
            <div className="workspace-overview-metrics">
              <span>
                <Files />
                {details.totalFiles.toLocaleString()}{" "}
                {details.totalFiles === 1 ? "file" : "files"}
              </span>
              <span>
                <Folders />
                {details.totalFolders.toLocaleString()}{" "}
                {details.totalFolders === 1 ? "folder" : "folders"}
              </span>
              <span>{formatByteSize(inventory.totalBytes)}</span>
              {details.frameworkHints.map((hint) => (
                <span key={hint.label} title={hint.detail}>
                  {hint.label}
                </span>
              ))}
            </div>
            <RepoMapPanel {...panel} editorViewport={scroller} />
            {details.keyFiles.length > 0 && (
              <div
                className="workspace-entry-points"
                role="group"
                aria-label="Key files"
              >
                <h3>Key files</h3>
                {details.keyFiles.map((file) => (
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    key={file.path}
                    title={file.path + " · " + file.reason}
                    onClick={() => onOpenFile(file.path)}
                  >
                    <FileGlyph name={file.path} size={15} />
                    {file.name}
                  </Button>
                ))}
              </div>
            )}
            {details.languages.length > 0 && (
              <footer className="workspace-languages">
                <div aria-hidden="true">
                  {details.languages.map(({ label, percent }) => (
                    <i key={label} style={{ width: percent + "%" }} />
                  ))}
                </div>
                <ul aria-label="File types">
                  {details.languages.map(({ label, count, percent }) => (
                    <li
                      key={label}
                      title={
                        count.toLocaleString() +
                        (count === 1 ? " file" : " files")
                      }
                    >
                      {label} <span>{percent}%</span>
                    </li>
                  ))}
                </ul>
              </footer>
            )}
          </>
        ) : loading ? (
          <div className="workspace-mapping" role="status">
            <div aria-hidden className="motion-safe:animate-pulse">
              <i />
              <i />
              <i />
              <i />
              <i />
              <i />
            </div>
            Mapping project files…
          </div>
        ) : (
          notice
        )}
      </div>
    </section>
  )
}
