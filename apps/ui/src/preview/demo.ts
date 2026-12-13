import { useContext } from "react"
import type { ThreadGoal } from "@betterc0de/schema"
import {
  flattenColumns,
  type PaneLayoutState,
  type PanePlacement,
} from "@/lib/pane-layout"
import {
  SampleTabContext,
  finishSampleDraft,
  initializeSampleSelection,
} from "./sample-context"
import { sampleModel } from "./demo-providers"
import {
  findFleetAgent,
  fleetProgress,
  fleetTeam,
  useFleet,
} from "./fleet-data"
import {
  activeSample,
  closeSample,
  placeSample,
  sampleId,
  sampleLayout,
  sampleTab,
} from "./sample-panes"
import { create } from "zustand"
import type { CompactStatus } from "./compact-status"
import { affectUI, demoAvailable } from "@/lib/ui-preview"
import { useAppUiStore } from "@/lib/app-ui-store"
import { usePreferencesStore } from "@/lib/preferences-store"
import type { UsageView } from "@/components/usage-page"
import type { UsageRangeId } from "@/lib/usage-overview"

export const examples = [
  {
    title: "Build a usage dashboard",
    model: "GPT-6.2 Astra",
    contextTokens: 86180,
    prompt:
      "Build a usage dashboard for Pulse. Show token usage over time and break it down by model.",
    note: "I’ll check the existing analytics components and how the app loads usage data.",
    file: "UsageChart.tsx",
    second: "ModelBreakdown.tsx",
    read: "analytics.ts",
    result:
      "The dashboard now shows daily token usage and the share for each model. Switch between 7 and 30 days in the preview to compare the totals.",
    test: "usage",
    additions: 128,
    removed: 16,
    time: "2m",
    seconds: 12,
  },
  {
    title: "Improve keyboard navigation",
    model: "Sonnet 5.5",
    contextTokens: 42940,
    prompt:
      "Let me switch between date ranges with the keyboard and keep the selected range in view.",
    note: "I’ll trace the tab order and check how the range selector handles focus.",
    file: "RangePicker.tsx",
    second: "RangePicker.test.tsx",
    read: "Tabs.tsx",
    result:
      "You can now move between ranges with the arrow keys. Tab moves focus to the next control and the selected period stays visible.",
    test: "keyboard",
    additions: 42,
    removed: 7,
    time: "18m",
    seconds: 8,
  },
  {
    title: "Review chart performance",
    model: "Gemini 3.8 Flash",
    contextTokens: 147300,
    prompt: "Can we speed up the chart when the date range changes?",
    note: "I’ll check how often the chart recalculates its data and redraws.",
    file: "ActivityChart.tsx",
    second: "useSeries.ts",
    read: "metrics.ts",
    result:
      "The chart now groups points once per date range and reuses the result on hover. The tests cover empty ranges and missing days.",
    test: "charts",
    additions: 63,
    removed: 22,
    time: "1h",
    seconds: 9,
  },
  {
    title: "Add a CSV export",
    model: "GPT-6 Mini",
    contextTokens: 17200,
    prompt: "Add a CSV export for the current usage view.",
    note: "I’ll look at which columns are available for the selected period.",
    file: "ExportButton.tsx",
    second: "usageCsv.ts",
    read: "analytics.ts",
    result:
      "The CSV export includes the date, model and token count. The current range determines which rows it includes.",
    test: "exports",
    additions: 79,
    removed: 4,
    time: "3h",
    seconds: 14,
  },
  {
    title: "Fix timezone offsets",
    model: "Haiku 4.5",
    contextTokens: 161770,
    prompt: "The last day is missing on some usage reports. Please fix that.",
    note: "I’ll compare the report boundaries with the dates shown in the chart.",
    file: "DateRange.ts",
    second: "dailyTotals.ts",
    read: "report.ts",
    result:
      "Reports now use local midnight at both ends of the selected period. A regression test covers the daylight saving change.",
    test: "dates",
    additions: 32,
    removed: 15,
    time: "1d",
    seconds: 7,
  },
  {
    title: "Update the onboarding flow",
    model: "Opus 5.5",
    contextTokens: 98500,
    prompt:
      "Explain what the activity chart shows to people opening Pulse for the first time.",
    note: "I’ll check the welcome flow and the first visit flag.",
    file: "Welcome.tsx",
    second: "Tour.tsx",
    read: "routes.ts",
    result:
      "New visitors now see a short introduction to token usage, date ranges and the model breakdown. Returning visitors go directly to their dashboard.",
    test: "welcome",
    additions: 86,
    removed: 9,
    time: "2d",
    seconds: 11,
  },
]
export type Example = (typeof examples)[number] & {
  draft?: boolean
  goal?: ThreadGoal
  dialogue?: boolean
  fleetTask?: string
  orchestrator?: boolean
  research?: "budget" | "lisbon"
}

