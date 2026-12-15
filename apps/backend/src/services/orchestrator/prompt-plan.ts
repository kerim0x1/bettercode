import {
  ORCHESTRATOR_PROMPT_MAX_TASKS,
  ORCHESTRATOR_PROVIDER_LABELS,
  isOrchestratorMainProvider,
  orchestratorModelKey,
  parseOrchestrationPrompt,
  type ChatOrchestration,
  type ChatSendBody,
  type OrchestrationPromptGroup,
  type OrchestratorMainModel,
  type OrchestratorMember,
} from "@betterc0de/schema"
import { HttpError } from "../../errors"

/** A direct desktop turn can name providers, never account IDs or permissions. */
export function promptRequest(body: ChatSendBody, manual?: ChatOrchestration) {
  const text = body.user_message_content
  if (
    !body.user_message_id ||
    !text ||
    body.chat_mode !== "agent" ||
    body.source_proposed_plan ||
    !isOrchestratorMainProvider(body.provider_kind)
  )
    throw new HttpError(
      400,
      "Send a direct Agent message with a native CLI coordinator."
    )
  const request = parseOrchestrationPrompt(text)
  if (!request)
    throw new HttpError(
      400,
      "Specify how many agents to start in this message."
    )
  const count = request.groups.reduce((total, group) => total + group.count, 0)
  if (count > ORCHESTRATOR_PROMPT_MAX_TASKS)
    throw new HttpError(
      400,
      `Request up to ${ORCHESTRATOR_PROMPT_MAX_TASKS} agents per message.`
    )
  if (text.length > 23_000)
    throw new HttpError(400, "Use a shorter message for a team assignment.")

  // Keep the manual account and model allowlist intact. Without a selection,
  // an unqualified request authorizes only the current chat's exact model.
  const main = body.provider_kind
  const selection: ChatOrchestration = manual?.enabled
    ? manual
    : {
        enabled: true,
        providers: [
          ...new Set(request.groups.map((group) => group.provider ?? main)),
        ],
      }
  return { ...request, text, count, selection, manual: !!manual?.enabled }
}

type Request = ReturnType<typeof promptRequest>

function normalizeModel(value: string) {
  return value
    .toLowerCase()
    .replace(/^claude[ -]/, "")
    .replace(/^gpt(?=\d)/, "gpt-")
    .replace(/^gemini(?=\d)/, "gemini-")
    .replace(/^grok(?=\d)/, "grok-")
    .replace(/[\s._-]+/g, " ")
    .trim()
}

function resolveGroup(
  group: OrchestrationPromptGroup,
  main: OrchestratorMainModel,
  catalog: OrchestratorMember[],
  manual: boolean
) {
  if (!catalog.length)
    throw new HttpError(409, "No available worker models for this request.")
  if (!group.provider && manual) return catalog
  const provider = group.provider ?? main.providerKind
  const label = group.model ?? ORCHESTRATOR_PROVIDER_LABELS[provider]
  const target = group.model && normalizeModel(group.model)
  const candidates = catalog.filter((member) => {
    if (member.providerKind !== provider) return false
    if (!group.provider)
      return orchestratorModelKey(member) === orchestratorModelKey(main)
    if (
      provider === "antigravity" &&
      (!/^gemini/i.test(member.modelId) || /orchestrator/i.test(member.modelId))
    )
      return false
    if (
      provider === main.providerKind &&
      !manual &&
      member.providerInstanceId !== main.providerInstanceId
    )
      return false
    return true
  })
  // Match a display label or an ID including its version. A family such as
  // "Gemini 4" may resolve to "Gemini 4 Neon", never to "Gemini 3".
  const mainKey = orchestratorModelKey(main)
  const exact =
    target &&
    candidates.filter((member) =>
      [member.modelId, member.name].some(
        (value) => normalizeModel(value) === target
      )
    )
  const matches =
    exact && exact.length
      ? exact
      : target
        ? candidates.filter((member) =>
            [member.modelId, member.name].some(
              (value) =>
                normalizeModel(value).startsWith(target + " ") ||
                normalizeModel(value).replace(" build fast", " fast") === target
            )
          )
        : candidates
  if (!matches.length)
    throw new HttpError(
      409,
      `No eligible ${label} worker. Check your project and Orchestration model selection.`
    )
  if (
    !manual &&
    new Set(matches.map((member) => member.providerInstanceId)).size > 1
  )
    throw new HttpError(
      409,
      `Choose a ${label} account in Orchestration before starting this team.`
    )
  return [
    matches.find((member) => orchestratorModelKey(member) === mainKey) ??
      matches[0]!,
  ]
}

export function assignPromptWorkers(
  request: Request,
  main: OrchestratorMainModel,
  catalog: OrchestratorMember[]
) {
  const counts = new Map<string, number>()
  const workers = request.groups.flatMap((group) => {
    const pool = resolveGroup(group, main, catalog, request.manual)
    return Array.from({ length: group.count }, (_, index) => {
      const member = pool[index % pool.length]!
      const number = (counts.get(member.id) ?? 0) + 1
      counts.set(member.id, number)
      return { member, name: `${member.name.slice(0, 74)} #${number}` }
    })
  })
  return workers
}
