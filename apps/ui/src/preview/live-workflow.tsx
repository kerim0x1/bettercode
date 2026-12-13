import { useState } from "react"
import {
  describeAutomationSchedule,
  type AutomationRun,
  type AutomationView,
} from "@betterc0de/schema"
import { MessageSquare, Pencil } from "lucide-react"
import {
  RUN_STATUS_PRESENTATION,
  RUN_TRIGGER_LABELS,
  formatAutomationMoment,
  formatNextRun,
  projectFolderName,
} from "@/lib/automations"
import { displayModelName } from "@/lib/model-display-name"
import { FlowCanvas } from "./flow-canvas"
import type { NodeInfo } from "./flow-data"
import "./flow.css"

// The automation contract has one trigger and one prompt. A run is an
// observation of that automation, never a second action or a simulated step.
export function workflowGraph(automation: AutomationView, now: Date) {
  const { trigger, lastRun, enabled } = automation
  const webhook = trigger.type === "webhook"
  const items: NodeInfo[] = [
    {
      name: webhook ? "Webhook" : describeAutomationSchedule(trigger.schedule),
      group: "Trigger",
      detail: formatNextRun(automation, now),
      model: webhook ? "Webhook" : "Schedule",
      x: 0,
      y: 30,
      parent: -1,
      via: "",
    },
    {
      name: automation.name,
      group: "Agent",
      detail: automation.prompt,
      model: displayModelName(automation.modelId),
      x: 266,
      y: 30,
      parent: 0,
      via: "",
    },
  ]
  const states = [
    !enabled
      ? "Paused"
      : webhook || automation.nextRunAt
        ? "Ready"
        : "No upcoming run",
    automation.running ? "Running" : enabled ? "Ready" : "Paused",
  ]
  if (lastRun) {
    items.push({
      name: lastRun.threadTitle || RUN_TRIGGER_LABELS[lastRun.trigger],
      group: "Latest run",
      detail: lastRun.error || projectFolderName(automation.projectPath),
      model: formatAutomationMoment(lastRun.startedAt, now),
      x: 532,
      y: 30,
      parent: 1,
      via: "",
    })
    states.push(RUN_STATUS_PRESENTATION[lastRun.status].label)
  }
  return { items, states }
}

export function LiveWorkflow({
  automation,
  now,
  onEdit,
  onOpenChat,
}: {
  automation: AutomationView
  now: Date
  onEdit: () => void
  onOpenChat: (run: AutomationRun) => void
}) {
  const [picked, select] = useState(0)
  const { items, states } = workflowGraph(automation, now)
  const index = Math.min(picked, items.length - 1)
  const current = items[index]!
  const run = automation.lastRun
  return (
    <section
      data-flow="ai-chat-workflow"
      data-live-flow=""
      aria-label="Workflow"
      className="overflow-hidden rounded-xl border border-border/60"
    >
      <div className="flow-viewport">
        <div className="flow-stage">
          <FlowCanvas
            page="ai-chat-workflow"
            stackNarrow
            items={items}
            states={states}
            selected={index}
            select={select}
            skipped={false}
          >
            {index < 2 ? (
              <button onClick={onEdit}>
                <Pencil /> {index === 0 ? "Edit trigger" : "Edit agent"}
              </button>
            ) : (
              run?.threadId && (
                <button onClick={() => onOpenChat(run)}>
                  <MessageSquare /> Open chat
                </button>
              )
            )}
          </FlowCanvas>
        </div>
        <div
          aria-live="polite"
          className="grid gap-1 border-t border-border/60 bg-card px-4 py-3 text-xs wrap-anywhere text-card-foreground"
        >
          <strong className="font-medium">
            {current.group} · {current.name} · {states[index]}
          </strong>
          <span className="max-h-24 overflow-y-auto whitespace-pre-wrap text-muted-foreground">
            {current.model} · {current.detail}
          </span>
        </div>
      </div>
    </section>
  )
}