export function sampleWorkspace(chat: Example) {
  const branch = "feat/" + chat.test
  const isolated =
    chat.fleetTask ||
    (!chat.research &&
      !chat.draft &&
      ["usage", "charts", "keyboard", "ingest"].includes(chat.test))
  return {
    projectName: "Pulse",
    projectPath: "/demo/pulse",
    branch,
    worktreePath: isolated
      ? "/demo/worktrees/" +
        (chat.fleetTask ?? (chat.orchestrator ? "northwind" : chat.test))
      : null,
  }
}

// Source-backed answers are separate from the coding conversations. Keep the
// existing indices stable for the pull request links in the sample workspace.
const budget: Example = {
  ...examples[0]!,
  research: "budget",
  title: "Monthly token usage",
  model: "Fable 5.1",
  contextTokens: 124830,
  prompt: "How is Pulse using its token budget this month?",
  result:
    "Pulse used 68,400 of 100,000 tokens this month. Claude Sonnet accounts for 46% of usage. The remaining budget is 31,600 tokens.",
  file: "Usage report",
  time: "Now",
  seconds: 5,
}
const lisbon: Example = {
  ...examples[0]!,
  research: "lisbon",
  test: "offsite",
  title: "Lisbon team offsite",
  model: "GPT-6 Mini",
  contextTokens: 32600,
  time: "6m",
  seconds: 7,
  prompt: "Where should we hold the team offsite in Lisbon?",
  result:
    "Alfama is the best fit for the 12-person offsite. The team can stay in two nearby houses for three nights, 14–16 May, for €2,880.",
  file: "Offsite plan",
}
const orchestrator: Example = {
  ...examples[0]!,
  orchestrator: true,
  test: "ingest",
  seconds: 83,
  title: "Northwind · Orchestrator",
  model: "Gemini 3.8 Pro",
  contextTokens: 286410,
  prompt:
    "Morning. Northwind first this week – the ingest pipeline, the client dashboard and the weekly update. Keep the API migration moving on the side.",
  result:
    "On it. I split it into four tasks and started them side by side. I’ll flag anything that needs a decision.",
  time: "14m",
}
export const agentViews = [
  "Loop",
  "Activity",
  "Queue",
  "Plan",
  "Run",
  "Overview",
] as const
export type AgentView = (typeof agentViews)[number]
const previewParams =
  affectUI && typeof window !== "undefined"
    ? new URLSearchParams(window.location.search)
    : null
const landing = previewParams?.get("view")
const agentView = agentViews.find((v) => v.toLowerCase() === landing)
const enabled = demoAvailable
const reportView =
  landing === "usage"
    ? "tokens"
    : landing === "costs"
      ? "cost"
      : landing === "limits"
        ? "limits"
        : null
export const workspaceViews = [
  "Overview",
  "Files",
  "Repo Map",
  "Changes",
  "Plan",
  "Git",
  "Browser",
  "Terminal",
] as const
export type View = (typeof workspaceViews)[number]
const initialPanel = enabled
  ? workspaceViews.find(
      (v) =>
        v.toLowerCase().replaceAll(" ", "-") === previewParams?.get("panel")
    )
  : undefined
export type Overlay =
  | "Scheduled"
  | "Pull requests"
  | "Review"
  | "Agents"
  | "Search"
  | "Archived"
  | null
