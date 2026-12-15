import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import type { SecretStorage } from "@betterc0de/schema"

/** The Deepgram API key, for the cloud engine. A stored key stays blank. */
export function DeepgramKeyField({
  value,
  onChange,
  storage,
  disabled,
  onClearStored,
  onKeepStored,
}: {
  value: string
  onChange: (value: string) => void
  /** Null if absent or marked for removal. */
  storage: SecretStorage | null
  disabled: boolean
  onClearStored: () => void
  onKeepStored?: () => void
}) {
  return (
    <div className="space-y-2">
      <Input
        type="password"
        aria-label="Deepgram API key"
        placeholder={
          onKeepStored
            ? "Pending removal"
            : storage === "encrypted"
              ? "Stored securely"
              : storage === "plaintext"
                ? "Stored without encryption"
                : "Paste your Deepgram API key…"
        }
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        autoComplete="off"
        className="w-full min-w-0"
      />
      {(storage || onKeepStored) && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onKeepStored ?? onClearStored}
          disabled={disabled}
        >
          {onKeepStored ? "Keep saved key" : "Clear stored key"}
        </Button>
      )}
      <p
        className="text-xs leading-relaxed break-words text-muted-foreground"
        aria-live="polite"
      >
        {onKeepStored ? (
          "Select Remove key to delete the saved key from this device."
        ) : storage ? (
          "Leave this field empty to use your saved key, or enter a new one to replace it."
        ) : (
          <>
            Create an API key in the{" "}
            <button
              type="button"
              className="text-primary underline underline-offset-2 hover:text-primary/80"
              onClick={() =>
                window.open(
                  "https://console.deepgram.com",
                  "_blank",
                  "noopener,noreferrer"
                )
              }
            >
              Deepgram console
            </button>
            .
          </>
        )}
      </p>
    </div>
  )
}
