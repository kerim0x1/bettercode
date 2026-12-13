import { create } from "zustand"
import type { CompactStatus } from "./compact-status"

const fleetSignals = {
  running: "working",
  waiting: "approval",
  failed: "error",
  queued: "idle",
  stopped: "paused",
  done: "done",
} as const satisfies Record<FleetStatus, CompactStatus>

export function fleetProvider(model: string) {
  if (model.startsWith("GPT")) return "OpenAI"
  if (model.startsWith("Gemini")) return "Gemini"
  return "Claude"
}

export function fleetTeam(agents: FleetLead[], id: string) {
  return agents.find(
    (lead) => lead.id === id || lead.children.some((task) => task.id === id)
  )
}

export function findFleetAgent(agents: FleetLead[], id: string) {
  const team = fleetTeam(agents, id)
  if (!team) return
  return team.id === id
    ? summarizeBranch(team)
    : team.children.find((task) => task.id === id)
}

export function fleetSignal(agent: FleetTask | FleetBranch) {
  const issue = "children" in agent ? agent.attention : undefined
  return fleetSignals[issue?.status ?? agent.status]
}

export function fleetProgress(task: FleetTask | FleetBranch) {
  if ("children" in task) {
    const { children, attention, done } = task
    const progress =
      done === children.length
        ? "All " + done + " sub-agents have finished."
        : done +
          " of " +
          children.length +
          " sub-agents " +
          (done === 1 ? "has" : "have") +
          " finished."
    if (attention)
      return (
        progress +
        " " +
        attention.name +
        (attention.status === "failed"
          ? " failed. "
          : " needs your approval. ") +
        (attention.message ?? "")
      )
    const running = children
      .filter((child) => child.status === "running")
      .map((child) => child.name)
    if (!running.length) return progress
    return (
      progress +
      " " +
      running.join(" and ") +
      (running.length === 1 ? " is" : " are") +
      " still working."
    )
  }
  if (task.message) return task.message
  if (task.status === "done")
    return "All " + task.steps.length + " steps are complete."
  if (task.status === "stopped")
    return "This task was stopped after " + task.completed + " completed steps."
  if (task.status === "queued")
    return "I’m waiting for the team to finish the previous tasks."
  return (
    task.completed +
    " of " +
    task.steps.length +
    " steps complete. Current step — “" +
    task.steps[task.completed] +
    "”."
  )
}

export type FleetStatus =
  | "running"
  | "done"
  | "waiting"
  | "failed"
  | "queued"
  | "stopped"
export type FleetAction = "Approve" | "Reject" | "Retry" | "Dismiss"

type Agent = {
  id: string
  name: string
  model: string
  work: string
  tools: string[]
  cents: number
  seconds: number
}

export type FleetTask = Agent & {
  status: FleetStatus
  steps: string[]
  completed: number
  update?: string
  message?: string
  restartedAt?: number
}

export type FleetLead = Agent & { children: FleetTask[] }