export type Turn = { question: string; answer: string }
type Directory = "skills" | "integrations" | "fleet" | null
type Sample = {
  directory: Directory
  fleetList: boolean
  enabled: boolean
  id: number | null
  grid: PaneLayoutState
  examples: Example[]
  pinned: number[]
  archived: number[]
  turns: Record<number, Turn[]>
  // A sample may prompt for input without adding a separate sidebar signal.
  statuses: Record<number, CompactStatus | "question">
  replays: Record<number, number | undefined>
  runningSince: Record<number, number | undefined>
  agentView: AgentView
  overlay: Overlay
  report: UsageView | null
  range: UsageRangeId
  reviewed: string[]
  staged: string[]
  projectPlan: Example | null
  focusedFile: string | null
  panel: View
  previousPanel: View
  logs: boolean
  mobile: "main" | "left" | "right"
}
const sampleChats: Example[] = [...examples, budget, lisbon, orchestrator]
if (enabled && landing === "goal") {
  const dashboard = sampleChats[0]!
  const now = Date.now()
  sampleChats[0] = {
    ...dashboard,
    goal: {
      source: "betterc0de",
      status: "achieved",
      objective: "Show daily token usage and the share for each model",
      startedAt: now - dashboard.seconds * 1000,
      updatedAt: now,
      turns: 1,
      tokens: 6820,
      tokenBudget: 24000,
      timeUsedSeconds: dashboard.seconds,
      lastReason:
        "Added both charts and verified the totals for 7 and 30 days.",
    },
  }
}
if (enabled && landing === "dialogue") {
  sampleChats.push({
    ...examples[0]!,
    dialogue: true,
    draft: true,
    title: "Review the usage chart with Claude",
    prompt: "Ask Claude how we should show missing days on the usage chart.",
    result: [
      "I asked **Claude Sonnet 5.5** to review the chart.",
      "**Me:** “What should we show on days when the report never arrived?”",
      "**Claude:** “Leave a gap. A zero would tell people they used no tokens that day.”",
      "**Me:** “What if the report only covers part of the day?”",
      "**Claude:** “Keep the count and mark it as **partial**. Show the last sync time in the tooltip.”",
      "I’ll use a gap for missing reports and a dotted line for partial days.",
    ].join("\n\n"),
    test: "dialogue",
    seconds: 9,
    additions: 0,
    removed: 0,
    time: "Now",
  } satisfies Example)
}
if (enabled) {
  sampleChats.forEach((chat, id) => {
    const model = sampleModel(chat.model)
    if (model) initializeSampleSelection(sampleTab(id).id, model)
  })
}
const initialId =
  enabled && landing === "dialogue"
    ? sampleChats.length - 1
    : enabled && landing === "new"
      ? null
      : landing === "goal" ||
          landing === "changes" ||
          (initialPanel && initialPanel !== "Browser" && !landing)
        ? 0
        : sampleChats.indexOf(
            landing === "orchestrator"
              ? orchestrator
              : landing === "lisbon" || landing === "thinking"
                ? lisbon
                : budget
          )
function initialStatus(chat: Example): Sample["statuses"][number] {
  if (chat.orchestrator) return "working"
  if (chat.research) return chat.research === "budget" ? "done" : "idle"
  switch (chat.test) {
    case "usage":
    case "keyboard":
      return "done"
    case "exports":
      return "question"
    case "welcome":
      return "approval"
    default:
      return "idle"
  }
}
const single = sampleLayout(
  sampleTab(
    initialId,
    initialId === null ? undefined : sampleChats[initialId]?.title
  )
)
const grid =
  enabled && landing === "multichat"
    ? placeSample(
        single,
        sampleTab(0, sampleChats[0]!.title),
        single.activePaneId,
        "right"
      )
    : single
const initial: Sample = {
  fleetList: enabled && landing === "fleet",
  directory: !enabled
    ? null
    : landing === "fleet"
      ? "fleet"
      : landing === "skills" || landing === "integrations"
        ? "integrations"
        : null,
  enabled,
  id: activeSample(grid),
  grid,
  examples: sampleChats,
  pinned: [sampleChats.indexOf(budget), sampleChats.indexOf(lisbon)],
  archived: [],
  turns: {},
  replays: {},
  runningSince: {},
  statuses: Object.fromEntries(
    sampleChats.map((chat, i) => [i, initialStatus(chat)])
  ),
  agentView: agentView ?? "Loop",
  overlay:
    enabled && agentView
      ? "Agents"
      : enabled && landing === "changes"
        ? "Review"
        : null,
  report: enabled ? reportView : null,
  range: "30d",
  reviewed: [],
  staged: [],
  projectPlan: null,
  focusedFile: null,
  panel: initialPanel ?? "Browser",
  previousPanel: "Browser",
  logs: true,
  mobile: initialPanel && window.innerWidth <= 1000 ? "right" : "main",
}
// These fixtures never enter the chat, project, account or billing stores.
export const useDemo = create<Sample>(() => initial)
export function useSampleId() {
  const local = useContext(SampleTabContext)
  return useDemo((s) => (local === undefined ? s.id : sampleId(local)))
}

