/**
 * Voice input setup: where speech becomes text (a Whisper model on this
 * computer, or Deepgram), the language, the model with its download, and
 * the microphone with a live level meter.
 */

import { useEffect, useRef, useState, type ReactNode } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { AiMicIcon } from "@hugeicons/core-free-icons"
import {
  CheckIcon,
  CloudIcon,
  DownloadIcon,
  LaptopIcon,
  Loader2Icon,
  LockIcon,
  Trash2Icon,
} from "lucide-react"
import { cn } from "@/lib/utils"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { useVoiceStore, type VoiceEngine } from "@/lib/voice-store"
import {
  findLocalSpeechModel,
  formatModelSize,
  modelSupportsLanguage,
  modelVariant,
  recommendedModelId,
} from "@/lib/local-speech/catalog"
import { whisperLanguage } from "@/lib/local-speech/languages"
import { useLocalSpeechStore } from "@/lib/local-speech/speech-engine"
import {
  DeepgramLanguagePicker,
  LocalLanguagePicker,
} from "./voice-language-picker"
import { RuntimeBadge, VoiceModelList } from "./voice-model-list"
import { VoiceMicField } from "./voice-mic-field"
import { DeepgramKeyField } from "./deepgram-key-field"

interface VoiceSetupModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Called after saving; the caller starts dictating. */
  onSaved?: () => void
}

function Section({
  title,
  aside,
  children,
}: {
  title: string
  aside?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="space-y-2.5">
      <div className="flex min-h-5 items-center justify-between gap-2">
        <h3 className="text-[12px] font-medium text-muted-foreground">
          {title}
        </h3>
        {aside}
      </div>
      {children}
    </section>
  )
}

const ENGINES: ReadonlyArray<{
  value: VoiceEngine
  label: string
  icon: typeof LaptopIcon
}> = [
  { value: "local", label: "On this computer", icon: LaptopIcon },
  { value: "deepgram", label: "Deepgram cloud", icon: CloudIcon },
]

