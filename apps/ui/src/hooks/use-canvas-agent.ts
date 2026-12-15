import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react"
import {
  canvasAgentSelection,
  createCanvasBatch,
  MAX_CANVAS_SELECTION,
  type CanvasBoard,
  type CanvasStep,
} from "@/lib/canvas-agent"
import {
  useCanvasAgentBridge,
  type CanvasAgentBridge,
} from "@/lib/canvas-agent-bridge"
import { useChatStore } from "@/lib/chat-store"
import { canvasBounds, type CanvasRect } from "@/lib/project-canvas"
import { toast } from "@/lib/toast"

const noCards = new Map<string, CanvasRect>()

export interface CanvasAgentActivity {
  token: string
  steps: CanvasStep[]
  complete: boolean
}

interface CanvasAgentOptions {
  threadId: string | null
  board: CanvasBoard
  cards: ReadonlyMap<string, CanvasRect>
  selection: ReadonlySet<string>
  apply: (board: CanvasBoard) => void
  fitBounds: (rect: CanvasRect) => void
}

/**
 * A subscription exists only between a local /canvas submission and its
 * first complete answer. Streaming assistant text is the sole input. Neither
 * a remount nor a transcript import can play a saved answer into the board.
 */
export function useCanvasAgent(options: CanvasAgentOptions) {
  const { threadId, board, selection, fitBounds, apply } = options
  // Only pinned-note geometry depends on the drag preview. Resolve that
  // geometry at send time, without republishing the composer on every frame.
  const selectedCount = useMemo(
    () => canvasAgentSelection(board, selection, noCards).size,
    [board, selection]
  )
  const published = useRef<CanvasAgentBridge | null>(null)
  const [activity, setActivity] = useState<CanvasAgentActivity | null>(null)
  const stop = useRef<(() => void) | null>(null)
  const current = useRef(options)
  const boardAtStart = useRef<CanvasBoard | null>(null)
  const completed = useRef<{ board: CanvasBoard; owner: string } | null>(null)
  const mounted = useRef(false)
  const cancel = useCallback(() => {
    stop.current?.()
    stop.current = null
    completed.current = null
    boardAtStart.current = null
    setActivity(null)
  }, [])

  useLayoutEffect(() => {
    current.current = options
    // Drop a cursor still finishing its route if the user undoes, changes
    // the board again or switches away from the owning chat.
    const last = completed.current
    if (
      last &&
      (last.owner !== threadId ||
        last.board.objects !== board.objects ||
        last.board.notes !== board.notes ||
        last.board.connections !== board.connections)
    )
      cancel()
    if (stop.current && options.board !== boardAtStart.current) {
      cancel()
      toast.info(
        "The board changed. Send /canvas again to use the latest version."
      )
    }
  })
  useLayoutEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      stop.current?.()
      if (useCanvasAgentBridge.getState() === published.current)
        useCanvasAgentBridge.setState(null, true)
    }
  }, [])
  useLayoutEffect(() => {
    const bridge = {
      threadId,
      selected: selectedCount,
      issue:
        selectedCount > MAX_CANVAS_SELECTION
          ? `Select at most ${MAX_CANVAS_SELECTION} items for the agent.`
          : selectedCount !== selection.size
            ? "Deselect locked items, images and embedded pages before sending."
            : null,
      start(owner: string, messageId: string) {
        const chat = useChatStore.getState()
        const stream = chat.streamingByThread[owner]
        if (
          !mounted.current ||
          current.current.board !== board ||
          current.current.selection !== selection ||
          chat.activeThreadId !== owner ||
          (threadId && threadId !== owner) ||
          !stream?.isStreaming
        ) {
          throw new Error(
            "The Canvas selection or chat changed before sending. Try again."
          )
        }
        cancel()
        const { cards } = current.current
        const selected = canvasAgentSelection(board, selection, cards)
        const batch = createCanvasBatch(board, selected, cards)
        const token = batch.token
        setActivity({ token, steps: [], complete: false })
        boardAtStart.current = board
        let turn = stream.activeTurnId
        let count = 0
        stop.current = useChatStore.subscribe((state, previous) => {
          const next = state.streamingByThread[owner]
          if (
            state.activeThreadId !== owner ||
            !next?.isStreaming ||
            next.turnStartedAt !== stream.turnStartedAt ||
            (turn && next.activeTurnId !== turn)
          ) {
            cancel()
            if (state.activeThreadId === owner)
              toast.info("No Canvas edits were applied.")
            return
          }
          turn ??= next.activeTurnId
          if (
            !next.streamingText ||
            previous.streamingByThread[owner]?.streamingText ===
              next.streamingText
          )
            return
          const latestUser = state.threads
            .find((item) => item.id === owner)
            ?.messages.findLast((message) => message.role === "user")
          if (latestUser?.id !== messageId || current.current.board !== board) {
            cancel()
            return
          }
          const result = batch.read(next.streamingText)
          if (!result) {
            cancel()
            toast.info("No Canvas edits were applied. Check the agent’s reply.")
            return
          }
          const { steps, board: finished } = result
          if (steps.length === count && !finished) return
          count = steps.length
          setActivity({ token, steps, complete: !!finished })
          fitBounds(canvasBounds(steps.map((step) => step.rect)))
          if (finished) {
            stop.current?.()
            stop.current = null
            completed.current = { board: finished, owner }
            boardAtStart.current = null
            apply(finished)
          }
        })
        return batch.prompt
      },
    }
    published.current = bridge
    useCanvasAgentBridge.setState(bridge, true)
  }, [threadId, board, selection, selectedCount, fitBounds, apply, cancel])
  return { activity, cancel }
}