export function useDemoChat(threadId?: string | null) {
  const id = useSampleId()
  return useDemo((s) =>
    affectUI && s.enabled && !threadId && id !== null
      ? s.examples[id]
      : undefined
  )
}

function dismissSettings() {
  if (useAppUiStore.getState().settingsOpen)
    useAppUiStore.setState({ settingsOpen: false, settingsTab: "general" })
}
export function showDirectory(directory: Directory) {
  if (directory === "skills") directory = "integrations"
  dismissSettings()
  useDemo.setState((s) => ({
    directory,
    fleetList: directory === "fleet" || s.fleetList,
    report: null,
    overlay: null,
    mobile: "main",
  }))
}
// Fleet is a window-local list option. Keep the narrow sidebar open until
// the user selects a conversation or explicitly opens the overview.
export function setFleetLayout(open: boolean) {
  const { directory, mobile } = useDemo.getState()
  if (open) dismissSettings()
  useDemo.setState({
    fleetList: open,
    directory: open ? "fleet" : directory === "fleet" ? null : directory,
    ...(open && {
      report: null,
      overlay: null,
      mobile: mobile === "left" ? "left" : "main",
    }),
  })
}
function focusGrid(grid: PaneLayoutState) {
  dismissSettings()
  const id = activeSample(grid)
  const taskId = id !== null && useDemo.getState().examples[id]?.fleetTask
  if (taskId) {
    const parent = fleetTeam(useFleet.getState().agents, taskId)
    if (parent) useFleet.setState({ expanded: parent.id })
  }
  useDemo.setState({
    grid,
    id,
    directory: null,
    overlay: null,
    report: null,
    focusedFile: null,
    mobile: "main",
  })
}

export function selectChat(
  id: number | null,
  placement: PanePlacement | "replace" = "replace",
  target?: string
) {
  const { grid, examples, archived } = useDemo.getState()
  if (id !== null && (!examples[id] || archived.includes(id))) return
  const tab = sampleTab(id, id === null ? undefined : examples[id]?.title)
  focusGrid(placeSample(grid, tab, target, placement))
}

// Create a sample only once the agent is opened or dropped into a pane.
// The normal pane and composer paths then own its draft, model and history.
export function openFleetChat(
  taskId: string,
  placement: PanePlacement | "replace" = "replace",
  target?: string
) {
  const { enabled, examples: list, archived } = useDemo.getState()
  if (!enabled) return
  const task = findFleetAgent(useFleet.getState().agents, taskId)
  if (!task) return
  let id = list.findIndex((entry) => entry.fleetTask === taskId)
  if (id < 0) {
    id = list.length
    const chat: Example = {
      ...examples[0]!,
      fleetTask: taskId,
      model: task.model,
      contextTokens: 0,
      draft: true,
      title: task.name,
      prompt: task.work,
      result: fleetProgress(task),
      time: "Now",
    }
    const model = sampleModel(task.model)
    if (model) initializeSampleSelection(sampleTab(id).id, model)
    useDemo.setState({ examples: [...list, chat] })
  } else if (archived.includes(id)) {
    toggleArchive(id)
  }
  selectChat(id, placement, target)
}

export function activateSamplePane(paneId: string) {
  const { grid } = useDemo.getState()
  if (
    grid.activePaneId !== paneId &&
    flattenColumns(grid.columns).some((p) => p.id === paneId)
  )
    focusGrid({ ...grid, activePaneId: paneId })
}

export function closeSamplePane(paneId: string, tabId?: string) {
  focusGrid(closeSample(useDemo.getState().grid, paneId, tabId))
}

