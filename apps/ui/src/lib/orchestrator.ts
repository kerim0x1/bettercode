import {
  isOrchestratorMainProvider,
  orchestratorModelKey,
  type OrchestratorMainModel,
  type OrchestratorSession,
} from "@betterc0de/schema"
import type { UiProvider } from "./provider-types"
import { useChatStore } from "./chat-store"
import { openChatFromList } from "./chat-list-nav"
import { isPromptTeam, workerChats } from "./worker-chats"
import { usePendingDeletesStore } from "./pending-thread-deletes"
import { useSettingsStore } from "./settings-store"

export interface TeamModelChoice {
  value: OrchestratorMainModel
  provider: UiProvider
  label: string
}
export function teamModelChoices(
  providers: readonly UiProvider[]
): TeamModelChoice[] {
  return providers.flatMap((provider) => {
    const kind = provider.providerKind
    const instance = provider.providerInstanceId
    if (!isOrchestratorMainProvider(kind) || !instance) return []
    return provider.models.map((model) => ({
      value: {
        providerKind: kind,
        providerInstanceId: instance,
        modelId: model.id,
      },
      provider,
      label: model.name,
    }))
  })
}
export const teamModelKey = orchestratorModelKey

export function restoreOrchestrationSelection(
  session: OrchestratorSession
): void {
  // The automatically discovered catalog is granted only for that turn.
  if (isPromptTeam(session)) return
  const store = useChatStore.getState()
  if (store.settingsByThread[session.threadId]?.orchestration !== undefined)
    return
  const providers =
    session.mode === "chat"
      ? session.allowedProviders
      : [...new Set(session.team.members.map((member) => member.providerKind))]
  store.setThreadSetting(
    session.threadId,
    "orchestration",
    session.status === "ready" && providers.length
      ? {
          enabled: true,
          providers,
          ...(session.selectedModels ? { models: session.selectedModels } : {}),
        }
      : { enabled: false }
  )
}

/** Publish newly discovered worker chats to all list modes without selecting
 * them, persisting preferences or inheriting a turn's temporary permissions. */
export function syncWorkerChats(
  session: OrchestratorSession,
  providers: readonly UiProvider[] = []
) {
  const jobs = workerChats(session)
  if (!jobs.length) return
  const hidden = usePendingDeletesStore.getState().hidden
  const archived = new Set(useSettingsStore.getState().archivedThreadIds)
  useChatStore.setState((state) => {
    const known = new Map(state.threads.map((t) => [t.id, t]))
    if (!known.has(session.threadId)) return state
    const settings = { ...state.settingsByThread }
    let changed = false
    const added = []
    for (const job of jobs) {
      const id = job.threadId
      const member = session.team.members.find((m) => m.id === job.memberId)
      const existing = known.get(id)
      if (
        !member ||
        hidden[id] ||
        archived.has(id) ||
        (existing && existing.parentThreadId !== session.threadId)
      )
        continue
      if (!existing)
        added.push({
          id,
          title: `[Sub Agent] ${job.name || member.name}`,
          projectPath: session.projectPath,
          projectName:
            session.projectPath.split(/[\\/]/).filter(Boolean).at(-1) ??
            "Project",
          parentThreadId: session.threadId,
          messages: [],
          createdAt: job.createdAt,
          updatedAt: job.finishedAt ?? job.createdAt,
        })
      const saved = settings[id]
      const provider = providers.find(
        (p) =>
          p.providerKind === member.providerKind &&
          p.providerInstanceId === member.providerInstanceId
      )
      const providerId = provider?.id ?? member.providerInstanceId
      const resolveAccount =
        saved?.selectedProviderId === member.providerInstanceId &&
        providerId !== member.providerInstanceId
      if (saved?.orchestrationWorker && saved.selectedModel && !resolveAccount)
        continue
      settings[id] = {
        ...saved,
        orchestrationWorker: true,
        permissionLevel:
          saved?.permissionLevel ??
          (session.permissionLevel === "read-only"
            ? "read-only"
            : "ask-on-edit"),
        selectedProviderId: resolveAccount
          ? providerId
          : (saved?.selectedProviderId ?? providerId),
        selectedModel: saved?.selectedModel ?? member.modelId,
        ...(!existing && !saved?.selectedModel
          ? {
              chatMode: "agent" as const,
              modelSelectionByProvider: {
                [providerId]: {
                  selectedModel: member.modelId,
                  thinkingMode:
                    job.reasoningEffort ?? member.reasoningEffort ?? null,
                  fastMode: false,
                  contextWindow: "1m",
                  optionSelections: [],
                },
              },
            }
          : {}),
      }
      changed = true
    }
    if (!added.length && !changed) return state
    return {
      threads: added.length ? [...added, ...state.threads] : state.threads,
      settingsByThread: changed ? settings : state.settingsByThread,
    }
  })
}

