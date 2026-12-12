import {
  CircleCheckIcon,
  CpuIcon,
  DownloadIcon,
  Trash2Icon,
  XIcon,
  ZapIcon,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import {
  LOCAL_SPEECH_MODELS,
  formatBytes,
  formatModelSize,
  modelSupportsLanguage,
  modelVariant,
  recommendedModelId,
  type LocalSpeechModel,
  type SpeechRuntime,
} from "@/lib/local-speech/catalog"
import {
  useLocalSpeechStore,
  type ModelDownload,
} from "@/lib/local-speech/speech-engine"

const HEADING =
  "px-0.5 pb-1.5 text-[10px] leading-3 font-medium tracking-wider text-muted-foreground/70 uppercase"

/** Five short bars, filled up to `value`. */
function Meter({ label, value }: { label: string; value: number }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="text-muted-foreground/80">{label}</span>
      <span aria-hidden="true" className="flex gap-0.5">
        {[1, 2, 3, 4, 5].map((step) => (
          <span
            key={step}
            className={cn(
              "h-1.5 w-2.5 rounded-full",
              step <= value ? "bg-foreground/70" : "bg-foreground/12"
            )}
          />
        ))}
      </span>
      <span className="sr-only">{value} of 5</span>
    </span>
  )
}

/** Where the model runs, shown next to the section heading. */
export function RuntimeBadge({ runtime }: { runtime: SpeechRuntime | null }) {
  if (!runtime) return null
  const gpu = runtime.device === "webgpu"
  const Icon = gpu ? ZapIcon : CpuIcon
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full bg-foreground/[0.05] px-2 py-0.5 text-[11px] text-muted-foreground"
      title={
        gpu
          ? "Runs on your graphics card through WebGPU"
          : "No usable GPU found, so models run on the processor"
      }
    >
      <Icon aria-hidden="true" className="size-3" />
      {gpu ? "Runs on your GPU" : "Runs on your CPU"}
    </span>
  )
}

interface ModelCardProps {
  readonly model: LocalSpeechModel
  readonly runtime: SpeechRuntime
  readonly selected: boolean
  readonly supported: boolean
  readonly recommended: boolean
  readonly downloaded: boolean
  readonly download: ModelDownload | undefined
  readonly error: string | undefined
  readonly onSelect: () => void
}

