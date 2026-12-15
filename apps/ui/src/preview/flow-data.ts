import type { StudioPage } from "./studio-store"
export type FlowType = Exclude<StudioPage, "agents">
export type FlowState =
  | "Done"
  | "Running"
  | "Needs you"
  | "Paused"
  | "Queued"
  | "Ready"
  | "Failed"
  | "Stopped"
  | "Set up"
export type NodeInfo = {
  configured?: boolean
  name: string
  group: string
  detail: string
  model: string
  x: number
  y: number
  parent: number
  via: string
}
export const flows: Record<FlowType, string> = {
  "ai-chat-agents": "Prepare the Q4 board report",
  "ai-chat-workflow": "Weekly content posts",
  "agent-orchestration": "Market research",
  "workflow-builder": "Customer onboarding",
}
export const palette = {
  Triggers: ["New signup", "Document upload", "Schedule", "Webhook"],
  Tools: [
    "AI Agent",
    "HTTP request",
    "Calculation",
    "File parser",
    "Validation",
  ],
  Logic: ["Branch", "Merge", "Wait", "Loop"],
  Actions: ["Database", "Notification", "Send email", "Webhook call", "End"],
}

function node(
  name: string,
  group: string,
  detail: string,
  model: string,
  x: number,
  y: number,
  parent = -1,
  via = ""
): NodeInfo {
  return { name, group, detail, model, x, y, parent, via }
}
const workflowExamples: Record<FlowType, NodeInfo[]> = {
  "ai-chat-agents": [
    node("Orchestrator", "Lead", "Plans and delegates", "Opus 5.5", 420, 12),
    node("Research", "Research", "Pulls the numbers", "Sonnet 5.5", 0, 244, 0),
    node("Analyst", "Analysis", "Builds the charts", "Sonnet 5.5", 280, 244, 0),
    node("Writer", "Writing", "Drafts the slides", "Sonnet 5.5", 560, 244, 0),
    node("Publisher", "Review", "Checks the report", "Haiku 5", 840, 244, 0),
  ],
  "ai-chat-workflow": [
    node(
      "Every Monday 9:00",
      "Ingest",
      "Starts the run each week",
      "Schedule",
      0,
      32
    ),
    node(
      "Read content ideas",
      "",
      "Reads rows marked Idea",
      "Google Sheets",
      298,
      32,
      0
    ),
    node(
      "Ask for a brief",
      "Follow-up",
      "Drafts a note for the owner",
      "Gmail",
      626,
      208,
      1,
      "no brief"
    ),
    node(
      "Write post",
      "Generate",
      "A post for each idea",
      "Sonnet 5.5",
      626,
      32,
      1,
      "with brief"
    ),
    node(
      "Check post",
      "",
      "Length, hashtags and links",
      "Validation",
      924,
      32,
      3
    ),
    node(
      "Write back + schedule",
      "Schedule",
      "Sets the post, date and status",
      "Google Sheets",
      1250,
      32,
      4,
      "passed"
    ),
    node(
      "Flag for review",
      "Review",
      "Sends drafts to #content",
      "Slack",
      1250,
      208,
      4,
      "failed"
    ),
  ],
  "workflow-builder": [
    node(
      "New signup",
      "Trigger",
      "When a user signs up",
      "auth.user_created",
      184,
      29
    ),
    node(
      "Classify customer",
      "Agent",
      "Classifies plan and size",
      "Opus 5.5",
      184,
      190,
      0
    ),
    node(
      "Enrich company",
      "Tool",
      "Looks up company details",
      "HTTP request",
      184,
      351,
      1
    ),
    node("Branch", "Logic", "Plan equals Pro", "2 paths", 184, 512, 2),
    node("Notify team", "Action", "Post to #sales", "Slack", 4, 696, 3, "YES"),
    node(
      "Create record",
      "Action",
      "Add a new customer",
      "Database",
      364,
      696,
      3,
      "NO"
    ),
    node(
      "Document upload",
      "Trigger",
      "Choose a document source",
      "PDF · DOCX",
      544,
      29
    ),
  ],
  "agent-orchestration": [
    node(
      "Orchestrator",
      "Orchestrator",
      "Write the Q4 market report",
      "Opus 5.5",
      574,
      28
    ),
    node(
      "Researcher",
      "Research",
      "Find sales data by region",
      "Sonnet 5.5",
      0,
      195,
      0
    ),
    node(
      "Data analyst",
      "Analysis",
      "Estimate growth by segment",
      "GPT-6",
      287,
      195,
      0
    ),
    node(
      "Web search",
      "Research",
      "Find official sales figures",
      "Gemini 3.8",
      24,
      338,
      1
    ),
    node(
      "Page reader",
      "Research",
      "Read the top 18 sources",
      "Gemini 3.8",
      48,
      481,
      3
    ),
    node(
      "Filings reader",
      "Analysis",
      "Extract revenue and margins",
      "Sonnet 5.5",
      311,
      338,
      2
    ),
    node(
      "Market sizing",
      "Analysis",
      "Estimate regional totals",
      "GPT-6 mini",
      311,
      481,
      2
    ),
    node(
      "Competitor scan",
      "Research",
      "Compare pricing and reach",
      "GPT-6 mini",
      24,
      624,
      1
    ),
    node(
      "Pricing scraper",
      "Research",
      "Collect list prices",
      "Gemini 3.8",
      48,
      767,
      7
    ),
    node(
      "Chart builder",
      "Analysis",
      "Render six charts",
      "Sonnet 5.5",
      311,
      624,
      2
    ),
    node(
      "Outline",
      "Writing",
      "Plan report sections",
      "Sonnet 5.5",
      598,
      338,
      11
    ),
    node(
      "Writer",
      "Writing",
      "Draft findings with sources",
      "Opus 5.5",
      574,
      195,
      0
    ),
    node(
      "Section drafter",
      "Writing",
      "Write sections one to six",
      "Sonnet 5.5",
      598,
      481,
      11
    ),
    node(
      "Fact-checker",
      "Review",
      "Check every number and quote",
      "Sonnet 5.5",
      861,
      195,
      0
    ),
    node(
      "Claim check",
      "Review",
      "Compare 58 claims to sources",
      "GPT-6 mini",
      885,
      338,
      13
    ),
    node(
      "Claim check · retry",
      "Review",
      "Check 17 remaining claims",
      "GPT-6 mini",
      885,
      481,
      13
    ),
    node(
      "Reviewer",
      "Review",
      "Read the final report",
      "Opus 5.5",
      1148,
      195,
      0
    ),
  ],
}

