import { useRef, useState } from "react"
import {
  isSensitiveProviderFieldName,
  type ProviderInstanceEnvironmentVariable,
  type SecretPatch,
} from "@betterc0de/schema"
import {
  LockIcon,
  LockOpenIcon,
  PlusIcon,
  Undo2Icon,
  XIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { isValidEnvironmentDraft } from "@/lib/provider-instance-settings"
import { cn } from "@/lib/utils"

/** A rejected change must not leave the wrong destination next to a
 * credential editor. The saved value always comes from the response. */
export function ProviderDestinationInput({
  value,
  onSave,
  ...props
}: {
  value: string
  onSave: (value: string) => Promise<boolean>
  className: string
  placeholder: string
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  return (
    <>
      <Input
        {...props}
        value={draft ?? value}
        onChange={(event) => {
          setFailed(false)
          setDraft(event.currentTarget.value)
        }}
        onBlur={async () => {
          if (draft === null) return
          if (draft !== value) setFailed(!(await onSave(draft)))
          setDraft(null)
        }}
      />
      {failed && (
        <span role="alert" className="text-xs text-destructive">
          Change not saved. Check the current destination and clear stored
          credentials before changing it.
        </span>
      )}
    </>
  )
}

// Draft credentials stay in this field until the backend acknowledges the
// write. Never bind a stored value or a redaction placeholder to an input.
export function SecretValueInput({
  label,
  configured,
  placeholder,
  onSave,
  trim = false,
}: {
  label: string
  configured: boolean
  placeholder: string
  onSave: (patch: SecretPatch) => Promise<boolean>
  trim?: boolean
}) {
  const [draft, setDraft] = useState("")
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const pending = useRef(false)
  const value = trim ? draft.trim() : draft
  const save = async (patch: SecretPatch) => {
    if (pending.current) return
    pending.current = true
    setSaving(true)
    setFailed(false)
    try {
      if (await onSave(patch)) setDraft("")
      else setFailed(true)
    } catch {
      setFailed(true)
    } finally {
      pending.current = false
      setSaving(false)
    }
  }
  return (
    <form
      aria-label={`Manage ${label}`}
      aria-busy={saving}
      className="min-w-0 space-y-1.5"
      onSubmit={(event) => {
        event.preventDefault()
        if (value) void save({ set: value })
      }}
    >
      <div className="flex items-center gap-1.5">
        <Input
          aria-label={label}
          type="password"
          autoComplete="off"
          spellCheck={false}
          className="h-8 flex-1 rounded-lg font-mono text-xs"
          placeholder={configured ? "Stored secret" : placeholder}
          disabled={saving}
          value={draft}
          onChange={(event) => {
            setDraft(event.currentTarget.value)
            setFailed(false)
          }}
        />
        <Button type="submit" size="sm" disabled={saving || !value}>
          {saving ? "Saving…" : "Save"}
        </Button>
        {configured && !draft && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={saving}
            onClick={() => void save({ clear: true })}
          >
            Clear
          </Button>
        )}
      </div>
      {failed ? (
        <p role="alert" className="text-xs text-destructive">
          Couldn't save. Check secure storage and try again.
        </p>
      ) : configured && !draft ? (
        <p role="status" className="text-[11px] text-muted-foreground">
          Saved on this device
        </p>
      ) : null}
    </form>
  )
}

type Variable = ProviderInstanceEnvironmentVariable
type DraftVariable = Variable & { clear?: boolean }
export type EnvironmentPatch = Array<
  Omit<Variable, "value"> & { value: string | SecretPatch }
>

function stored(item: Variable) {
  return item.valueRedacted === true || item.secretState?.configured === true
}

function environmentPatch(draft: DraftVariable[]): EnvironmentPatch {
  return draft.map((item) => {
    const name = item.name.trim()
    const sensitive =
      item.sensitive || isSensitiveProviderFieldName(name) || stored(item)
    const { value } = item
    if (!sensitive) return { name, sensitive: false, value }
    if (item.clear) return { name, sensitive, value: { clear: true } }
    // A previous empty slot can carry secretState.configured=false. Never
    // attach this metadata to a replacement, as it means "keep" on the wire.
    if (value) return { name, sensitive, value: { set: value } }
    return {
      name,
      sensitive,
      value: "",
      valueRedacted: true,
      secretState: item.secretState,
    }
  })
}

export function EnvironmentEditor({
  environment,
  onSave,
}: {
  environment: Variable[]
  onSave: (patch: EnvironmentPatch) => Promise<boolean>
}) {
  const [draft, setDraft] = useState<DraftVariable[] | null>(null)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const [saved, setSaved] = useState(false)
  const pending = useRef(false)
  const rows: DraftVariable[] =
    draft ??
    environment.map((item) =>
      stored(item) || item.sensitive || isSensitiveProviderFieldName(item.name)
        ? { ...item, value: "" }
        : item
    )
  const valid = isValidEnvironmentDraft(rows)
  const edit = (next: DraftVariable[]) => {
    setFailed(false)
    setSaved(false)
    setDraft(next)
  }
  const update = (index: number, patch: Partial<DraftVariable>) =>
    edit(rows.map((item, i) => (i === index ? { ...item, ...patch } : item)))
  const submit = async () => {
    if (!draft || !valid || pending.current) return
    pending.current = true
    setSaving(true)
    setFailed(false)
    try {
      if (await onSave(environmentPatch(draft))) {
        setDraft(null)
        setSaved(true)
      } else setFailed(true)
    } catch {
      setFailed(true)
    } finally {
      pending.current = false
      setSaving(false)
    }
  }
  return (
    <form
      aria-label="Environment"
      aria-busy={saving}
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-muted-foreground">
          Environment
        </span>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          disabled={saving}
          onClick={() =>
            edit([...rows, { name: "", value: "", sensitive: false }])
          }
        >
          <PlusIcon className="size-3" />
          Add variable
        </Button>
      </div>
      {rows.length === 0 && (
        <p className="rounded-lg border border-dashed border-border/50 px-3 py-2 text-[11px] text-muted-foreground">
          No extra variables. The CLI gets your normal environment.
        </p>
      )}
      {rows.map((item, index) => {
        const protectedName = isSensitiveProviderFieldName(item.name)
        const configured = stored(item)
        const sensitive = protectedName || configured || !!item.sensitive
        const title = sensitive ? "Secret: stored hidden" : "Mark as secret"
        const action = item.clear
          ? "Undo clearing"
          : configured
            ? "Clear"
            : "Remove"
        return (
          <div
            key={index}
            className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto_auto] items-center gap-1.5"
          >
            <Input
              aria-label="Variable name"
              className="h-8 rounded-lg font-mono text-xs"
              placeholder="NAME"
              value={item.name}
              disabled={saving || configured}
              aria-invalid={!isValidEnvironmentDraft([item])}
              onChange={(event) => {
                const name = event.currentTarget.value.trim()
                update(index, {
                  name,
                  sensitive: sensitive || isSensitiveProviderFieldName(name),
                })
              }}
            />
            <Input
              aria-label={`Value of ${item.name || "variable"}`}
              className="h-8 rounded-lg font-mono text-xs"
              autoComplete="off"
              spellCheck={false}
              placeholder={
                item.clear
                  ? "Will clear on save"
                  : configured
                    ? "Stored secret"
                    : "Value"
              }
              type={sensitive ? "password" : "text"}
              disabled={saving || item.clear}
              value={item.value}
              onChange={(event) =>
                update(index, { value: event.currentTarget.value })
              }
            />
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              disabled={saving || protectedName || configured}
              aria-pressed={sensitive}
              aria-label={title}
              title={title}
              onClick={() => update(index, { sensitive: !sensitive })}
              className={cn(
                "rounded-lg",
                sensitive ? "bg-foreground/[0.06]" : "text-muted-foreground"
              )}
            >
              {sensitive ? <LockIcon /> : <LockOpenIcon />}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              disabled={saving}
              aria-label={`${action} ${item.name || "variable"}`}
              title={action}
              onClick={() =>
                configured
                  ? update(index, { value: "", clear: !item.clear })
                  : edit(rows.filter((_, i) => i !== index))
              }
              className="rounded-lg text-muted-foreground hover:text-destructive"
            >
              {item.clear ? <Undo2Icon /> : <XIcon />}
            </Button>
          </div>
        )
      })}
      {draft && (
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" size="sm" disabled={!valid || saving}>
            {saving ? "Saving…" : "Save environment"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={saving}
            onClick={() => {
              setDraft(null)
              setFailed(false)
            }}
          >
            Cancel
          </Button>
          {!valid && (
            <span className="text-xs text-warning">
              Use unique variable names.
            </span>
          )}
        </div>
      )}
      {failed && (
        <p role="alert" className="text-xs text-destructive">
          Couldn't save the environment. Check variable names and stored
          credentials, then try again.
        </p>
      )}
      {saved && (
        <p role="status" className="text-xs text-muted-foreground">
          Environment saved
        </p>
      )}
    </form>
  )
}