function ModelCard({
  model,
  runtime,
  selected,
  supported,
  recommended,
  downloaded,
  download,
  error,
  onSelect,
}: ModelCardProps) {
  const variant = modelVariant(model, runtime)
  const percent = download
    ? Math.min(100, Math.round((download.loaded / download.total) * 100))
    : 0
  const slowHere = model.needsGpu && runtime.device === "wasm"
  const store = useLocalSpeechStore.getState()

  return (
    <div
      className={cn(
        "relative rounded-xl border px-3 py-2.5 transition-colors",
        selected
          ? "border-primary/40 bg-primary/[0.06]"
          : "border-border/60 hover:bg-muted/40",
        !supported && "opacity-50"
      )}
    >
      {/* The whole card selects the model; the action buttons sit above. */}
      <button
        type="button"
        role="radio"
        aria-checked={selected}
        disabled={!supported}
        onClick={onSelect}
        aria-label={`${model.name}, ${formatModelSize(variant.sizeMb)}${downloaded ? ", downloaded" : ""}`}
        className="absolute inset-0 rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/30 disabled:cursor-not-allowed"
      />
      <div className="pointer-events-none relative flex items-center gap-3">
        <span
          aria-hidden="true"
          className={cn(
            "flex size-4 shrink-0 items-center justify-center rounded-full border",
            selected ? "border-primary bg-primary" : "border-foreground/25"
          )}
        >
          {selected && (
            <span className="size-1.5 rounded-full bg-primary-foreground" />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[13px] font-medium text-foreground">
              {model.name}
            </span>
            {recommended && (
              <span className="rounded-full bg-primary/12 px-1.5 py-px text-[10px] font-medium text-primary">
                Recommended
              </span>
            )}
            {model.englishOnly && (
              <span className="rounded-full bg-foreground/[0.06] px-1.5 py-px text-[10px] text-muted-foreground">
                English only
              </span>
            )}
          </div>
          <div className="mt-0.5 text-[11.5px] text-muted-foreground">
            {model.tagline}
            {slowHere && (
              <span className="text-warning"> · Slow without a GPU</span>
            )}
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
            <Meter label="Speed" value={model.speed} />
            <Meter label="Accuracy" value={model.accuracy} />
            <span className="text-muted-foreground tabular-nums">
              {formatModelSize(variant.sizeMb)}
            </span>
          </div>
        </div>
        <div className="pointer-events-auto flex shrink-0 items-center gap-1">
          {download ? (
            <>
              <span className="w-9 text-right text-[11.5px] text-muted-foreground tabular-nums">
                {percent}%
              </span>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={`Cancel ${model.name} download`}
                title="Cancel download"
                onClick={() => store.cancelDownload(model.id)}
              >
                <XIcon />
              </Button>
            </>
          ) : downloaded ? (
            <>
              <span className="inline-flex items-center gap-1 text-[11.5px] text-success">
                <CircleCheckIcon aria-hidden="true" className="size-3.5" />
                Ready
              </span>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={`Remove ${model.name} download`}
                title="Remove download"
                onClick={() => void store.remove(model.id)}
                className="text-muted-foreground hover:text-destructive"
              >
                <Trash2Icon />
              </Button>
            </>
          ) : (
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={!supported}
              onClick={() => {
                onSelect()
                void store.download(model.id)
              }}
            >
              <DownloadIcon aria-hidden="true" />
              Download
            </Button>
          )}
        </div>
      </div>
      {download && (
        <div className="pointer-events-none relative mt-2.5">
          <div
            role="progressbar"
            aria-label={`Downloading ${model.name}`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            className="h-1 overflow-hidden rounded-full bg-foreground/10"
          >
            <div
              className="h-full rounded-full bg-primary transition-[width] duration-200 motion-reduce:transition-none"
              style={{ width: `${percent}%` }}
            />
          </div>
          <div className="mt-1 text-[11px] text-muted-foreground tabular-nums">
            {formatBytes(download.loaded)} of {formatBytes(download.total)}
          </div>
        </div>
      )}
      {error && !download && (
        <p className="pointer-events-none relative mt-2 text-[11.5px] text-destructive">
          Download failed: {error}
        </p>
      )}
    </div>
  )
}

/**
 * The local models in two groups, multilingual first. English-only models
 * are disabled unless the language is English.
 */
export function VoiceModelList({
  runtime,
  value,
  language,
  onChange,
}: {
  runtime: SpeechRuntime
  value: string
  /** Whisper language code, `null` for detection. */
  language: string | null
  onChange: (modelId: string) => void
}) {
  const downloaded = useLocalSpeechStore((s) => s.downloaded)
  const downloads = useLocalSpeechStore((s) => s.downloads)
  const errors = useLocalSpeechStore((s) => s.errors)
  const recommended = recommendedModelId(runtime)
  const groups = [
    {
      heading: "Every language",
      models: LOCAL_SPEECH_MODELS.filter((model) => !model.englishOnly),
    },
    {
      heading: "English only",
      models: LOCAL_SPEECH_MODELS.filter((model) => model.englishOnly),
    },
  ]

  return (
    <div role="radiogroup" aria-label="Speech model" className="space-y-3">
      {groups.map((group) => (
        <div key={group.heading}>
          <div className={HEADING}>{group.heading}</div>
          <div className="space-y-1.5">
            {group.models.map((model) => (
              <ModelCard
                key={model.id}
                model={model}
                runtime={runtime}
                selected={model.id === value}
                supported={modelSupportsLanguage(model, language)}
                recommended={model.id === recommended}
                downloaded={!!downloaded[model.id]}
                download={downloads[model.id]}
                error={errors[model.id]}
                onSelect={() => onChange(model.id)}
              />
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}
