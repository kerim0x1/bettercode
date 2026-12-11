import { useMemo } from "react"
import { GlobeIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  AUTO_LANGUAGE,
  POPULAR_LANGUAGE_CODES,
  WHISPER_LANGUAGE_CODES,
  languageEnglishName,
  languageNativeName,
  whisperLanguage,
} from "@/lib/local-speech/languages"
import { DEEPGRAM_LANGUAGES } from "@/lib/deepgram-languages"

const CHIP =
  "inline-flex h-8 items-center gap-2 rounded-lg border px-2.5 text-[12.5px] transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/30"
const CHIP_IDLE =
  "border-border/60 text-foreground/80 hover:bg-muted/60 hover:text-foreground"
const CHIP_ON = "border-primary/40 bg-primary/10 text-foreground"

function CodeTile({ code, on }: { code: string; on: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "font-mono text-[10px] leading-none uppercase",
        on ? "text-primary" : "text-muted-foreground"
      )}
    >
      {code}
    </span>
  )
}

/**
 * Whisper's languages as chips: automatic detection and the common ones up
 * front, the rest in a "More" list. Stores the base code ("de"), or
 * `multi` for detection, which Deepgram reads the same way.
 */
export function LocalLanguagePicker({
  value,
  onChange,
}: {
  value: string
  onChange: (code: string) => void
}) {
  const selected = whisperLanguage(value)
  const more = useMemo(
    () =>
      WHISPER_LANGUAGE_CODES.filter(
        (code) => !POPULAR_LANGUAGE_CODES.includes(code)
      )
        .map((code) => ({ code, name: languageEnglishName(code) }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    []
  )
  const moreSelected =
    selected !== null && !POPULAR_LANGUAGE_CODES.includes(selected)

  return (
    <div
      role="radiogroup"
      aria-label="Language"
      className="flex flex-wrap gap-1.5"
    >
      <button
        type="button"
        role="radio"
        aria-checked={selected === null}
        onClick={() => onChange(AUTO_LANGUAGE)}
        className={cn(CHIP, selected === null ? CHIP_ON : CHIP_IDLE)}
      >
        <GlobeIcon
          aria-hidden="true"
          className={cn(
            "size-3.5",
            selected === null ? "text-primary" : "text-muted-foreground"
          )}
        />
        Detect
      </button>
      {POPULAR_LANGUAGE_CODES.map((code) => {
        const on = selected === code
        return (
          <button
            key={code}
            type="button"
            role="radio"
            aria-checked={on}
            lang={code}
            onClick={() => onChange(code)}
            className={cn(CHIP, on ? CHIP_ON : CHIP_IDLE)}
          >
            <CodeTile code={code} on={on} />
            {languageNativeName(code)}
          </button>
        )
      })}
      <Select
        value={moreSelected ? selected : ""}
        onValueChange={(code) => onChange(code)}
      >
        <SelectTrigger
          size="sm"
          aria-label="More languages"
          className={cn(
            CHIP,
            "w-auto py-0 [&>svg:last-child]:size-3.5",
            moreSelected ? CHIP_ON : cn(CHIP_IDLE, "bg-transparent")
          )}
        >
          {moreSelected && <CodeTile code={selected} on />}
          <SelectValue placeholder="More languages" />
        </SelectTrigger>
        <SelectContent position="popper" className="max-h-72">
          {more.map(({ code, name }) => (
            <SelectItem key={code} value={code}>
              {name}
              <span className="ml-1.5 text-muted-foreground" lang={code}>
                {languageNativeName(code) !== name
                  ? languageNativeName(code)
                  : ""}
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

/** Deepgram's languages, regional variants included. */
export function DeepgramLanguagePicker({
  value,
  onChange,
}: {
  value: string
  onChange: (code: string) => void
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label="Language" className="w-full min-w-0">
        <SelectValue placeholder="Select language" />
      </SelectTrigger>
      <SelectContent
        position="popper"
        className="max-h-64 w-(--radix-select-trigger-width) min-w-(--radix-select-trigger-width)"
      >
        {DEEPGRAM_LANGUAGES.map((language) => (
          <SelectItem key={language.code} value={language.code}>
            <span className="mr-2">{language.flag}</span>
            {language.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
