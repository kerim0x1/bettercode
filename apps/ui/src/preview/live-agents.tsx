import { ArrowLeft, Network, UsersRound, Workflow } from "lucide-react"
import { Button } from "@/components/ui/button"
import { AutomationsPage } from "@/components/automations/automations-page"
import type { UiProvider } from "@/lib/provider-types"
import { LiveFleet } from "./live-fleet"
import { LiveRoster } from "./live-roster"
import { LiveWorkflow } from "./live-workflow"
import "./live-agents.css"

const pages = [
  ["fleet", "Fleet", Network],
  ["agents", "Agents", UsersRound],
  ["workflow", "Workflows", Workflow],
] as const

type Page = (typeof pages)[number][0]
export interface LiveAgentsProps {
  page: Page
  providers: UiProvider[]
  onPage: (page: Page) => void
  onClose: () => void
  onNewThread: () => void
}

export default function LiveAgents(props: LiveAgentsProps) {
  const { page, onClose, onPage } = props
  return (
    <div className="live-agents flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background text-foreground">
      <nav
        aria-label="Agent workspace"
        className="flex shrink-0 flex-wrap items-center gap-1 border-b border-border/50 p-2"
      >
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label="Back to chat"
          onClick={onClose}
        >
          <ArrowLeft />
        </Button>
        {pages.map(([key, title, Icon]) => (
          <Button
            key={key}
            size="sm"
            variant={page === key ? "secondary" : "ghost"}
            className="h-7 px-2 text-xs"
            aria-current={page === key ? "page" : undefined}
            onClick={() => onPage(key)}
          >
            <Icon /> {title}
          </Button>
        ))}
      </nav>
      {page === "fleet" && <LiveFleet {...props} />}
      {page === "agents" && <LiveRoster {...props} />}
      {page === "workflow" && (
        <AutomationsPage Workflow={LiveWorkflow} onClose={onClose} />
      )}
    </div>
  )
}
