import {
  HoverCard,
  HoverCardTrigger,
  HoverCardContent,
} from "@/components/ui/hover-card"
import { MENU_PANEL } from "@/components/ui/menu-chrome"
import { useEffect, useState, type ComponentPropsWithoutRef } from "react"
import { ProviderIcon } from "@/components/provider-icon"
import { parseContextTokenLabel } from "@/lib/auto-thread-compaction"
import { formatRunningElapsed } from "@/lib/chat/running-selectors"
import { usePreferencesStore } from "@/lib/preferences-store"
import {
  CompactDetails,
  CompactMeta,
  compactModel,
  TaskHeading,
} from "./compact-info"
import { statusLabels, type CompactStatus } from "./compact-status"
import { sampleWorkspace, useDemo, type Example } from "./demo"
import { sampleModelInfo } from "./demo-providers"
import { useSampleSelection } from "./sample-context"
import { sampleTab } from "./sample-panes"

function Elapsed({ start }: { start: number }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  return (
    <time className="compact-elapsed">{formatRunningElapsed(start, now)}</time>
  )
}

export function CompactSample({
  button,
  card = false,
  details,
  id,
  entry,
  status,
  start,
}: {
  button: ComponentPropsWithoutRef<"button">
  card?: boolean
  details?: Pick<
    ComponentPropsWithoutRef<typeof HoverCard>,
    "open" | "onOpenChange"
  >
  id: number
  entry: Example
  status: CompactStatus
  start: number
}) {
  const selection = useSampleSelection(sampleTab(id).id)
  const modelId = usePreferencesStore(
    (s) => selection?.selectedModel ?? s.selectedModel
  )
  const providerId = usePreferencesStore(
    (s) => selection?.selectedProviderId ?? s.selectedProviderId
  )
  const info = sampleModelInfo(providerId, modelId)
  const model = compactModel(modelId, providerId, info?.name)
  const max = parseContextTokenLabel(info?.context)
  const turns = useDemo((s) => s.turns[id])
  // Sample turns have no provider events. Keep the estimate in this demo only.
  const textLength = (turns ?? []).reduce(
    (n, t) => n + t.question.length + t.answer.length,
    0
  )
  const base =
    entry.contextTokens ||
    Math.ceil((entry.prompt.length + entry.result.length) / 4)
  const used = Math.min(max ?? Infinity, base + Math.ceil(textLength / 4))
  const usage = { usedTokens: used, maxTokens: max }
  const workspace = sampleWorkspace(entry)
  return (
    <HoverCard openDelay={420} closeDelay={100} {...details}>
      <HoverCardTrigger asChild>
        <button {...button} data-task-entry={card ? "cards" : "compact"}>
          {!card && (
            <ProviderIcon
              provider={model.icon}
              className="compact-provider size-3.5"
            />
          )}
          <TaskHeading title={entry.title} card={card} status={status}>
            {status === "working" ? (
              <Elapsed start={start} />
            ) : (
              <time>{entry.time}</time>
            )}
          </TaskHeading>
          <CompactMeta
            name={model.name}
            usage={usage}
            workspace={workspace}
            cardProvider={card ? model.icon : undefined}
            showFolderIcon={false}
          />
        </button>
      </HoverCardTrigger>
      <HoverCardContent
        side="right"
        align="start"
        sideOffset={10}
        collisionPadding={10}
        className={MENU_PANEL}
      >
        <CompactDetails
          title={entry.title}
          model={model}
          workspace={workspace}
          usage={usage}
          activity={
            status === "working" ? (
              <>
                In progress · <Elapsed start={start} />
              </>
            ) : (
              statusLabels[status]
            )
          }
        />
      </HoverCardContent>
    </HoverCard>
  )
}
