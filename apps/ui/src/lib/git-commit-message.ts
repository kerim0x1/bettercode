import {
  anthropicSupportsAdaptiveThinking,
  chatProviderPriority,
  compareAnthropicModelIds,
  parseAnthropicModelId,
  type ModelSelection,
  type ProviderInstanceSnapshot,
  type ProviderModel,
  type ProviderOptionSelection,
} from "@betterc0de/schema"
import {
  generateWorkspaceCommitMessage as generateFromSources,
  INCOMPLETE_COMMIT_SUMMARY,
  commitMessageCliProviderForDriver,
  type CommitMessageCliProvider as DesktopCommitCliKind,
} from "@betterc0de/schema/git-commit-message"
import { resolveWorkspaceFilePath } from "@/lib/editor-path"
import { AppError, HttpError, TimeoutError } from "@/lib/errors"
import { usePreferencesStore } from "@/lib/preferences-store"
import {
  providerCatalogKey,
  providerInstancesStore,
} from "@/lib/provider-catalog-store"
import { generateCommitMessage } from "@/services/backend/chatApi"
import { gitDiff, gitDiffStaged, gitStatus } from "@/services/backend/gitApi"
import { readFile } from "@/services/backend/workspaceApi"

const PREFERRED_CODEX_COMMIT_MODELS = [
  "gpt-6-luna",
  "gpt-5.6-luna",
  "gpt-6-mini",
  "gpt-6.1-terra",
  "gpt-5.6-terra",
  "gpt-5.4-mini",
  "gpt-5.4-nano",
  "gpt-6-sol",
  "gpt-5.4",
] as const

const PREFERRED_CLAUDE_COMMIT_MODELS = [
  "claude-haiku-5-5",
  "claude-sonnet-5-5",
  "claude-sonnet-5",
  "claude-haiku-4-5",
  "claude-sonnet-4-6",
] as const

const PREFERRED_CURSOR_COMMIT_MODELS = ["composer-2", "auto"] as const

export interface GenerateWorkspaceCommitMessageOptions {
  readonly signal?: AbortSignal
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (!signal?.aborted) return
  if (signal.reason instanceof Error) throw signal.reason
  throw new DOMException("Commit message generation cancelled.", "AbortError")
}

export function isCommitGenerationAbortError(error: unknown): boolean {
  if (error instanceof DOMException && error.name === "AbortError") return true
  return error instanceof Error && error.name === "AbortError"
}

function cachedProviderSnapshots(
  cwd: string
): ReadonlyArray<ProviderInstanceSnapshot> {
  const targetKey = providerCatalogKey(cwd)
  let fallback: ReadonlyArray<ProviderInstanceSnapshot> = []
  for (const [key, resource] of providerInstancesStore.entries()) {
    const snapshot = resource.getSnapshot()
    if (snapshot.length === 0) continue
    if (key === targetKey) return snapshot
    if (key === "" && fallback.length === 0) fallback = snapshot
  }
  return fallback
}

function usableModelsForSnapshot(
  snapshot: ProviderInstanceSnapshot
): ProviderModel[] {
  return (snapshot.models ?? []).filter((model) => {
    const slug = model.slug?.trim()
    return Boolean(slug) && slug !== "__codex_cli_default__"
  })
}

