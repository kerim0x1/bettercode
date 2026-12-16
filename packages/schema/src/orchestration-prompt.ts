import type { OrchestratorProvider } from "./orchestrator"

export const ORCHESTRATOR_PROMPT_MAX_TASKS = 64

export interface OrchestrationPromptGroup {
  count: number
  provider?: OrchestratorProvider
  /** Model label in catalog order. The original chat text stays unchanged. */
  model?: string
}

export interface OrchestrationPrompt {
  groups: OrchestrationPromptGroup[]
  effort?: string
}

// Only inspect a direct command at the start of the message. Searching inside
// prose, quotes or code would turn examples and discussions into requests.
const command =
  /^(?:(?:please|bitte)\s+)?(spawne?|starte?|launch|run|use|nutze|verwende|spin up)\s+(?:(?:mal|mir|bitte|please|genau|exactly|jetzt|now)\s+)*/i
const germanRequest =
  /^(?:kannst|könntest)\s+du\s+(?:mir\s+)?bitte\s+(?:(?:mir|mal|genau|jetzt)\s+)*/i
const agents = /^-?(?:sub[ -]?)?agent(?:en|s)?\b/i
const effortSuffix =
  /^(?:(?:auf|on|mit|with|at|und|and)\s+)(?:reasoning\s+)?(extra[ -]?high|x[ -]?high|high|medium|low|max)(?:\s+(?:effort|reasoning))?\b/i
const withProvider = /^(?:with|using|via|mit|über)\s+/i
const breakdown = /^[:;,]\s*(?:(?:davon|of which)\s+)?(?=\d)/i
const nextGroup = /^(?:(?:[,;]\s*)?(?:und|and)\s+|[,;+&]\s*)(?=\d)/i

const geminiModel =
  /^gemini[ -]?\d+(?:\.\d+)?(?:[ -](?:neon|carbon|argon|pro|flash|lite))*\b/i

// Spoken requests often put the variant first. Require all three parts and
// validate the entire reordered label so an unknown variant can't silently
// become a family request for whichever Gemini model is listed first.
function reorderedGemini(text: string) {
  const match =
    /^([a-z]+)(?: +|-)(\d+(?:\.\d+)?)(?: +|-)gemini\b/i.exec(text) ??
    /^gemini(?: +|-)([a-z]+)(?: +|-)(\d+(?:\.\d+)?)\b/i.exec(text) ??
    /^([a-z]+)(?: +|-)gemini[ -]?(\d+(?:\.\d+)?)\b/i.exec(text)
  if (!match) return null
  const variant = match[1]!
  const model = `Gemini ${match[2]} ${variant.charAt(0).toUpperCase()}${variant.slice(1).toLowerCase()}`
  if (geminiModel.exec(model)?.[0] !== model) return null
  return { model, rest: text.slice(match[0].length) }
}

// Match a complete model before its provider alias so that version numbers
// stay attached to the model. A provider alone never implies a model.
const targets = [
  {
    provider: "codex",
    model:
      /^gpt[ -]?\d+(?:\.\d+)?o?(?:[ -](?:sol|luna|astra|mini|nano|codex|pro|max))*\b/i,
    alias: /^(?:chat ?gpt|openai|codex(?: cli)?|gpt)\b/i,
  },
  {
    provider: "claude",
    model:
      /^(?:(?:claude[ -])?(?:sonnet|opus|haiku|fable|mythos)(?:[ -]\d+(?:[.-]\d+)?)?|claude[ -]\d+(?:\.\d+)?)\b/i,
    alias: /^(?:claude(?: code)?|anthropic)\b/i,
  },
  {
    provider: "antigravity",
    model: geminiModel,
    alias: /^(?:gemini|antigravity)\b/i,
  },
  {
    provider: "grok_cli",
    model: /^grok[ -]?\d+(?:\.\d+)?(?:[ -]build)?(?:[ -]fast)?\b/i,
    alias: /^grok(?:[ _-]cli)?\b/i,
  },
] as const

