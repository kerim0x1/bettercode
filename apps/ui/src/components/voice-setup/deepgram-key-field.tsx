import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { BUILTIN_DEEPGRAM_KEY } from "@/lib/voice-store"

/** The Deepgram API key, for the cloud engine. A stored key stays blank. */
export function DeepgramKeyField({
  value,
  onChange,
  storedKey,
  onClearStored,
}: {
  value: string
  onChange: (value: string) => void
  /** A key is stored and not marked for removal. */
  storedKey: boolean
  onClearStored: () => void
}) {
  return (
    <div className="space-y-2">
      <Input
        type="password"
        aria-label="Deepgram API key"
        placeholder={
          storedKey ? "Stored securely" : "Paste your Deepgram API key…"
        }
        value={value}
        onChange={(event) => onChange(event.target.value)}
        autoComplete="off"
        className="w-full min-w-0"
      />
      {storedKey && (
        <Button type="button" variant="ghost" size="sm" onClick={onClearStored}>
          Clear stored key
        </Button>
      )}
      <p className="text-xs leading-relaxed break-words text-muted-foreground">
        {BUILTIN_DEEPGRAM_KEY
          ? "BetterC0de includes free voice usage. If you need more, "
          : ""}
        create a free account at{" "}
        <button
          type="button"
          className="text-primary underline underline-offset-2 hover:text-primary/80"
          onClick={() => window.open("https://console.deepgram.com", "_blank")}
        >
          console.deepgram.com
        </button>{" "}
        &mdash; you get $200 in free credits on signup, no credit card needed.
      </p>
    </div>
  )
}