/** Adopt a backend-created thread; never create a second thread or overwrite its transcript. */
export function openOrchestratorChat(
  session: OrchestratorSession,
  providers: readonly UiProvider[],
  workerThreadId?: string
): void {
  const id = adoptOrchestratorChat(session, providers, workerThreadId)
  const store = useChatStore.getState()
  if (typeof window === "undefined") store.setActiveThread(id)
  else
    openChatFromList(
      id,
      store.threads.find((thread) => thread.id === id)?.title
    )
}

/** Preparing a worker for a drag or split must not replace the source pane. */
export function adoptOrchestratorChat(
  session: OrchestratorSession,
  providers: readonly UiProvider[],
  workerThreadId?: string
): string {
  const job = workerThreadId
    ? session.jobs.findLast(
        (candidate) => candidate.threadId === workerThreadId
      )
    : undefined
  const member = job
    ? session.team.members.find((candidate) => candidate.id === job.memberId)
    : undefined
  if (workerThreadId && (!job || !member))
    throw new Error("This worker no longer belongs to the team.")
  const model = member ?? session.team.main
  const provider = providers.find(
    (candidate) =>
      candidate.providerKind === model.providerKind &&
      candidate.providerInstanceId === model.providerInstanceId
  )
  const providerId = provider?.id ?? model.providerInstanceId
  const id = workerThreadId ?? session.threadId
  useChatStore.setState((state) => ({
    threads: state.threads.some((thread) => thread.id === id)
      ? state.threads
      : [
          {
            id,
            title: member
              ? `[Sub Agent] ${job?.name || member.name}`
              : "Orchestration",
            projectPath: session.projectPath,
            projectName:
              session.projectPath.split(/[\\/]/).filter(Boolean).at(-1) ??
              "Project",
            parentThreadId: member ? session.threadId : null,
            messages: [],
            createdAt: job?.createdAt ?? session.createdAt,
            updatedAt: job?.createdAt ?? session.createdAt,
          },
          ...state.threads,
        ],
  }))
  const store = useChatStore.getState()
  if (!member) restoreOrchestrationSelection(session)
  else if (!store.settingsByThread[id]?.orchestrationWorker)
    store.setThreadSetting(id, "orchestrationWorker", true)
  const saved = store.settingsByThread[id]
  // The backend grants access for the current turn. Opening any chat,
  // including an earlier worker, must never persist that turn's bypass.
  if (saved?.permissionLevel == null) {
    store.setThreadSetting(
      id,
      "permissionLevel",
      session.permissionLevel === "read-only" ? "read-only" : "ask-on-edit"
    )
  }
  // Navigating back must not overwrite a model the user selected in this chat.
  if ((!member || saved?.orchestrationWorker) && saved?.selectedModel) return id
  store.setThreadSetting(id, "selectedProviderId", providerId)
  store.setThreadSetting(id, "selectedModel", model.modelId)
  store.setThreadSetting(id, "modelSelectionByProvider", {
    [providerId]: {
      selectedModel: model.modelId,
      thinkingMode: job?.reasoningEffort ?? member?.reasoningEffort ?? null,
      fastMode: false,
      contextWindow: "1m",
      optionSelections: [],
    },
  })
  store.setThreadSetting(id, "chatMode", "agent")
  return id
}
