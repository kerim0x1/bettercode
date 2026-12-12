import {
  compareAnthropicModelIds,
  parseAnthropicModelId,
} from "@betterc0de/schema"

/**
 * Model generations for the composer's model panel: catalogs read best as
 * "Claude 5.5", "Claude 5", "GPT-6.2", "Gemini 4", newest first.
 */

type Vendor = "claude" | "gpt" | "gemini"

export interface ModelGeneration {
  /** The heading, e.g. "Claude 5.5", "GPT-6.2" or "Gemini 4". */
  readonly label: string
  readonly vendor: Vendor
  /** Higher is newer, within one vendor. */
  readonly rank: number
}

function formatVersion(version: number): string {
  return Number.isInteger(version) ? String(version) : version.toFixed(1)
}

/** Lines named by their exact version: GPT-6.2, Gemini 4. */
const NUMBERED_LINES: ReadonlyArray<{
  readonly vendor: Exclude<Vendor, "claude">
  readonly pattern: RegExp
  readonly label: (version: string) => string
}> = [
  {
    vendor: "gpt",
    pattern: /^gpt-(\d+)(?:\.(\d+))?(?![\d.])/,
    label: (version) => `GPT-${version}`,
  },
  {
    vendor: "gemini",
    pattern: /^gemini-(\d+)(?:\.(\d+))?(?![\d.])/,
    label: (version) => `Gemini ${version}`,
  },
]

/**
 * Claude by its half-generation: 5.1 and 5.2 belong to Claude 5, 5.5 to
 * Claude 5.5, 4.6 to Claude 4.5. GPT and Gemini by their exact version:
 * GPT-6.2, GPT-6, Gemini 4. `null` for anything else, including
 * versionless aliases (`opus`).
 */
export function modelGeneration(modelId: string): ModelGeneration | null {
  const id = modelId
    .trim()
    .toLowerCase()
    .replace(/^(?:anthropic|openai)\//, "")
  const claude = parseAnthropicModelId(id)
  if (claude) {
    if (claude.version === null) return null
    const major = Math.floor(claude.version)
    const generation = major + (claude.version - major >= 0.5 - 1e-9 ? 0.5 : 0)
    return {
      label: `Claude ${formatVersion(generation)}`,
      vendor: "claude",
      rank: generation,
    }
  }
  for (const line of NUMBERED_LINES) {
    const match = line.pattern.exec(id)
    if (!match) continue
    const major = Number(match[1])
    const minor = match[2] === undefined ? null : Number(match[2])
    return {
      label: line.label(minor === null ? String(major) : `${major}.${minor}`),
      vendor: line.vendor,
      rank: major * 1000 + (minor ?? 0),
    }
  }
  return null
}

/** "Orchestrator (Neon)" → "Orchestrator": the line a named variant is of. */
function nameLine(name: string | undefined): string | null {
  return /^(.+?)\s+\(/.exec(name?.trim() ?? "")?.[1] ?? null
}

export interface GenerationGroup<T> {
  /** `null` for the versionless entries (Default, aliases) that lead. */
  readonly label: string | null
  readonly models: ReadonlyArray<T>
}

interface Bucket<T> {
  readonly label: string
  /** The vendor, or the name line, whose groups stay together. */
  readonly block: string
  readonly rank: number
  readonly claude: boolean
  readonly models: T[]
}

/**
 * A catalog split into generations. Each vendor's generations stay together,
 * newest first, vendors in the order the catalog first lists them. Variants
 * named after one line ("Orchestrator (Neon)", "Orchestrator (Carbon)") get
 * a group of their own in that order too. Versionless ids such as `default`
 * lead without a heading; anything else trails under "Other". Claude models
 * within a generation follow the family order (Fable, Mythos, Opus, Sonnet,
 * Haiku), newest first; other models keep the catalog order. `null` without
 * a generation or with a single group, so the caller can group the catalog
 * another way.
 */
export function groupModelsByGeneration<
  T extends { readonly id: string; readonly name?: string },
>(models: ReadonlyArray<T>): GenerationGroup<T>[] | null {
  const lineCounts = new Map<string, number>()
  for (const model of models) {
    if (modelGeneration(model.id)) continue
    const line = nameLine(model.name)
    if (line) lineCounts.set(line, (lineCounts.get(line) ?? 0) + 1)
  }

  const leading: T[] = []
  const other: T[] = []
  const buckets = new Map<string, Bucket<T>>()
  const blockOrder: string[] = []
  const add = (bucket: Omit<Bucket<T>, "models">, model: T) => {
    if (!blockOrder.includes(bucket.block)) blockOrder.push(bucket.block)
    const existing = buckets.get(bucket.label)
    if (existing) existing.models.push(model)
    else buckets.set(bucket.label, { ...bucket, models: [model] })
  }
  for (const model of models) {
    const generation = modelGeneration(model.id)
    const line = generation ? null : nameLine(model.name)
    if (generation) {
      add(
        {
          label: generation.label,
          block: generation.vendor,
          rank: generation.rank,
          claude: generation.vendor === "claude",
        },
        model
      )
    } else if (line && (lineCounts.get(line) ?? 0) >= 2) {
      add({ label: line, block: `line:${line}`, rank: 0, claude: false }, model)
    } else {
      ;(/\d/.test(model.id) ? other : leading).push(model)
    }
  }
  const groups = [...buckets.values()]
  if (
    groups.length < 2 ||
    !groups.some((group) => !group.block.startsWith("line:"))
  )
    return null

  groups.sort(
    (a, b) =>
      blockOrder.indexOf(a.block) - blockOrder.indexOf(b.block) ||
      b.rank - a.rank
  )
  return [
    ...(leading.length > 0 ? [{ label: null, models: leading }] : []),
    ...groups.map((group) => ({
      label: group.label,
      models: group.claude
        ? [...group.models].sort((a, b) => compareAnthropicModelIds(a.id, b.id))
        : group.models,
    })),
    ...(other.length > 0 ? [{ label: "Other", models: other }] : []),
  ]
}
