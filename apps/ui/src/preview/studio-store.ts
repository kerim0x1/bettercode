import { create } from "zustand"
import { affectUI } from "@/lib/ui-preview"
import { useDemo, showDirectory } from "./demo"

export const studioPages = [
  "agents",
  "ai-chat-agents",
  "ai-chat-workflow",
  "agent-orchestration",
  "workflow-builder",
] as const
export type StudioPage = (typeof studioPages)[number]
const params =
  affectUI && useDemo.getState().enabled
    ? new URLSearchParams(location.search)
    : null
const landing = params?.get("view")
export type Detection = {
  name: string
  source: string
  disabled?: boolean
  authenticated?: boolean
}
export type Agent = {
  name: string
  role: string
  model: string
  apps: string[]
  state: "Working" | "Idle" | "Paused"
  task: string
  runs: number
  cost: number
  skills: string[]
}
const roster: Agent[] = [
  {
    name: "Builder",
    role: "Writes and ships code",
    model: "Opus 5.5",
    apps: ["GitHub", "Linear", "Slack"],
    state: "Working",
    task: "Running the migration on staging",
    runs: 38,
    cost: 46.2,
    skills: ["Code review", "Release notes", "Migration checks"],
  },
  {
    name: "Reviewer",
    role: "Reviews pull requests",
    model: "Sonnet 5.5",
    apps: ["GitHub", "Slack"],
    state: "Working",
    task: "Checking the dashboard changes",
    runs: 64,
    cost: 22.3,
    skills: ["Code review", "Regression checks"],
  },
  {
    name: "Writer",
    role: "Drafts posts, emails and notes",
    model: "Sonnet 5.5",
    apps: ["Google Drive", "Slack", "Gmail"],
    state: "Working",
    task: "Drafting the weekly update",
    runs: 27,
    cost: 12.4,
    skills: ["Social copy", "Release notes"],
  },
  {
    name: "Ops",
    role: "Keeps data and tools tidy",
    model: "GPT-6 mini",
    apps: ["HubSpot", "Stripe", "GitHub"],
    state: "Idle",
    task: "Waiting for a new assignment",
    runs: 112,
    cost: 9.1,
    skills: ["Data cleanup", "Account sync"],
  },
  {
    name: "Researcher",
    role: "Searches, reads and summarizes",
    model: "Gemini 3.8 Pro",
    apps: ["Notion", "Google Drive"],
    state: "Idle",
    task: "Ready for research",
    runs: 9,
    cost: 32.7,
    skills: ["Market research", "Source checks"],
  },
  {
    name: "Support",
    role: "Replies to customer questions",
    model: "Grok 5",
    apps: ["Gmail", "Slack"],
    state: "Paused",
    task: "Triage customer messages",
    runs: 0,
    cost: 0,
    skills: ["Inbox triage", "Help center"],
  },
]
type StudioState = {
  page: StudioPage | null
  integrations: boolean
  target: string
  provider: string
  connections: Record<string, string[]>
  reported: Record<string, Detection[]>
  detected: Record<string, Detection[]>
  requests: string[]
  agents: Agent[]
}
export const useStudio = create<StudioState>(() => ({
  page: studioPages.find((p) => p === landing) ?? null,
  integrations: false,
  target: "",
  provider: "",
  connections: {
    claude: ["Slack"],
    codex: ["GitHub", "Linear"],
    antigravity: ["Google Drive", "Gmail"],
  },
  reported: {},
  detected: {},
  requests: [],
  agents: roster,
}))
export function showStudio(page: StudioPage | null) {
  useStudio.setState({ page, integrations: false, target: "" })
}
export function showIntegrations(target = "") {
  const nested = !!useStudio.getState().page
  useStudio.setState({ integrations: nested, target })
  if (!nested) showDirectory("integrations")
}
export function closeIntegrations() {
  useStudio.setState({ integrations: false, target: "" })
  if (useDemo.getState().directory === "integrations") showDirectory(null)
}
export function connectionActive(
  state: StudioState,
  provider: string,
  name: string
) {
  const source =
    state.reported[provider]?.find((s) => s.name === name) ??
    state.detected[provider]?.find((s) => s.name === name)
  return (
    !source?.disabled &&
    (source?.authenticated === true ||
      state.connections[provider]?.includes(name) === true)
  )
}
export function toggleConnection(provider: string, name: string) {
  useStudio.setState(({ connections }) => {
    const active = connections[provider] ?? []
    return {
      connections: {
        ...connections,
        [provider]: active.includes(name)
          ? active.filter((n) => n !== name)
          : [...active, name],
      },
    }
  })
}