export function graphFor(page: FlowType): NodeInfo[] {
  return workflowExamples[page].map((item) => ({ ...item }))
}
export const demoTiming = (i: number) => ({
  time:
    i === 0
      ? 95
      : ([41, 59, 12, 7, 20, 25, 36, 17, 11, 8, 51, 13, 11, 9, 12, 21][i - 1] ??
        15),
  cost:
    [
      0.14, 0.41, 0.62, 0.06, 0.04, 0.19, 0.04, 0.08, 0.03, 0.08, 0.05, 0.39,
      0.07, 0.13, 0.03, 0.01, 0.15,
    ][i] ?? 0.03,
})
export function layout(page: FlowType) {
  return page === "ai-chat-agents"
    ? { w: 250, h: 154 }
    : page === "workflow-builder"
      ? { w: 272, h: 113 }
      : { w: 222, h: 106 }
}
export function wire(
  page: FlowType,
  from: NodeInfo,
  to: NodeInfo,
  stacked = false
) {
  const { w, h } = layout(page)
  const side = page === "ai-chat-workflow" && !stacked
  const nested = page === "agent-orchestration" && to.parent > 0
  const x = from.x + (side ? w : nested ? 10 : w / 2)
  const y = from.y + (side ? h / 2 : h)
  const endX = to.x + (side || nested ? 0 : w / 2)
  const endY = to.y + (side || nested ? h / 2 : 0)
  const mid = (endY + y) / 2
  const path = side
    ? "M" + x + " " + y + " H" + (x + 24) + " V" + endY + " H" + endX
    : nested
      ? "M" + x + " " + y + " V" + endY + " H" + endX
      : "M" + x + " " + y + " V" + mid + " H" + endX + " V" + endY
  return { x, y, endX, endY, path }
}

export type RunPhase = "idle" | "running" | "paused" | "stopped" | "done"
export function flowStates(
  page: FlowType,
  items: NodeInfo[],
  tick: number,
  phase: RunPhase,
  blocked: boolean
): FlowState[] {
  const trace = page === "agent-orchestration"
  const board = page === "ai-chat-agents"
  const running =
    phase === "paused" ? "Paused" : phase === "stopped" ? "Stopped" : "Running"
  return items.map((item, i) => {
    if (phase === "idle")
      return item.name === "Document upload" && !item.configured
        ? "Set up"
        : "Ready"
    if (trace && i === 14 && tick >= 11) return "Failed"
    if (phase === "done") return "Done"
    if (board && i === 1 && blocked && phase === "running") return "Needs you"
    if ((board || trace) && i === 0) return running
    if (trace && tick >= 11) {
      if (i === 11 && tick === 11 && phase === "running") return "Needs you"
      if ((i === 13 || i === 15) && tick <= 15) return running
    }
    return i < tick ? "Done" : i === tick ? running : "Queued"
  })
}

export function draftNode(
  items: NodeInfo[],
  after: number,
  name: string,
  section: string
): NodeInfo {
  const trigger = section === "Triggers"
  const previous = items[after]!
  const group = trigger
    ? "Trigger"
    : name === "AI Agent"
      ? "Agent"
      : section === "Tools"
        ? "Tool"
        : section === "Logic"
          ? "Logic"
          : "Action"
  const x = trigger ? Math.max(...items.map((n) => n.x)) + 324 : previous.x
  let y = trigger ? 29 : previous.y + 174
  while (items.some((n) => Math.abs(n.y - y) < 155 && Math.abs(n.x - x) < 304))
    y += 174
  return node(
    name,
    group,
    "Configure this step",
    group === "Agent" ? "Opus 5.5" : section,
    x,
    y,
    trigger ? -1 : after
  )
}

export function removeLeaf(items: NodeInfo[], index: number): NodeInfo[] {
  if (!index || items.length <= 1 || items.some((n) => n.parent === index))
    return items
  return items
    .filter((_, i) => i !== index)
    .map((n) => (n.parent > index ? { ...n, parent: n.parent - 1 } : n))
}