function pickPreferredModel(
  kind: DesktopCommitCliKind,
  models: ReadonlyArray<ProviderModel>
): ProviderModel | null {
  if (models.length === 0) return null
  const bySlug = new Map<string, ProviderModel>()
  for (const model of models) {
    const key = model.slug.trim().toLowerCase()
    if (!bySlug.has(key)) bySlug.set(key, model)
  }

  if (kind === "codex") {
    for (const slug of PREFERRED_CODEX_COMMIT_MODELS) {
      const match = bySlug.get(slug)
      if (match) return match
    }
    const fast = models.find((model) =>
      /(?:^|-)(?:luna|mini|nano|flash|fast|terra)(?:-|$)/i.test(model.slug)
    )
    if (fast) return fast
    const nonFlagship = models.find(
      (model) => !/(?:^|-)(?:pro|cyber|astra)(?:-|$)/i.test(model.slug)
    )
    if (nonFlagship) return nonFlagship
    return models[0]!
  }

  if (kind === "claude") {
    for (const slug of PREFERRED_CLAUDE_COMMIT_MODELS) {
      const match = bySlug.get(slug)
      if (match) return match
    }
    const fastOrBalanced = models
      .filter((model) => {
        const identity = parseAnthropicModelId(model.slug)
        return identity?.family === "haiku" || identity?.family === "sonnet"
      })
      .sort((a, b) => compareAnthropicModelIds(a.slug, b.slug))
    if (fastOrBalanced.length > 0) return fastOrBalanced[0]!
    return models[0]!
  }

  if (kind === "cursor") {
    for (const slug of PREFERRED_CURSOR_COMMIT_MODELS) {
      const match = bySlug.get(slug)
      if (match) return match
    }
    const fast = models.find((model) =>
      /(?:^|-)(?:composer|mini|haiku|flash|fast|sonnet)(?:-|$)/i.test(
        model.slug
      )
    )
    return fast ?? models[0]!
  }

  if (kind === "antigravity") {
    const fast = models.find((model) =>
      /(?:^|-)(?:flash|lite|fast|mini)(?:-|$)/i.test(model.slug)
    )
    return fast ?? models[0]!
  }

  // Grok CLI
  const fast = models.find((model) =>
    /(?:^|-)(?:fast|mini|flash)(?:-|$)/i.test(model.slug)
  )
  return fast ?? models[0]!
}

function lowEffortOptionsForModel(
  kind: DesktopCommitCliKind,
  model: ProviderModel
): ProviderOptionSelection[] | undefined {
  if (kind === "codex") {
    return [{ id: "reasoningEffort", value: "low" }]
  }
  if (kind === "claude") {
    const identity = parseAnthropicModelId(model.slug)
    if (identity?.family === "haiku") return undefined
    if (!identity || anthropicSupportsAdaptiveThinking(model.slug)) {
      return [{ id: "effort", value: "low" }]
    }
    return undefined
  }
  const descriptors = model.capabilities?.optionDescriptors ?? []
  for (const descriptor of descriptors) {
    if (descriptor.type !== "select") continue
    const idKey = descriptor.id.trim().toLowerCase()
    if (
      idKey !== "reasoning" &&
      idKey !== "thought_level" &&
      idKey !== "effort" &&
      idKey !== "reasoningeffort"
    ) {
      continue
    }
    const lowChoice = descriptor.options.find(
      (choice) => choice.id.trim().toLowerCase() === "low"
    )
    if (lowChoice) return [{ id: descriptor.id, value: lowChoice.id }]
  }
  return undefined
}

function preferredProviderIdForDesktop(): string | null {
  try {
    const selected = usePreferencesStore.getState().selectedProviderId?.trim()
    if (!selected) return null
    return selected === "claude-terminal" ? "claude" : selected
  } catch {
    return null
  }
}

export interface DesktopCommitCliCandidate {
  readonly kind: DesktopCommitCliKind
  readonly selection: ModelSelection
}

/**
 * Picks current, low-cost CLI model candidates from the live provider catalog
 * already discovered by the desktop app, keeping the user's preferred CLI
 * first. Returns an empty list when no live catalog snapshot is loaded yet so
 * the backend falls back to its own configured CLI defaults.
 */
export function resolveDesktopCommitMessageCandidates(
  cwd: string,
  snapshots: ReadonlyArray<ProviderInstanceSnapshot> = cachedProviderSnapshots(
    cwd
  ),
  preferredProviderId: string | null = preferredProviderIdForDesktop()
): DesktopCommitCliCandidate[] {
  const candidates: DesktopCommitCliCandidate[] = []

  for (const snapshot of snapshots) {
    const unavailable =
      snapshot.availability === "unavailable" ||
      (typeof snapshot.unavailableReason === "string" &&
        snapshot.unavailableReason.trim().length > 0)
    if (!snapshot.enabled || !snapshot.configured || unavailable) continue

    const kind = commitMessageCliProviderForDriver(snapshot.driver)
    if (!kind) continue

    const model = pickPreferredModel(kind, usableModelsForSnapshot(snapshot))
    if (!model) continue

    const options = lowEffortOptionsForModel(kind, model)
    candidates.push({
      kind,
      selection: {
        instanceId: snapshot.instanceId,
        model: model.slug.trim(),
        ...(options && options.length > 0 ? { options } : {}),
      },
    })
  }

  candidates.sort((a, b) => {
    const aPreferred =
      preferredProviderId !== null &&
      (a.selection.instanceId === preferredProviderId ||
        a.kind === preferredProviderId)
    const bPreferred =
      preferredProviderId !== null &&
      (b.selection.instanceId === preferredProviderId ||
        b.kind === preferredProviderId)
    if (aPreferred !== bPreferred)
      return Number(bPreferred) - Number(aPreferred)
    const priorityDiff =
      chatProviderPriority(a.kind) - chatProviderPriority(b.kind)
    if (priorityDiff !== 0) return priorityDiff
    return a.selection.instanceId.localeCompare(b.selection.instanceId)
  })

  return candidates
}

