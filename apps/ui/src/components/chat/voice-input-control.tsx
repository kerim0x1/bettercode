import { useEffect, useId, useState, type ComponentProps } from "react"
import { CheckIcon, ChevronDownIcon, MicIcon, XIcon } from "lucide-react"
import { HugeiconsIcon } from "@hugeicons/react"
import { AiMicIcon } from "@hugeicons/core-free-icons"
import { cn } from "@/lib/utils"
import { PromptInputButton } from "@/components/ai-elements/prompt-input"
import { Spinner } from "@/components/kibo-ui/spinner"
import type { DictationPhase } from "@/lib/deepgram-session"
import type { LevelListener } from "@/lib/dictation-meter"
import "./voice-input-control.css"

export interface VoiceInputState {
  isRecording: boolean
  recordingInputId?: string
  release?: () => void
  phase?: DictationPhase
  cancel?: () => void
  stop?: () => void
  subscribeLevel?: (listener: LevelListener) => () => void
}

/** A split can contain multiple unsaved drafts with the same null thread ID.
 * The recording belongs to the exact input and ends when its draft changes. */
export function useComposerVoice(
  voice: VoiceInputState,
  draftKey: string | null
) {
  const inputId = useId()
  const ownsRecording = voice.recordingInputId === inputId
  const release = ownsRecording ? voice.release : undefined
  useEffect(() => release, [release, draftKey])
  return {
    inputId,
    voice:
      voice.recordingInputId && !ownsRecording
        ? { ...voice, isRecording: false }
        : voice,
  }
}

type VoiceInputControlProps = {
  voice: VoiceInputState
  voiceSetupComplete: boolean
  plain?: boolean
  size?: "icon-xs" | "icon-sm"
  onClick?: ComponentProps<typeof PromptInputButton>["onClick"]
  onContextMenu?: ComponentProps<typeof PromptInputButton>["onContextMenu"]
  onOpenSettings?: () => void
}

const silence = Array<number>(16).fill(0)

/** Rolling amplitude history. A quiet microphone produces a dotted line. */
function DictationMeter({
  subscribeLevel,
}: Pick<VoiceInputState, "subscribeLevel">) {
  const [history, setHistory] = useState(silence)
  useEffect(
    () =>
      subscribeLevel?.((level) => {
        setHistory((previous) => [...previous.slice(1), level])
      }),
    [subscribeLevel]
  )
  return (
    <span
      data-dictation-meter=""
      role="meter"
      aria-label="Microphone level"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(history.at(-1)! * 100)}
    >
      {history.map((level, index) => (
        <i
          key={index}
          aria-hidden="true"
          style={{ transform: `scaleY(${0.14 + level * 0.86})` }}
        />
      ))}
    </span>
  )
}

/** Idle keeps the original microphone and optional settings menu. Recording
 * replaces it with two explicit non-submit actions until the last result. */
export function VoiceInputControl({
  voice,
  voiceSetupComplete,
  plain = false,
  size = "icon-sm",
  onClick,
  onContextMenu,
  onOpenSettings,
}: VoiceInputControlProps) {
  const isCompact = size === "icon-xs"
  // Another pane owns the microphone. Keep this pane's submit button usable.
  if (!voice.isRecording && voice.recordingInputId) return null
  if (voice.isRecording) {
    const pending =
      voice.phase === "connecting"
        ? "Connecting to microphone"
        : voice.phase === "finishing"
          ? "Finishing dictation"
          : null
    return (
      <div
        data-dictation-controls={voice.phase ?? "recording"}
        role="group"
        aria-label="Dictation"
        onKeyDown={(event) => {
          if (event.key === "Escape" && voice.cancel) {
            event.stopPropagation()
            event.preventDefault()
            voice.cancel()
          }
        }}
      >
        <span className="sr-only" role="status">
          {pending ?? "Recording"}
        </span>
        <DictationMeter
          subscribeLevel={pending ? undefined : voice.subscribeLevel}
        />
        <PromptInputButton
          type="button"
          aria-label="Cancel dictation"
          tooltip="Cancel dictation"
          size={size}
          onClick={voice.cancel}
          disabled={!voice.cancel}
        >
          <XIcon aria-hidden="true" />
        </PromptInputButton>
        <PromptInputButton
          type="button"
          aria-label={pending ?? "Accept dictation"}
          tooltip={pending ?? "Accept dictation"}
          size={size}
          variant="default"
          disabled={!!pending}
          onClick={voice.stop ?? onClick}
        >
          {pending ? (
            <Spinner variant="bars" size={15} />
          ) : (
            <CheckIcon aria-hidden="true" />
          )}
        </PromptInputButton>
      </div>
    )
  }
  const label = voiceSetupComplete ? "Voice input" : "Setup voice input"
  const hasSettings = !!onOpenSettings
  const radius = isCompact ? "rounded-xl" : "rounded-2xl"

  // Shared skin so the mic and the chevron segment read as one control.
  const surface =
    "border-border/60 bg-muted/40 text-muted-foreground hover:bg-muted/70 hover:text-foreground"

  return (
    <div className="group/mic inline-flex items-center">
      <div
        className={cn(
          "relative inline-flex items-center justify-center",
          isCompact ? "size-6" : "size-8"
        )}
      >
        <PromptInputButton
          aria-label={label}
          tooltip={label}
          size={size}
          onClick={onClick}
          onContextMenu={onContextMenu}
          className={cn(
            "relative z-10 shrink-0 border shadow-sm transition-[color,background-color,border-color,box-shadow]",
            radius,
            surface,
            plain && "border-transparent bg-transparent shadow-none",
            hasSettings && "rounded-r-none border-r-0"
          )}
        >
          {plain ? (
            <MicIcon className="size-4" />
          ) : (
            <HugeiconsIcon
              icon={AiMicIcon}
              strokeWidth={2}
              className={isCompact ? "size-4" : "size-[18px]"}
            />
          )}
        </PromptInputButton>
        {/* Not-configured hint. Silent until the user looks at it — the
            button's own tooltip already says "Setup voice input". */}
        {!voiceSetupComplete && (
          <span
            aria-hidden
            className="absolute -top-px -right-px z-20 size-1.5 rounded-full bg-amber-500 ring-2 ring-background"
          />
        )}
      </div>
      {hasSettings && (
        <PromptInputButton
          aria-label="Voice settings"
          tooltip="Voice settings"
          size={size}
          onClick={onOpenSettings}
          className={cn(
            "z-10 shrink-0 border px-0 shadow-sm transition-[color,background-color,border-color,box-shadow]",
            radius,
            surface,
            "rounded-l-none",
            isCompact ? "w-4" : "w-5"
          )}
        >
          <ChevronDownIcon
            className={isCompact ? "size-2.5" : "size-3"}
            strokeWidth={2.25}
          />
        </PromptInputButton>
      )}
    </div>
  )
}