function EngineSwitch({
  value,
  onChange,
}: {
  value: VoiceEngine
  onChange: (engine: VoiceEngine) => void
}) {
  return (
    <div
      role="radiogroup"
      aria-label="Speech engine"
      className="grid grid-cols-2 gap-1 rounded-xl bg-foreground/[0.05] p-1"
    >
      {ENGINES.map(({ value: engine, label, icon: Icon }) => {
        const on = engine === value
        return (
          <button
            key={engine}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(engine)}
            className={cn(
              "flex h-8 items-center justify-center gap-1.5 rounded-lg text-[12.5px] transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/30",
              on
                ? "bg-foreground/[0.08] font-medium text-foreground"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            <Icon aria-hidden="true" className="size-3.5" />
            {label}
          </button>
        )
      })}
    </div>
  )
}

export function VoiceSetupModal(props: VoiceSetupModalProps) {
  const loaded = useVoiceStore((s) => s.loaded)
  const loadFailed = useVoiceStore((s) => s.loadFailed)
  const init = useVoiceStore((s) => s.init)

  useEffect(() => {
    if (props.open) void init()
  }, [props.open, init])

  if (!props.open) return null
  // Mount the form only after the backend has confirmed the stored settings.
  // This keeps a slow initial read from overwriting edits or showing defaults.
  if (loaded) return <VoiceSetupForm {...props} />
  return (
    <Dialog open onOpenChange={props.onOpenChange}>
      <DialogContent>
        <DialogTitle>Voice input</DialogTitle>
        <DialogDescription role={loadFailed ? "alert" : "status"}>
          {loadFailed
            ? "Could not load your voice settings."
            : "Loading voice settings…"}
        </DialogDescription>
        {loadFailed && <Button onClick={() => void init()}>Try again</Button>}
      </DialogContent>
    </Dialog>
  )
}

function VoiceSetupForm({ open, onOpenChange, onSaved }: VoiceSetupModalProps) {
  const voice = useVoiceStore()
  const runtime = useLocalSpeechStore((s) => s.runtime)
  const downloaded = useLocalSpeechStore((s) => s.downloaded)
  const downloads = useLocalSpeechStore((s) => s.downloads)

  const [engine, setEngine] = useState<VoiceEngine>(voice.voiceEngine)
  const [language, setLanguage] = useState(voice.voiceLanguage)
  const [modelId, setModelId] = useState(voice.localModelId)
  const [micId, setMicId] = useState(voice.micDeviceId)
  const [apiKey, setApiKey] = useState("")
  const [clearStoredKey, setClearStoredKey] = useState(false)
  const [saving, setSaving] = useState(false)
  /** "Download & start" waits for this model, then starts dictating. */
  const waitingFor = useRef<string | null>(null)
  const openRef = useRef(open)

  useEffect(() => {
    openRef.current = true
    void useLocalSpeechStore.getState().init()
    return () => {
      // Closing while saving or downloading must never start dictation.
      openRef.current = false
      waitingFor.current = null
    }
  }, [])

  useEffect(() => {
    if (open && !modelId && runtime) setModelId(recommendedModelId(runtime))
  }, [open, modelId, runtime])

  const spokenLanguage = whisperLanguage(language)
  const model = findLocalSpeechModel(modelId)
  const modelReady = !!(model && downloaded[model.id])
  const modelDownload = model ? downloads[model.id] : undefined
  const modelSupported = !model || modelSupportsLanguage(model, spokenLanguage)
  const storedKey = voice.deepgramConfigured && !clearStoredKey
  const removeOnly = engine === "deepgram" && clearStoredKey && !apiKey.trim()

  const changeLanguage = (code: string) => {
    setLanguage(code)
    // An English-only model gives way to its multilingual twin.
    if (model && !modelSupportsLanguage(model, whisperLanguage(code))) {
      setModelId(model.id.replace(/\.en$/, ""))
    }
  }

  const persist = () => {
    if (removeOnly) return voice.update({ deepgramApiKey: "" })
    return voice.update({
      ...(engine === "deepgram" && apiKey.trim()
        ? { deepgramApiKey: apiKey.trim() }
        : {}),
      micDeviceId: micId,
      voiceLanguage: language,
      voiceEngine: engine,
      localModelId: modelId,
    })
  }

  const finish = () => {
    onOpenChange(false)
    onSaved?.()
  }

  const handlePrimary = async () => {
    setSaving(true)
    try {
      await persist()
      setApiKey("")
      setClearStoredKey(false)
    } catch {
      // Keep the draft in this form so a failed save can be retried.
      return
    } finally {
      setSaving(false)
    }
    if (!openRef.current) return
    if (removeOnly) {
      onOpenChange(false)
      return
    }
    if (engine === "local" && model && !modelReady) {
      waitingFor.current = model.id
      const done = await useLocalSpeechStore.getState().download(model.id)
      if (waitingFor.current !== model.id) return
      waitingFor.current = null
      if (done && openRef.current) finish()
      return
    }
    finish()
  }

  let primaryLabel = "Save & start"
  let primaryIcon: ReactNode = <CheckIcon aria-hidden="true" />
  let primaryDisabled = saving
  if (engine === "local") {
    if (!model || !runtime) {
      primaryLabel = "Choose a model"
      primaryDisabled = true
    } else if (!modelSupported) {
      primaryLabel = "Choose a model for this language"
      primaryDisabled = true
    } else if (modelDownload) {
      const percent = Math.round(
        (modelDownload.loaded / modelDownload.total) * 100
      )
      primaryLabel = `Downloading ${Math.min(100, percent)}%`
      primaryIcon = <Loader2Icon aria-hidden="true" className="animate-spin" />
      primaryDisabled = true
    } else if (!modelReady) {
      primaryLabel = `Download & start · ${formatModelSize(modelVariant(model, runtime).sizeMb)}`
      primaryIcon = <DownloadIcon aria-hidden="true" />
    }
  } else if (removeOnly) {
    primaryLabel = "Remove key"
    primaryIcon = <Trash2Icon aria-hidden="true" />
  } else if (!apiKey.trim() && !storedKey) {
    primaryLabel = "Add an API key"
    primaryDisabled = true
  }
  if (saving)
    primaryIcon = <Loader2Icon aria-hidden="true" className="animate-spin" />

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[min(88vh,780px)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[600px]">
        <div className="flex items-start gap-3 px-6 pt-6 pr-14 pb-4">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-primary">
            <HugeiconsIcon
              icon={AiMicIcon}
              strokeWidth={2}
              className="size-5"
              aria-hidden="true"
            />
          </span>
          <div className="min-w-0 space-y-1">
            <DialogTitle className="text-base">Voice input</DialogTitle>
            <DialogDescription className="text-[12.5px] leading-relaxed">
              {engine === "local"
                ? "Speak instead of typing. A Whisper model turns your voice into text right on this computer, also offline."
                : "Speak instead of typing. Deepgram turns your voice into text in the cloud."}
            </DialogDescription>
          </div>
        </div>
        <div className="px-6 pb-4">
          <EngineSwitch value={engine} onChange={setEngine} />
        </div>

        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto border-t border-border/40 px-6 py-5">
          <Section title="Language">
            {engine === "local" ? (
              <LocalLanguagePicker value={language} onChange={changeLanguage} />
            ) : (
              <DeepgramLanguagePicker value={language} onChange={setLanguage} />
            )}
          </Section>
          {engine === "local" ? (
            <Section title="Model" aside={<RuntimeBadge runtime={runtime} />}>
              {runtime ? (
                <VoiceModelList
                  runtime={runtime}
                  value={modelId}
                  language={spokenLanguage}
                  onChange={setModelId}
                />
              ) : (
                <div className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
                  <Loader2Icon
                    aria-hidden="true"
                    className="size-3.5 animate-spin"
                  />
                  Checking your graphics card…
                </div>
              )}
            </Section>
          ) : (
            <Section title="API key">
              <DeepgramKeyField
                value={apiKey}
                onChange={(value) => {
                  setApiKey(value)
                  if (value.trim()) setClearStoredKey(false)
                }}
                storage={storedKey ? voice.deepgramStorage : null}
                disabled={saving}
                onKeepStored={
                  removeOnly ? () => setClearStoredKey(false) : undefined
                }
                onClearStored={() => {
                  setApiKey("")
                  setClearStoredKey(true)
                }}
              />
            </Section>
          )}
          {!removeOnly && (
            <Section title="Microphone">
              <VoiceMicField value={micId} onChange={setMicId} active={open} />
            </Section>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/40 px-6 py-4">
          <span className="inline-flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
            {removeOnly ? (
              "Your microphone will stay off"
            ) : engine === "local" ? (
              <>
                <LockIcon aria-hidden="true" className="size-3.5" />
                Your voice never leaves this computer
              </>
            ) : (
              <>
                <CloudIcon aria-hidden="true" className="size-3.5" />
                Audio is sent to Deepgram
              </>
            )}
          </span>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button
              variant={removeOnly ? "destructive" : "default"}
              onClick={() => void handlePrimary()}
              disabled={primaryDisabled}
            >
              {primaryIcon}
              {primaryLabel}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
