import { lazy, Suspense, useState } from "react"
import { ErrorBoundary } from "@/components/error-boundary"
import { GitPanel } from "@/components/git-panel"
import type { EditorDiffTarget } from "@/lib/editor-diff"
import { resolveWorkspaceFilePath } from "@/lib/editor-path"

const DiffPanel = lazy(() =>
  import("@/components/diff-panel").then((module) => ({
    default: module.DiffPanel,
  }))
)

/** Keep Git mounted while reviewing a file so the commit draft survives. */
export default function WorkspaceGit({
  cwd,
  threadId,
  openFile,
  openFiles,
}: {
  cwd: string
  threadId: string | null
  openFile: (path: string) => void
  openFiles: () => void
}) {
  const [target, setTarget] = useState<EditorDiffTarget>()
  return (
    <>
      <GitPanel
        cwd={cwd}
        appMode="agent"
        onOpenChange={(path, source) => {
          if (path.endsWith("/")) return openFiles()
          if (source) setTarget({ cwd, path, source })
          else openFile(resolveWorkspaceFilePath(cwd, path))
        }}
      />
      {target && (
        <ErrorBoundary label="Review changes">
          <Suspense
            fallback={
              <p role="status" className="p-4 text-xs text-muted-foreground">
                Loading changes…
              </p>
            }
          >
            <DiffPanel
              open
              cwd={cwd}
              threadId={threadId}
              fileTarget={target}
              onClose={() => setTarget(undefined)}
              reviewMode="dialog"
              onOpenFile={openFile}
            />
          </Suspense>
        </ErrorBoundary>
      )}
    </>
  )
}