function readTarget(text: string) {
  const gemini = reorderedGemini(text)
  if (gemini)
    return {
      target: { provider: "antigravity" as const, model: gemini.model },
      rest: gemini.rest,
    }
  for (const { provider, model, alias } of targets) {
    const label = model.exec(text)?.[0]
    const match = label ?? alias.exec(text)?.[0]
    if (match)
      return {
        target: label ? { provider, model: label } : { provider },
        rest: text.slice(match.length),
      }
  }
  return null
}

function isTask(text: string, namedProvider: boolean): boolean {
  if (!text) return true
  if (text.endsWith("?")) return false
  const intro =
    /^(?:[!.,:;]|(?:and|und|to|for|für|um|zum|zur|die|who|that|parallel|in parallel|now|jetzt|bitte|please)\b)\s*/i.exec(
      text
    )
  if (!intro) return false
  // Never silently accept a partial list, an alternative or a condition.
  const task = text
    .slice(intro[0].length)
    .replace(
      /^(?:(?:but|aber|bitte|please|only|nur|another|noch|maximal|max)\s+)*/i,
      ""
    )
  // "with Claude and Other" has no count for Other. A bare name is
  // ambiguous here even when it isn't one of the known providers.
  if (
    namedProvider &&
    /^(?:[,;]|(?:and|und)\b)/i.test(text) &&
    /^[\w-]+(?:\s+(?:sub[ -]?)?agent(?:en|s)?)?$/i.test(task)
  )
    return false
  return (
    !/^(?:[+-]?\d|(?:or|oder|if|unless|wenn|falls|not|nicht|kein|don['’]t|do not|with|mit|using|via)\b)/i.test(
      task
    ) && !readTarget(task)
  )
}

/** UI hint only. Tool access and the number of tasks never depend on this parse. */
export function parseOrchestrationPrompt(
  text: string
): OrchestrationPrompt | null {
  let rest = text.trim()
  const request = germanRequest.exec(rest)
  const start = request ?? command.exec(rest)
  if (!start) return null
  rest = rest.slice(start[0].length)

  const groups: OrchestrationPromptGroup[] = []
  let total: number | undefined
  let hasNoun = false
  while (true) {
    const quantity = /^([1-9]\d*)\s+/.exec(rest)
    if (!quantity) return null
    const count = Number(quantity[1])
    if (!Number.isSafeInteger(count)) return null
    rest = rest.slice(quantity[0].length)

    const noun = agents.exec(rest)
    if (noun) {
      hasNoun = true
      rest = rest.slice(noun[0].length).trimStart()
      // "42 agents: 30 GPT-6.1 Sol, ..." specifies the total once.
      const split = breakdown.exec(rest)
      if (split) {
        if (total !== undefined || groups.length) return null
        total = count
        rest = rest.slice(split[0].length)
        continue
      }
    }

    const via =
      (noun || total !== undefined) && !effortSuffix.test(rest)
        ? withProvider.exec(rest)
        : null
    if (noun && !via) {
      groups.push({ count })
    } else {
      const named = readTarget(rest.slice(via?.[0].length ?? 0))
      if (!named) return null
      groups.push({ count, ...named.target })
      rest = named.rest.trimStart()
      if (!noun) {
        const suffix = agents.exec(rest)
        if (suffix) {
          hasNoun = true
          rest = rest.slice(suffix[0].length).trimStart()
        }
      }
    }

    const separator = nextGroup.exec(rest)
    if (!separator) break
    rest = rest.slice(separator[0].length)
  }

  const thinking = effortSuffix.exec(rest)
  if (thinking) rest = rest.slice(thinking[0].length).trimStart()

  // In a polite German request the verb follows the list of agents.
  if (request) {
    const verb = /^(?:spawnen|starten)\b/i.exec(rest)
    if (!verb || !hasNoun) return null
    rest = rest.slice(verb[0].length).replace(/\?$/, "").trim()
  }
  if (!hasNoun && groups.length === 1 && !/^spawne?$/i.test(start[1] ?? ""))
    return null
  if (
    total !== undefined &&
    groups.reduce((sum, group) => sum + group.count, 0) !== total
  )
    return null
  return isTask(rest, !!groups.at(-1)?.provider)
    ? { groups, ...(thinking ? { effort: thinking[1] } : {}) }
    : null
}
