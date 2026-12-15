import { assetUrl } from "@/lib/asset-url"
import { useAppUiStore } from "@/lib/app-ui-store"
import { Account } from "./sidebar"
import { withDemoModels } from "./demo-providers"
import { useState, useMemo } from "react"
import {
  ArrowLeft,
  Layers,
  Menu,
  MessagesSquare,
  Network,
  Plug,
  UsersRound,
  Workflow,
  X,
  type LucideIcon,
} from "lucide-react"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import type { UiProvider } from "@/lib/provider-types"
import {
  useStudio,
  showStudio,
  showIntegrations,
  type StudioPage,
} from "./studio-store"
import { useDemo, selectChat, showAgents } from "./demo"
import Integrations from "./integrations"
import { AgentRoster } from "./roster"
import { Flow } from "./flow"
import "./studio.css"
import "./integrations.css"
import "./roster.css"
import "./flow.css"

const nav: [StudioPage, string, LucideIcon][] = [
  ["agents", "Agents", UsersRound],
  ["agent-orchestration", "Orchestrations", Network],
  ["workflow-builder", "Workflows", Workflow],
  ["ai-chat-agents", "Agent chat", MessagesSquare],
  ["ai-chat-workflow", "Workflow chat", MessagesSquare],
]
export function openOrchestrator() {
  showStudio(null)
  const id = useDemo.getState().examples.findIndex((c) => c.orchestrator)
  if (id >= 0) selectChat(id)
}
export default function Studio({
  providers,
  cwd,
}: {
  providers: UiProvider[]
  cwd?: string | null
}) {
  const available = useMemo(() => withDemoModels(providers), [providers])
  const page = useStudio((s) => s.page)
  const integrations = useStudio((s) => s.integrations)
  const [mobile, menu] = useState(false)
  const assistant = page?.startsWith("ai-")
  return (
    <>
      {page && (
        <Dialog
          open
          onOpenChange={(v) => {
            if (!v) showStudio(null)
          }}
        >
          <DialogContent
            className="studio-dialog studio-frame"
            showCloseButton={false}
            data-assistant={assistant}
            data-show-nav={mobile}
            onOpenAutoFocus={(e) => e.preventDefault()}
          >
            <DialogTitle className="sr-only">
              {nav.find((item) => item[0] === page)?.[1]}
            </DialogTitle>
            <Button
              className="studio-toggle"
              variant="ghost"
              size="icon-sm"
              aria-label="Workspace menu"
              aria-expanded={mobile}
              onClick={() => menu(!mobile)}
            >
              {mobile ? <X /> : <Menu />}
            </Button>
            <nav>
              <div className="studio-brand">
                <img src={assetUrl("favicon.svg")} alt="" /> BetterC0de{" "}
                <small>Demo</small>
              </div>
              {nav.map(([key, label, Icon]) => (
                <button
                  key={key}
                  aria-current={page === key ? "page" : undefined}
                  onClick={() => {
                    menu(false)
                    showStudio(key)
                  }}
                >
                  <Icon />
                  {label}
                </button>
              ))}
              <h3>Workspace</h3>
              <button onClick={() => showIntegrations()}>
                <Plug />
                Integrations
              </button>
              <button onClick={openOrchestrator}>
                <MessagesSquare />
                Orchestrator chat
              </button>
              <button
                onClick={() => {
                  showStudio(null)
                  showAgents("Loop")
                }}
              >
                <Layers />
                Dev loop
              </button>
              <button className="studio-exit" onClick={() => showStudio(null)}>
                <ArrowLeft />
                Back to chat
              </button>
              <Account
                name=""
                user=""
                inStudio
                settings={() => useAppUiStore.getState().setSettingsOpen(true)}
              />
            </nav>
            {page === "agents" ? (
              <AgentRoster />
            ) : (
              <Flow key={page} page={page} />
            )}
          </DialogContent>
        </Dialog>
      )}
      {integrations && <Integrations providers={available} cwd={cwd} />}
    </>
  )
}