// Costs belong to individual agents. All branch and workspace totals are derived.
export const sampleFleet: FleetLead[] = [
  {
    id: "launch",
    name: "Launch lead",
    model: "Opus 5.5",
    work: "Ship the new pricing page by Friday",
    tools: ["Slack", "Notion", "GitHub"],
    cents: 47,
    seconds: 840,
    children: [
      {
        id: "plans",
        name: "Plan research",
        model: "Gemini 3.8 Pro",
        work: "Compare five competitors’ plans",
        update:
          "I compared the five plans in Notion, including annual discounts and the features in each tier.",
        tools: ["Notion"],
        cents: 35,
        seconds: 326,
        status: "done",
        completed: 3,
        steps: [
          "Collect the five pricing pages",
          "Normalize annual discounts",
          "Save the comparison in Notion",
        ],
      },
      {
        id: "copy",
        name: "Pricing copy",
        model: "Sonnet 5.5",
        work: "Finalize the annual plan offer",
        tools: ["Notion", "Slack"],
        cents: 18,
        seconds: 511,
        status: "waiting",
        completed: 2,
        message:
          "The brief lists a 20% discount for annual plans. Use that figure in the pricing headline?",
        steps: [
          "Read the launch brief",
          "Draft three pricing headlines",
          "Confirm the annual discount",
        ],
      },
      {
        id: "page",
        name: "Page builder",
        model: "GPT-6 Sol",
        work: "Build the plan comparison table",
        update:
          "The plan cards are in place. I’m wiring up the monthly and annual prices before I check the mobile layout.",
        tools: ["Figma", "GitHub"],
        cents: 81,
        seconds: 410,
        status: "running",
        completed: 2,
        steps: [
          "Load the desktop frame",
          "Implement the plan cards",
          "Add the billing toggle",
          "Check the mobile layout",
        ],
      },
      {
        id: "preview",
        name: "Preview",
        model: "GPT-6 Mini",
        work: "Validate the deployment preview",
        update:
          "The preview opened successfully. The pricing route loads on the latest deployment.",
        tools: ["Vercel"],
        cents: 10,
        seconds: 106,
        status: "done",
        completed: 2,
        steps: ["Check the preview environment", "Verify the pricing route"],
      },
    ],
  },
  {
    id: "support",
    name: "Support lead",
    model: "Sonnet 5.5",
    work: "Answer 48 tickets in the queue",
    tools: ["Linear", "Slack"],
    cents: 17,
    seconds: 1560,
    children: [
      {
        id: "triage",
        name: "Triage",
        model: "Gemini 3.8 Flash",
        work: "Sort tickets by issue and urgency",
        update:
          "I grouped all 48 tickets by product area and marked the urgent cases for the support team.",
        tools: ["Linear"],
        cents: 4,
        seconds: 300,
        status: "done",
        completed: 3,
        steps: [
          "Read 48 open tickets",
          "Group requests by product area",
          "Flag urgent tickets for support",
        ],
      },
      {
        id: "billing",
        name: "Billing",
        model: "Sonnet 5.5",
        work: "Reply to 19 invoice questions",
        update:
          "I matched the 19 tickets to their subscriptions and checked the invoice dates in Stripe. I’m drafting a reply for each customer.",
        tools: ["Stripe", "Linear"],
        cents: 50,
        seconds: 1200,
        status: "running",
        completed: 2,
        steps: [
          "Match tickets to subscriptions",
          "Check invoice dates in Stripe",
          "Draft replies for 19 customers",
          "Send drafts for review",
        ],
      },
      {
        id: "bugs",
        name: "Bug reports",
        model: "GPT-6 Mini",
        work: "Reproduce 11 reported issues",
        update:
          "I’ve grouped the duplicate reports. I’m testing the remaining issues on the latest build before I link them to GitHub.",
        tools: ["GitHub", "Linear"],
        cents: 30,
        seconds: 1080,
        status: "running",
        completed: 1,
        steps: [
          "Identify duplicate reports",
          "Reproduce issues on the latest build",
          "Link confirmed bugs to GitHub",
        ],
      },
      {
        id: "escalation",
        name: "Escalation",
        model: "Sonnet 5.5",
        work: "Hand urgent cases to the team",
        update:
          "I’ll post the handoff in Slack once the support team finishes reviewing the urgent cases.",
        tools: ["Slack"],
        cents: 0,
        seconds: 0,
        status: "queued",
        completed: 0,
        steps: ["Share the handoff in the support channel"],
      },
    ],
  },
  {
    id: "release",
    name: "Release manager",
    model: "GPT-6 Sol",
    work: "Ship version 2.4 to the App Store",
    tools: ["GitHub", "Slack"],
    cents: 12,
    seconds: 2280,
    children: [
      {
        id: "notes",
        name: "Release notes",
        model: "Sonnet 5.5",
        work: "Summarize the changes in 2.4",
        update:
          "I reviewed the merged pull requests and drafted the release notes for version 2.4.",
        tools: ["GitHub"],
        cents: 9,
        seconds: 229,
        status: "done",
        completed: 2,
        steps: [
          "Collect merged pull requests",
          "Draft the version 2.4 release notes",
        ],
      },
      {
        id: "build",
        name: "Build checks",
        model: "GPT-6 Sol",
        work: "Verify the signed app bundle",
        tools: ["GitHub"],
        cents: 24,
        seconds: 942,
        status: "failed",
        completed: 1,
        message:
          "The build runner timed out while downloading the signed bundle. Retry the download?",
        steps: [
          "Locate the 2.4 release build",
          "Download the signed bundle",
          "Verify the signature",
        ],
      },
      {
        id: "qa",
        name: "Regression tests",
        model: "Opus 5.5",
        work: "Test the upgrade from version 2.3",
        update:
          "Version 2.3 is installed. I’m running the upgrade tests and will record the results in Linear.",
        tools: ["GitHub", "Linear"],
        cents: 15,
        seconds: 489,
        status: "running",
        completed: 1,
        steps: [
          "Install the previous release",
          "Run the upgrade tests",
          "Record the results in Linear",
        ],
      },
    ],
  },
  {
    id: "market",
    name: "Market analyst",
    model: "Gemini 3.8 Pro",
    work: "Write the weekly competitor report",
    tools: ["Notion", "Slack"],
    cents: 14,
    seconds: 2520,
    children: [
      {
        id: "signals",
        name: "Researcher",
        model: "Gemini 3.8 Flash",
        work: "Review competitor announcements",
        update:
          "I saved this week’s product announcements and their sources in Notion.",
        tools: ["Notion"],
        cents: 23,
        seconds: 815,
        status: "done",
        completed: 2,
        steps: [
          "Review this week’s announcements",
          "Save product updates with sources",
        ],
      },
      {
        id: "analysis",
        name: "Analyst",
        model: "GPT-6 Mini",
        work: "Compare new and previous offers",
        update:
          "I compared the updated offers with last week’s plans and recorded the price differences.",
        tools: ["Notion"],
        cents: 29,
        seconds: 998,
        status: "done",
        completed: 3,
        steps: [
          "Open last week’s comparison",
          "Identify plan changes",
          "Calculate price differences",
        ],
      },
      {
        id: "writer",
        name: "Report writer",
        model: "Sonnet 5.5",
        work: "Share key findings with the team",
        update:
          "I wrote up the findings in Notion and shared a summary with the team in Slack.",
        tools: ["Notion", "Slack"],
        cents: 16,
        seconds: 527,
        status: "done",
        completed: 2,
        steps: ["Write the report in Notion", "Share a summary in Slack"],
      },
    ],
  },
]

