import {
  Activity,
  FileDiff,
  Globe,
  ListChecks,
  Play,
  SquareTerminal,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { useThreadPersistedPlans } from "@/hooks/use-chat-streaming-state"
import { useThreadHasTranscript } from "@/lib/chat/thread-derived"
import { findComposerTextarea, setComposerInput } from "@/lib/composer-input"
import { usePreferencesStore, type WorkspaceTab } from "@/lib/preferences-store"
import { useDemo } from "./demo"

function openWorkspace(workspaceTab: WorkspaceTab) {
  usePreferencesStore.getState().setMultiple({
    rightSidebarOpen: true,
    workspaceTab,
    ...(workspaceTab === "terminal" ? { terminalOpen: false } : {}),
  })
  useDemo.setState({ mobile: "right" })
}

// Keep any unsaved text, including edits that haven't reached the draft store.
// The user can adjust the request before sending it through the usual composer.
function suggestTests(threadId: string) {
  const field = findComposerTextarea(threadId)
  if (!field) return
  const request = "Run the relevant tests and summarize the results."
  const current = field.value
  if (current.endsWith(request)) {
    field.focus()
    return
  }
  setComposerInput(field, current ? `${current}\n${request}` : request, true)
}

/** The column activates its own pane on focus or pointer down. */
export function LiveQuickActions({
  threadId,
  projectPath,
}: {
  threadId: string | null
  projectPath?: string | null
}) {
  const hasTranscript = useThreadHasTranscript(threadId)
  const plans = useThreadPersistedPlans(threadId)
  if (!threadId || !hasTranscript) return null
  return (
    <div
      className="sample-replies"
      role="group"
      aria-label="Conversation actions"
      data-live-actions=""
    >
      {projectPath && (
        <>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            title="Review changes"
            onClick={() => openWorkspace("diff")}
          >
            <FileDiff /> <span>Review changes</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            title="Add a test request to the draft"
            onClick={() => suggestTests(threadId)}
          >
            <Play /> <span>Run tests</span>
          </Button>
        </>
      )}
      <Button
        type="button"
        variant="ghost"
        size="xs"
        title="Open preview"
        onClick={() => openWorkspace("browser")}
      >
        <Globe /> <span>Open preview</span>
      </Button>
      {plans.length > 0 && (
        <Button
          type="button"
          variant="ghost"
          size="xs"
          title="Plan"
          onClick={() => openWorkspace("plan")}
        >
          <ListChecks /> <span>Plan</span>
        </Button>
      )}
      {projectPath && (
        <Button
          type="button"
          variant="ghost"
          size="xs"
          title="Terminal"
          onClick={() => openWorkspace("terminal")}
        >
          <SquareTerminal /> <span>Terminal</span>
        </Button>
      )}
      <Button
        type="button"
        variant="ghost"
        size="xs"
        title="Activity"
        onClick={() => openWorkspace("activity")}
      >
        <Activity /> <span>Activity</span>
      </Button>
    </div>
  )
}