export function showReport(report: UsageView | null, range?: UsageRangeId) {
  useDemo.setState((state) => ({
    report,
    directory: null,
    range: range ?? state.range,
    overlay: null,
    mobile: "main",
  }))
}
export function reviewFile(file: string) {
  openPanel("Changes", file)
}
export function stageFiles(paths: string[], stage: boolean) {
  useDemo.setState(({ staged }) => ({
    staged: stage
      ? [...new Set([...staged, ...paths])]
      : staged.filter((path) => !paths.includes(path)),
  }))
}
export function showProjectPlan(chat: Example) {
  useDemo.setState({ projectPlan: chat, agentView: "Plan", overlay: "Agents" })
}
export function markReviewed(files: string[], done: boolean) {
  useDemo.setState(({ reviewed }) => ({
    reviewed: done
      ? [...new Set([...reviewed, ...files])]
      : reviewed.filter((f) => !files.includes(f)),
  }))
}
export function showAgents(agentView: AgentView) {
  useDemo.setState({ agentView, overlay: "Agents" })
}
export function showOverlay(overlay: Overlay) {
  useDemo.setState({ overlay, projectPlan: null })
}
export function openPanel(panel: View, file?: string) {
  dismissSettings()
  if (!usePreferencesStore.getState().rightSidebarOpen)
    usePreferencesStore.getState().set("rightSidebarOpen", true)
  const current = useDemo.getState()
  useDemo.setState({
    panel,
    directory: null,
    previousPanel:
      current.panel === "Terminal" ? current.previousPanel : current.panel,
    focusedFile: file ?? null,
    projectPlan: null,
    report: null,
    overlay: null,
    mobile: window.innerWidth <= 1000 ? "right" : "main",
  })
}
export function toggleArchive(id: number) {
  const { archived, grid } = useDemo.getState()
  const restore = archived.includes(id)
  useDemo.setState({
    archived: restore ? archived.filter((x) => x !== id) : [...archived, id],
  })
  const tab = sampleTab(id)
  const pane = flattenColumns(grid.columns).find((p) =>
    p.tabs.some((t) => t.id === tab.id)
  )
  if (!restore && pane) closeSamplePane(pane.id, tab.id)
}
export function togglePin(id: number) {
  const { pinned } = useDemo.getState()
  useDemo.setState({
    pinned: pinned.includes(id)
      ? pinned.filter((x) => x !== id)
      : [...pinned, id],
  })
}
export function markSampleStatus(id: number, status: CompactStatus) {
  useDemo.setState((s) =>
    s.statuses[id] === status
      ? s
      : {
          statuses: { ...s.statuses, [id]: status },
          runningSince: {
            ...s.runningSince,
            [id]: status === "working" ? Date.now() : undefined,
          },
        }
  )
}

// Keep a replay running if the user opens a different conversation.
const replayTimers = new Map<number, ReturnType<typeof setTimeout>>()
export function replaySample(id: number, steps: number) {
  const tick = (step: number) => {
    clearTimeout(replayTimers.get(id))
    if (step >= steps) {
      replayTimers.delete(id)
      useDemo.setState((s) => ({
        replays: { ...s.replays, [id]: undefined },
        runningSince: { ...s.runningSince, [id]: undefined },
        statuses:
          s.statuses[id] === "question" || s.statuses[id] === "approval"
            ? s.statuses
            : { ...s.statuses, [id]: "done" },
      }))
      return
    }
    useDemo.setState((s) => ({
      replays: { ...s.replays, [id]: step },
      ...(step === 0 && {
        runningSince: { ...s.runningSince, [id]: Date.now() },
      }),
    }))
    replayTimers.set(
      id,
      setTimeout(
        () => tick(step + 1),
        useDemo.getState().examples[id]?.research ? 1000 : 950
      )
    )
  }
  tick(0)
}

if (enabled && landing === "thinking" && initialId !== null) {
  replaySample(initialId, lisbon.seconds)
}

export function addTurn(question: string, answer?: string) {
  const { id, statuses, turns, examples: list } = useDemo.getState()
  const taskId = id !== null && list[id]?.fleetTask
  const task = taskId && findFleetAgent(useFleet.getState().agents, taskId)
  const reply =
    answer ??
    (task
      ? fleetProgress(task)
      : id !== null && list[id]?.orchestrator
        ? "This is a local demo. Open a task to review its steps, or choose All agents to see who’s working on it."
        : "This is a local demo. Try the quick actions to inspect changes, run the sample tests or open the browser.")
  if (id === null) {
    const draft = {
      ...examples[0]!,
      contextTokens: 0,
      title: question.trim().slice(0, 55) || "New chat",
      draft: true,
      prompt: question,
      result: reply,
      time: "Now",
    }
    finishSampleDraft(sampleTab(null).id, sampleTab(list.length).id)
    useDemo.setState((s) => ({
      grid: placeSample(s.grid, sampleTab(list.length, draft.title)),
      id: list.length,
      examples: [...list, draft],
      statuses: { ...s.statuses, [list.length]: "done" },
    }))
    return
  }
  useDemo.setState({
    statuses:
      statuses[id] === "idle" ||
      (statuses[id] === "question" && answer === undefined)
        ? { ...statuses, [id]: "done" }
        : statuses,
    turns: {
      ...turns,
      [id]: [...(turns[id] ?? []), { question, answer: reply }],
    },
  })
}