function isFilenameOrBulletSubject(subject: string): boolean {
  const trimmed = subject.trim()
  return (
    /^(?:[-*]\s|diff --git )/.test(trimmed) ||
    /^(?:[AMUDR?]\s+)?\S+[\\/]\S+$/.test(trimmed)
  )
}

export function formatCommitMessageError(error: unknown): string {
  if (error instanceof TimeoutError) {
    return "Commit message generation timed out. Check your CLI provider in Providers and try again. Your draft was kept."
  }
  if (error instanceof HttpError) {
    if (error.status >= 500) {
      return "Commit message generation failed on the backend. Check Providers and try again. Your draft was kept."
    }
    if (error.message.trim()) return error.message.trim()
  }
  if (error instanceof AppError) {
    if (error.code === "BACKEND_UNAVAILABLE") {
      return "The local BetterC0de backend is unavailable. Wait for it to reconnect and try again. Your draft was kept."
    }
    if (error.message.trim()) return error.message.trim()
  }
  if (error instanceof Error) {
    const message = error.message.trim()
    if (!message) {
      return "Commit message generation failed. Your draft was kept."
    }
    if (
      /^(?:failed to fetch|load failed|networkerror|fetch failed)/i.test(
        message
      )
    ) {
      return "Could not reach the BetterC0de backend to generate a commit message. Try again. Your draft was kept."
    }
    return message
  }
  return "Commit message generation failed. Your draft was kept."
}

/**
 * Generate for exactly the scope that smart commit will commit, without
 * staging anything (@betterc0de/schema/git-commit-message, shared with the
 * phone app).
 */
export async function generateWorkspaceCommitMessage(
  cwd: string,
  options?: GenerateWorkspaceCommitMessageOptions
): Promise<string> {
  const signal = options?.signal
  throwIfAborted(signal)

  try {
    return await generateFromSources(cwd, {
      status: async () => {
        throwIfAborted(signal)
        return gitStatus(cwd)
      },
      diff: async () => {
        throwIfAborted(signal)
        const patch = await gitDiff(cwd)
        return {
          diffText: patch.diff_text ?? patch.diffText ?? patch.diff ?? "",
          truncated: Boolean(patch.truncated),
        }
      },
      stagedDiff: async () => {
        throwIfAborted(signal)
        const patch = await gitDiffStaged(cwd)
        return {
          diffText: patch.diff_text ?? patch.diffText ?? patch.diff ?? "",
          truncated: Boolean(patch.truncated),
        }
      },
      readUntracked: async (file) => {
        throwIfAborted(signal)
        return (await readFile(resolveWorkspaceFilePath(cwd, file))).content
      },
      generate: async (request) => {
        throwIfAborted(signal)
        // One request and one deadline. Fallbacks belong to the backend:
        // never resubmit a patch to every configured CLI from the renderer.
        const selection =
          resolveDesktopCommitMessageCandidates(cwd)[0]?.selection
        const input = selection
          ? { ...request, modelSelection: selection }
          : request
        const response = signal
          ? await generateCommitMessage(input, signal)
          : await generateCommitMessage(input)
        throwIfAborted(signal)
        if (response.subject && isFilenameOrBulletSubject(response.subject))
          throw new Error(INCOMPLETE_COMMIT_SUMMARY)
        return response
      },
    })
  } catch (error) {
    if (isCommitGenerationAbortError(error)) throw error
    throw new Error(formatCommitMessageError(error))
  }
}
