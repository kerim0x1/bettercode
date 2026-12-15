import {
  isOrchestratorMainProvider,
  ORCHESTRATOR_PROMPT_MAX_TASKS,
  parseOrchestrationPrompt,
} from "@betterc0de/schema"
import { isRemoteRuntime } from "@/services/backend/runtime"

/** Match only the user's own text, before adding project or attachment context. */
export function requestedAgentCount(text: string): number {
  const prompt = parseOrchestrationPrompt(text)
  if (!prompt || isRemoteRuntime()) return 0
  return prompt.groups.reduce((total, group) => total + group.count, 0)
}

export function agentRequestIssue(count: number, providerKind?: string) {
  if (count > ORCHESTRATOR_PROMPT_MAX_TASKS)
    return `You requested ${count} agents. Choose up to ${ORCHESTRATOR_PROMPT_MAX_TASKS} per message.`
  if (!isOrchestratorMainProvider(providerKind))
    return "Choose Codex, Claude Code, Grok CLI or Antigravity to coordinate agents."
  return null
}

export function agentRequestSummary(count: number, model: string) {
  return `${model} will coordinate ${count} ${count === 1 ? "agent" : "agents"} for this turn.`
}
