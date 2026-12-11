import { lazy, Suspense, useEffect, useState } from "react"
import { ErrorBoundary } from "@/components/error-boundary"

const TerminalPanel = lazy(() =>
  import("@/components/terminal-panel").then((module) => ({
    default: module.TerminalPanel,
  }))
)
const DiffPanel = lazy(() =>
  import("@/components/diff-panel").then((module) => ({
    default: module.DiffPanel,
  }))
)

/**
 * The agent-mode terminal under the chats, scoped to the active thread's
 * folder. It mounts on first open and then stays mounted while hidden, so
 * its sessions survive toggling it (title bar of the chat, Ctrl+J).
 */
export function AgentTerminal({
  threadId,
  projectPath,
  open,
  onClose,
}: {
  threadId?: string | null
  projectPath: string | null | undefined
  open: boolean
  onClose: () => void
}) {
  const [mounted, setMounted] = useState(open)
  useEffect(() => {
    if (open) setMounted(true)
  }, [open])
  if (!mounted) return null
  return (
    <ErrorBoundary label="Terminal">
      <Suspense fallback={null}>
        <TerminalPanel
          threadId={threadId}
          open={open}
          onClose={onClose}
          cwd={projectPath || undefined}
          mode="agent"
        />
      </Suspense>
    </ErrorBoundary>
  )
}

/**
 * Agent-mode bottom panels: the in-chat Terminal and the Diff viewer.
 *
 * In editor mode these live inside the editor column instead (see
 * {@link EditorModeSplitView}). Here, in agent mode, they sit below the
 * chat conversation column — each is independently togglable via the
 * chat toolbar buttons, and both get the active thread's project path
 * as cwd so they stay scoped to the thread the user is actively
 * chatting in.
 */
export function AgentTerminalDiff({
  threadId,
  projectPath,
  terminalOpen,
  setTerminalOpen,
  diffOpen,
  setDiffOpen,
}: {
  threadId?: string | null
  projectPath: string | null | undefined
  terminalOpen: boolean
  setTerminalOpen: (open: boolean) => void
  diffOpen: boolean
  setDiffOpen: (open: boolean) => void
}) {
  return (
    <>
      <AgentTerminal
        threadId={threadId}
        projectPath={projectPath}
        open={terminalOpen}
        onClose={() => setTerminalOpen(false)}
      />
      {diffOpen && (
        <Suspense fallback={null}>
          <DiffPanel
            open={diffOpen}
            onClose={() => setDiffOpen(false)}
            cwd={projectPath || undefined}
          />
        </Suspense>
      )}
    </>
  )
}
