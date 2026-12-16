import { useCallback, useEffect, useRef, useState } from "react"
import type { GitStatus } from "@betterc0de/schema"
import {
  gitCheckoutBranch,
  gitCommit,
  gitDiscard,
  gitFetch,
  gitInit,
  gitPull,
  gitPush,
  gitStage,
  gitStageAll,
  gitStash,
  gitStashPop,
  gitUnstage,
  gitUnstageAll,
} from "@/services/backend/gitApi"
import {
  formatCommitMessageError,
  generateWorkspaceCommitMessage,
  isCommitGenerationAbortError,
} from "@/lib/git-commit-message"
import { createLogger } from "@/lib/logger"
import type { GitConfirmAction } from "./git-panel-utils"

const log = createLogger("git-panel")

export interface UseGitActionsInput {
  cwd: string
  status: GitStatus | null
  refresh: (silent?: boolean) => Promise<void>
  refreshBranches: () => Promise<void>
  syncActiveThreadBranch: (branch: string | null | undefined) => void
  setCurrentBranch: (branch: string) => void
}

function useBranchActions(
  {
    cwd,
    refreshBranches,
    syncActiveThreadBranch,
    setCurrentBranch,
  }: UseGitActionsInput,
  confirm: (action: GitConfirmAction) => void
) {
  const [newBranchName, setNewBranchName] = useState("")
  const [branchError, setBranchError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const generation = useRef({ id: 0 })

  useEffect(() => {
    setNewBranchName("")
    setBranchError(null)
    setBusy(false)
    const request = generation.current
    return () => {
      request.id++
    }
  }, [cwd])

  async function checkout(branch: string, create: boolean) {
    if (!branch || busy) return
    const request = ++generation.current.id
    setBusy(true)
    setBranchError(null)
    try {
      await gitCheckoutBranch(cwd, branch, create)
      if (generation.current.id !== request) return
      if (create) setNewBranchName("")
      setCurrentBranch(branch)
      syncActiveThreadBranch(branch)
      void refreshBranches()
    } catch (err) {
      if (generation.current.id !== request) return
      const message = create
        ? "Could not create branch"
        : "Could not switch branch"
      log.warn(message, branch, err)
      setBranchError(err instanceof Error ? err.message : message)
    } finally {
      if (generation.current.id === request) setBusy(false)
    }
  }

  return {
    newBranchName,
    busy,
    branchError,
    onNewBranchNameChange(name: string) {
      setBranchError(null)
      setNewBranchName(name)
    },
    onCreateBranch: () => checkout(newBranchName.trim(), true),
    onCheckout(branch: string) {
      confirm({
        title: "Switch branch?",
        description: `Switch the workspace to "${branch}"? Git will stop if local changes cannot be carried safely.`,
        action: () => checkout(branch, false),
      })
    },
  }
}

/**
 * The git panel's actions and the state they drive: the commit message and
 * its generation, remote fetch/push/pull progress and errors, branch creation
 * and checkout, staging, discarding and stashing. Destructive and remote
 * actions are not run directly; they set `confirmAction`, which the panel's
 * confirmation dialog runs. gitApi publishes successful mutations to the
 * workspace store, including the status returned by fetch.
 */
export function useGitActions(input: UseGitActionsInput) {
  const { cwd, status, refresh } = input
  const [commitMsg, setCommitMsg] = useState("")
  const [commitError, setCommitError] = useState<string | null>(null)
  const [remoteError, setRemoteError] = useState<string | null>(null)
  const [isCommitting, setIsCommitting] = useState(false)
  const [isGeneratingCommit, setIsGeneratingCommit] = useState(false)
  const [isPushing, setIsPushing] = useState(false)
  const [isPulling, setIsPulling] = useState(false)
  const [isFetching, setIsFetching] = useState(false)
  const [lastFetchedAt, setLastFetchedAt] = useState<Date | null>(null)
  const remoteFetchRef = useRef({ id: 0 })
  const [confirmAction, setConfirmAction] = useState<GitConfirmAction | null>(
    null
  )
  const branchActions = useBranchActions(input, setConfirmAction)
  const commitGenerationRef = useRef({ id: 0 })
  const generatingCommitRef = useRef(false)
  const commitGenerationAbortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    setIsFetching(false)
    setLastFetchedAt(null)
    setRemoteError(null)
    setCommitMsg("")
    setCommitError(null)
    setConfirmAction(null)
    setIsGeneratingCommit(false)
    generatingCommitRef.current = false
    commitGenerationAbortRef.current?.abort()
    commitGenerationAbortRef.current = null
    const generation = commitGenerationRef.current
    const remoteGeneration = remoteFetchRef.current
    return () => {
      generation.id++
      remoteGeneration.id++
      generatingCommitRef.current = false
      commitGenerationAbortRef.current?.abort()
      commitGenerationAbortRef.current = null
    }
  }, [cwd])

  const handleCommit = useCallback(async () => {
    if (!commitMsg.trim() || isCommitting || isGeneratingCommit) return
    setIsCommitting(true)
    setCommitError(null)
    try {
      // VS Code-style smart commit: if the user has unstaged changes
      // (modified files or untracked files) but nothing in the index,
      // stage everything before the commit. Without this, clicking
      // Commit on a freshly modified file is a no-op — `git commit`
      // only commits what's in the index, and the prior implementation
      // silently looked successful because the backend swallows
      // "nothing to commit" as a non-error.
      const hasStaged = (status?.staged.length ?? 0) > 0
      const hasUnstaged =
        (status?.modified.length ?? 0) > 0 ||
        (status?.untracked.length ?? 0) > 0
      if (!hasStaged && hasUnstaged) {
        await gitStageAll(cwd)
      }
      await gitCommit(cwd, commitMsg.trim())
      setCommitMsg("")
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      log.warn("Git commit failed", err)
      setCommitError(message)
    }
    setIsCommitting(false)
  }, [cwd, commitMsg, isCommitting, isGeneratingCommit, status])

  const handleGenerateCommitMessage = useCallback(async () => {
    if (
      !status ||
      isGeneratingCommit ||
      generatingCommitRef.current ||
      isCommitting
    )
      return
    const request = ++commitGenerationRef.current.id
    const controller = new AbortController()
    commitGenerationAbortRef.current?.abort()
    commitGenerationAbortRef.current = controller
    generatingCommitRef.current = true
    setIsGeneratingCommit(true)
    setCommitError(null)
    try {
      const message = await generateWorkspaceCommitMessage(cwd, {
        signal: controller.signal,
      })
      if (commitGenerationRef.current.id === request) setCommitMsg(message)
    } catch (error) {
      if (
        commitGenerationRef.current.id !== request ||
        controller.signal.aborted ||
        isCommitGenerationAbortError(error)
      ) {
        return
      }
      setCommitError(formatCommitMessageError(error))
    } finally {
      if (commitGenerationAbortRef.current === controller) {
        commitGenerationAbortRef.current = null
      }
      if (commitGenerationRef.current.id === request) {
        generatingCommitRef.current = false
        setIsGeneratingCommit(false)
      }
    }
  }, [cwd, isGeneratingCommit, isCommitting, status])

  const handleFetch = useCallback(async () => {
    if (isFetching || isPushing || isPulling || isCommitting) return
    const request = ++remoteFetchRef.current.id
    setIsFetching(true)
    setRemoteError(null)
    try {
      await gitFetch(cwd)
      if (request !== remoteFetchRef.current.id) return
      setLastFetchedAt(new Date())
    } catch (err) {
      if (request !== remoteFetchRef.current.id) return
      setLastFetchedAt(null)
      setRemoteError(err instanceof Error ? err.message : String(err))
    } finally {
      if (request === remoteFetchRef.current.id) setIsFetching(false)
    }
  }, [cwd, isFetching, isPushing, isPulling, isCommitting])

  const handlePush = useCallback(() => {
    const branch = status?.branch || "main"
    const upstream = status?.upstream ?? null
    const ahead = status?.ahead ?? 0
    const isPublish = !upstream
    setConfirmAction({
      title: isPublish ? "Publish branch?" : "Push to remote?",
      description: isPublish
        ? `Branch "${branch}" has no upstream — publish to origin/${branch} now? Future pushes will go there automatically.`
        : `Push ${ahead} ${ahead === 1 ? "commit" : "commits"} on "${branch}" to ${upstream}.`,
      action: async () => {
        setIsPushing(true)
        setRemoteError(null)
        try {
          if (isPublish) {
            await gitPush(cwd, { setUpstream: true, branch })
          } else {
            await gitPush(cwd)
          }
        } catch (err) {
          // Backend's git service classifies common push failures
          // (no upstream, no remote, auth, non-fast-forward, …) into
          // user-friendly messages with a 4xx status; sanitizeError
          // passes those through verbatim. Anything we couldn't
          // classify still arrives as the generic 500 envelope.
          const message = err instanceof Error ? err.message : String(err)
          log.warn("Git push failed", err)
          setRemoteError(message)
        }
        setIsPushing(false)
      },
    })
  }, [cwd, status])

  const handlePull = useCallback(() => {
    setConfirmAction({
      title: "Pull from remote?",
      description: `Pull latest changes from the remote into "${status?.branch || "main"}".`,
      action: async () => {
        setIsPulling(true)
        setRemoteError(null)
        try {
          await gitPull(cwd)
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err)
          log.warn("Git pull failed", err)
          setRemoteError(message)
        }
        setIsPulling(false)
      },
    })
  }, [cwd, status])

  const handleDiscard = useCallback(
    (file: string) => {
      setConfirmAction({
        title: "Discard changes?",
        description: `All changes to "${file}" will be permanently lost. This cannot be undone.`,
        action: async () => {
          try {
            await gitDiscard(cwd, file)
          } catch {
            void refresh()
          }
        },
      })
    },
    [cwd, refresh]
  )

  const handleStageFile = useCallback(
    async (file: string) => {
      try {
        await gitStage(cwd, [file])
      } catch (err) {
        log.warn("Failed to stage file:", file, err)
      }
    },
    [cwd]
  )

  const handleUnstageFile = useCallback(
    async (file: string) => {
      try {
        await gitUnstage(cwd, [file])
      } catch (err) {
        log.warn("Failed to unstage file:", file, err)
      }
    },
    [cwd]
  )

  const handleStageAll = useCallback(async () => {
    try {
      await gitStageAll(cwd)
    } catch (err) {
      log.warn("Failed to stage all files", err)
    }
  }, [cwd])

  const handleUnstageAll = useCallback(async () => {
    try {
      await gitUnstageAll(cwd)
    } catch (err) {
      log.warn("Failed to unstage all files", err)
    }
  }, [cwd])

  const handleStash = useCallback(() => {
    setConfirmAction({
      title: "Stash changes?",
      description:
        "Move tracked workspace changes into a Git stash and restore the working tree.",
      action: async () => {
        try {
          await gitStash(cwd)
        } catch (err) {
          log.warn("Git stash failed", err)
        }
      },
    })
  }, [cwd])

  const handleStashPop = useCallback(() => {
    setConfirmAction({
      title: "Apply latest stash?",
      description:
        "Apply and remove the latest stash. Overlapping workspace edits may produce merge conflicts.",
      action: async () => {
        try {
          await gitStashPop(cwd)
        } catch (err) {
          log.warn("Git stash pop failed", err)
        }
      },
    })
  }, [cwd])

  const handleInit = useCallback(async () => {
    try {
      await gitInit(cwd)
    } catch (err) {
      log.warn("Git init failed", err)
    }
  }, [cwd])

  return {
    commitMsg,
    setCommitMsg,
    commitError,
    setCommitError,
    remoteError,
    setRemoteError,
    isCommitting,
    isGeneratingCommit,
    isPushing,
    isPulling,
    isFetching,
    lastFetchedAt,
    confirmAction,
    setConfirmAction,
    branchActions,
    handleCommit,
    handleGenerateCommitMessage,
    handleFetch,
    handlePush,
    handlePull,
    handleDiscard,
    handleStageFile,
    handleUnstageFile,
    handleStageAll,
    handleUnstageAll,
    handleStash,
    handleStashPop,
    handleInit,
  }
}
