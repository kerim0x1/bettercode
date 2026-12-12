"use client"

import { useControllableState } from "@radix-ui/react-use-controllable-state"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { cn } from "@/lib/utils"
import { useStreamdownPlugins } from "@/components/ai-elements/streamdown-plugins"
import { BrainIcon, ChevronDownIcon } from "lucide-react"
import type { ComponentProps, ReactNode } from "react"
import {
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { Streamdown } from "streamdown"

import { useVisibilityInterval } from "@/hooks/use-visibility-interval"
import { AgentActivityOrb, agentActivityPillClassName } from "./agent-activity"
import { formatDuration } from "@/lib/format-duration"

interface ReasoningContextValue {
  isStreaming: boolean
  isOpen: boolean
  setIsOpen: (open: boolean) => void
  duration: number | undefined
  startedAt: number | null | undefined
}

const ReasoningContext = createContext<ReasoningContextValue | null>(null)

const useReasoning = () => {
  const context = useContext(ReasoningContext)
  if (!context) {
    throw new Error("Reasoning components must be used within Reasoning")
  }
  return context
}

export type ReasoningProps = ComponentProps<typeof Collapsible> & {
  isStreaming?: boolean
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  duration?: number
  /** Wall-clock timestamp (ms) when the active reasoning segment began. */
  startedAt?: number | null
}

const AUTO_CLOSE_DELAY = 1000
const MS_IN_S = 1000

export const Reasoning = memo(
  ({
    className,
    isStreaming = false,
    open,
    defaultOpen,
    onOpenChange,
    duration: durationProp,
    startedAt,
    children,
    ...props
  }: ReasoningProps) => {
    const resolvedDefaultOpen = defaultOpen ?? isStreaming
    // Track if defaultOpen was explicitly set to false (to prevent auto-open)
    const isExplicitlyClosed = defaultOpen === false

    const [isOpen, setIsOpen] = useControllableState<boolean>({
      defaultProp: resolvedDefaultOpen,
      onChange: onOpenChange,
      prop: open,
    })
    const [duration, setDuration] = useControllableState<number | undefined>({
      defaultProp: undefined,
      prop: durationProp,
    })

    const hasEverStreamedRef = useRef(isStreaming)
    const [hasAutoClosed, setHasAutoClosed] = useState(false)
    const [hasUserToggled, setHasUserToggled] = useState(false)
    const startTimeRef = useRef<number | null>(null)

    // Track when streaming starts and compute duration
    useEffect(() => {
      if (isStreaming) {
        hasEverStreamedRef.current = true
        if (startTimeRef.current === null) {
          startTimeRef.current = startedAt ?? Date.now()
        }
      } else if (startTimeRef.current !== null) {
        setDuration(Math.ceil((Date.now() - startTimeRef.current) / MS_IN_S))
        startTimeRef.current = null
      }
    }, [isStreaming, setDuration, startedAt])

    // Auto-open when streaming starts (unless explicitly closed)
    useEffect(() => {
      if (isStreaming && !isOpen && !isExplicitlyClosed && !hasUserToggled) {
        setIsOpen(true)
      }
    }, [isStreaming, isOpen, setIsOpen, isExplicitlyClosed, hasUserToggled])

    // Auto-close when streaming ends (once only, and only if it ever streamed)
    useEffect(() => {
      if (
        hasEverStreamedRef.current &&
        !isStreaming &&
        isOpen &&
        !hasUserToggled &&
        !hasAutoClosed
      ) {
        const timer = setTimeout(() => {
          setIsOpen(false)
          setHasAutoClosed(true)
        }, AUTO_CLOSE_DELAY)

        return () => clearTimeout(timer)
      }
    }, [isStreaming, isOpen, setIsOpen, hasAutoClosed, hasUserToggled])

    const handleOpenChange = useCallback(
      (newOpen: boolean) => {
        setHasUserToggled(true)
        setIsOpen(newOpen)
      },
      [setIsOpen]
    )

    const contextValue = useMemo(
      () => ({ duration, isOpen, isStreaming, setIsOpen, startedAt }),
      [duration, isOpen, isStreaming, setIsOpen, startedAt]
    )

    return (
      <ReasoningContext.Provider value={contextValue}>
        <Collapsible
          className={cn("not-prose", className)}
          onOpenChange={handleOpenChange}
          open={isOpen}
          {...props}
        >
          {children}
        </Collapsible>
      </ReasoningContext.Provider>
    )
  }
)

export type ReasoningTriggerProps = ComponentProps<
  typeof CollapsibleTrigger
> & {
  getThinkingMessage?: (
    isStreaming: boolean,
    duration?: number,
    startedAt?: number | null
  ) => ReactNode
}

export function LiveThinkingTimer({
  completedSeconds = 0,
  startedAt: startedAtProp,
}: {
  completedSeconds?: number
  startedAt?: number | null
}) {
  const [fallbackStartedAt] = useState(Date.now)
  const anchor =
    typeof startedAtProp === "number" &&
    Number.isFinite(startedAtProp) &&
    startedAtProp > 0
      ? startedAtProp
      : fallbackStartedAt
  const computeSeconds = () =>
    Math.max(0, Math.floor((Date.now() - anchor) / 1000))
  const [seconds, setSeconds] = useState(computeSeconds)
  useEffect(() => {
    setSeconds(computeSeconds())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchor])
  // Visibility-aware: timer pauses when the window is minimized /
  // backgrounded and resumes on focus. The computation is `Date.now() -
  // anchor` so switching threads or resuming shows the exact elapsed value.
  useVisibilityInterval(() => setSeconds(computeSeconds()), 500)
  const elapsedSeconds = seconds + Math.floor(completedSeconds)
  const text =
    elapsedSeconds >= 60
      ? `Thinking ${formatDuration(elapsedSeconds * MS_IN_S)}`
      : elapsedSeconds > 0
        ? `Thinking ${elapsedSeconds}s`
        : "Thinking..."
  return <span className="agent-activity-text tabular-nums">{text}</span>
}

const defaultGetThinkingMessage = (
  isStreaming: boolean,
  duration?: number,
  startedAt?: number | null
) => {
  if (isStreaming) {
    return (
      <LiveThinkingTimer completedSeconds={duration} startedAt={startedAt} />
    )
  }
  if (duration === undefined) {
    return <span>Thought for a few seconds</span>
  }
  if (duration <= 0) return <span>Thought</span>
  return <span>Thought for {formatDuration(duration * MS_IN_S)}</span>
}

export const ReasoningTrigger = memo(
  ({
    className,
    children,
    getThinkingMessage = defaultGetThinkingMessage,
    ...props
  }: ReasoningTriggerProps) => {
    const { isStreaming, isOpen, duration, startedAt } = useReasoning()

    return (
      <CollapsibleTrigger
        className={cn(
          "flex w-full items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground",
          isStreaming &&
            cn(
              agentActivityPillClassName,
              "min-h-10 text-left [&>p]:min-w-0 [&>p]:truncate"
            ),
          className
        )}
        {...props}
      >
        {children ?? (
          <>
            {isStreaming ? (
              <AgentActivityOrb state="solving" />
            ) : (
              <BrainIcon className="size-3.5" />
            )}
            {getThinkingMessage(isStreaming, duration, startedAt)}
            <ChevronDownIcon
              className={cn(
                "size-3.5 shrink-0 transition-transform",
                isOpen ? "rotate-180" : "rotate-0"
              )}
            />
          </>
        )}
      </CollapsibleTrigger>
    )
  }
)

export type ReasoningContentProps = ComponentProps<
  typeof CollapsibleContent
> & {
  children: string
}

export const ReasoningContent = memo(
  ({ className, children, ...props }: ReasoningContentProps) => {
    const streamdownPlugins = useStreamdownPlugins()
    return (
      <CollapsibleContent
        className={cn(
          "mt-4 text-sm",
          "text-muted-foreground outline-none data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:slide-out-to-top-2 data-[state=open]:animate-in data-[state=open]:slide-in-from-top-2",
          className
        )}
        {...props}
      >
        <Streamdown plugins={streamdownPlugins}>{children}</Streamdown>
      </CollapsibleContent>
    )
  }
)

Reasoning.displayName = "Reasoning"
ReasoningTrigger.displayName = "ReasoningTrigger"
ReasoningContent.displayName = "ReasoningContent"