export type FleetBranch = ReturnType<typeof summarizeBranch>

function summarizeBranch(lead: FleetLead) {
  const { children } = lead
  const running = children.filter((task) => task.status === "running").length
  const waiting = children.filter((task) => task.status === "waiting").length
  const failed = children.filter((task) => task.status === "failed").length
  const done = children.filter((task) => task.status === "done").length
  const status: FleetStatus = done === children.length ? "done" : "running"
  const summary = waiting
    ? waiting + " needs you"
    : failed
      ? failed + " failed"
      : status === "done"
        ? "All " + done + " done"
        : running + "/" + children.length + " running"
  return {
    ...lead,
    status,
    summary,
    done,
    attention:
      children.find((task) => task.status === "waiting") ??
      children.find((task) => task.status === "failed"),
    cents: children.reduce((sum, task) => sum + task.cents, lead.cents),
  }
}

export function summarizeFleet(agents: FleetLead[]) {
  const branches = agents.map(summarizeBranch)
  const tasks = agents.flatMap((agent) => agent.children)
  return {
    branches,
    count: tasks.length,
    cents: branches.reduce((sum, branch) => sum + branch.cents, 0),
    running: [...branches, ...tasks].filter(
      (agent) => agent.status === "running"
    ).length,
    waiting: tasks.filter((task) => task.status === "waiting"),
    failed: tasks.filter((task) => task.status === "failed"),
  }
}

export const decisions = {
  waiting: ["Approve", "Reject"],
  failed: ["Retry", "Dismiss"],
} as const

export function resolveTask(
  task: FleetTask,
  action: FleetAction,
  now: number
): FleetTask {
  if (task.status === "waiting") {
    if (action === "Approve")
      return {
        ...task,
        status: "done",
        completed: task.steps.length,
        update:
          "The pricing headline now shows a 20% discount for annual plans.",
        message: undefined,
      }
    if (action === "Reject")
      return { ...task, status: "stopped", message: undefined }
  }
  if (task.status === "failed") {
    if (action === "Retry")
      return {
        ...task,
        status: "running",
        restartedAt: now,
        update:
          "I’m downloading the signed bundle again. I’ll verify the signature once the download finishes.",
        message: undefined,
      }
    if (action === "Dismiss")
      return { ...task, status: "stopped", message: undefined }
  }
  return task
}

// Keep simulated decisions across workspace switches, only for this preview window.
export const useFleet = create<{
  agents: FleetLead[]
  expanded: string | null
  startedAt: number
}>(() => ({ agents: sampleFleet, expanded: "support", startedAt: Date.now() }))

export function resolveFleetTask(id: string, action: FleetAction) {
  const now = Date.now()
  useFleet.setState(({ agents }) => ({
    agents: agents.map((lead) => ({
      ...lead,
      children: lead.children.map((task) =>
        task.id === id ? resolveTask(task, action, now) : task
      ),
    })),
  }))
}
