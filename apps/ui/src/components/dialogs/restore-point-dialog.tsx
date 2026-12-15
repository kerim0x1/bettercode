import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react"
import {
  AlertTriangleIcon,
  FileCode2Icon,
  HistoryIcon,
  LayersIcon,
  LoaderCircleIcon,
  MessageSquareTextIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@/components/ui/dialog"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { copyText } from "@/lib/clipboard"
import type { RestorePointRequest } from "@/lib/confirm-action"
import { formatTime } from "@/lib/format"
import {
  planRestore,
  restorePoint,
  scopeAvailable,
  type RestorePlan,
  type RestoreScope,
} from "@/lib/restore-point"
import { toast } from "@/lib/toast"
import { cn } from "@/lib/utils"

const choices = [
  {
    scope: "chat",
    label: "Chat only",
    icon: MessageSquareTextIcon,
    action: "Restore chat",
    done: "Chat restored. Files unchanged.",
  },
  {
    scope: "code",
    label: "Code only",
    icon: FileCode2Icon,
    action: "Restore code",
    done: "Code restored. Chat unchanged.",
  },
  {
    scope: "both",
    label: "Chat and code",
    icon: LayersIcon,
    action: "Restore both",
    done: "Chat and code restored.",
  },
] as const

function navigateChoices(event: KeyboardEvent<HTMLDivElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented)
    return
  const radios = Array.from(
    event.currentTarget.querySelectorAll<HTMLInputElement>(
      'input[type="radio"]:enabled'
    )
  )
  const index = radios.findIndex((radio) => radio === event.target)
  if (index < 0) return
  const targets: Record<string, HTMLInputElement | undefined> = {
    ArrowUp: radios.at(index - 1),
    ArrowLeft: radios.at(index - 1),
    ArrowDown: radios[(index + 1) % radios.length],
    ArrowRight: radios[(index + 1) % radios.length],
    Home: radios[0],
    End: radios.at(-1),
  }
  const next = targets[event.key]
  if (!next) return
  event.preventDefault()
  next.focus()
  next.click()
}

function RestoreChoices({
  plan,
  selected,
  onSelect,
  busy,
}: {
  plan: RestorePlan
  selected?: RestoreScope
  onSelect: (scope: RestoreScope) => void
  busy: boolean
}) {
  const groupId = useId()
  const focusScope =
    selected ?? choices.find(({ scope }) => scopeAvailable(plan, scope))?.scope
  const count = plan.laterCount
  const later = count === 1 ? "1 later message" : count + " later messages"
  const descriptions = {
    chat: count
      ? "Delete " + later + " and keep the current files."
      : "This is the latest message.",
    code: "Restore files and keep the entire chat.",
    both: count
      ? "Restore files and delete " + later + "."
      : "There are no later messages to remove.",
  }
  return (
    <RadioGroup
      aria-label="What to restore"
      aria-orientation="vertical"
      name="restore-scope"
      className="gap-1.5"
      value={selected ?? ""}
      onKeyDown={navigateChoices}
      onValueChange={(value) => {
        const choice = choices.find((item) => item.scope === value)
        if (choice) onSelect(choice.scope)
      }}
    >
      {choices.map(({ scope, label, icon: Icon }) => {
        const available = scopeAvailable(plan, scope)
        return (
          <label
            key={scope}
            className={cn(
              "flex items-center gap-3 rounded-xl border px-3 py-2.5 has-focus-visible:ring-2 has-focus-visible:ring-ring motion-safe:transition-colors",
              selected === scope
                ? "border-foreground/30 bg-muted"
                : "border-border",
              available && !busy
                ? "cursor-pointer hover:bg-muted/70"
                : "cursor-default",
              !available && "opacity-55"
            )}
          >
            <Icon
              className="size-4 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
            <span className="grid grow gap-0.5">
              <span className="text-[13px] leading-5 font-medium text-foreground">
                {label}
              </span>
              <span
                id={groupId + scope}
                className="text-xs leading-[1.45] text-muted-foreground"
              >
                {descriptions[scope]}
              </span>
            </span>
            <RadioGroupItem
              value={scope}
              aria-label={label}
              aria-describedby={groupId + scope}
              autoFocus={focusScope === scope}
              disabled={!available || busy}
              className="size-3.5 shrink-0 cursor-[inherit] accent-foreground"
            />
          </label>
        )
      })}
    </RadioGroup>
  )
}

function ScopeNotice({
  plan,
  scope,
}: {
  plan: RestorePlan
  scope?: RestoreScope
}) {
  const { files, workspace } = plan
  if (files.kind === "unavailable" || scope === "chat") {
    return (
      <div className="space-y-1 text-xs leading-relaxed text-muted-foreground">
        {files.kind === "unavailable" && <p>{files.reason}</p>}
        {scope === "chat" && (
          <p>
            This reply stays in the chat. Deleted messages cannot be recovered.
          </p>
        )}
      </div>
    )
  }
  if (!scope) return null
  return (
    <div
      role="note"
      className="flex items-start gap-2 rounded-xl bg-warning/10 px-3 py-2.5 text-xs leading-relaxed"
    >
      <AlertTriangleIcon
        aria-hidden="true"
        className="mt-0.5 size-3.5 shrink-0 text-warning"
      />
      <div className="min-w-0 space-y-1">
        {workspace && (
          <div
            className="font-mono text-[11px] leading-4 wrap-anywhere"
            title={workspace}
          >
            {workspace}
          </div>
        )}
        {files.kind === "git" ? (
          <>
            <p>
              BetterC0de saves a safety snapshot, then resets the project
              folder. This replaces manual edits and removes new untracked files
              unless Git ignores them.
            </p>
            <p>
              {scope === "both"
                ? "Open project terminals will close."
                : "Close project terminals and wait for running tasks to finish first."}
            </p>
          </>
        ) : (
          <p>
            Only the{" "}
            {files.count === 1
              ? "captured file"
              : files.count + " captured files"}{" "}
            will be overwritten. Other files stay as they are.
          </p>
        )}
        {scope === "both" && <p>Later messages will be permanently deleted.</p>}
      </div>
    </div>
  )
}

function errorMessage(error: unknown) {
  return error instanceof Error
    ? error.message
    : "Could not restore this reply. Please try again."
}

export default function RestorePointDialog({
  target,
  onClear,
}: {
  target: RestorePointRequest
  onClear: () => void
}) {
  const [plan, setPlan] = useState<RestorePlan>()
  const [scope, setScope] = useState<RestoreScope>()
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const noticeId = useId()
  useEffect(() => {
    let closed = false
    void planRestore(target).then(
      (next) => {
        if (closed) return
        setPlan(next)
        if (scopeAvailable(next, target.initialScope))
          setScope(target.initialScope)
      },
      (reason) => {
        if (!closed) setError(errorMessage(reason))
      }
    )
    return () => {
      closed = true
    }
  }, [target])
  const choice = choices.find((item) => item.scope === scope)
  async function submit() {
    if (!plan || !choice || pending.current) return
    pending.current = true
    setBusy(true)
    setError("")
    try {
      const ref = await restorePoint(plan, choice.scope)
      if (ref) {
        toast.action(choice.done, {
          description: "A safety snapshot was saved before restoring.",
          duration: 10000,
          action: { label: "Copy Git ref", onClick: () => void copyText(ref) },
        })
      } else {
        toast.success(choice.done)
      }
      onClear()
    } catch (reason) {
      setError(errorMessage(reason))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending.current) onClear()
      }}
    >
      <DialogContent
        data-restore-point=""
        showCloseButton={false}
        className="max-h-[calc(100dvh-2rem)] gap-4 overflow-y-auto rounded-2xl p-4 text-foreground motion-reduce:animate-none sm:max-w-[27rem] sm:p-5"
      >
        <div className="grid min-w-0 gap-1">
          <DialogTitle className="flex items-center gap-2 text-base font-semibold">
            <HistoryIcon
              aria-hidden="true"
              className="size-4 text-muted-foreground"
            />
            Restore to this reply?
          </DialogTitle>
          <DialogDescription className="truncate text-xs" title={plan?.title}>
            {plan
              ? plan.title + " · " + formatTime(plan.timestamp)
              : "Choose what to restore."}
          </DialogDescription>
        </div>
        {!plan && !error && (
          <div
            className="flex items-center gap-2 py-4 text-xs text-muted-foreground"
            role="status"
          >
            <LoaderCircleIcon className="size-4 motion-safe:animate-spin" />{" "}
            Checking the checkpoint…
          </div>
        )}
        {plan && (
          <>
            <RestoreChoices
              plan={plan}
              selected={scope}
              busy={busy}
              onSelect={(next) => {
                setScope(next)
                setError("")
              }}
            />
            {(scope || plan.files.kind === "unavailable") && (
              <div id={noticeId} aria-live="polite" aria-atomic="true">
                <ScopeNotice plan={plan} scope={scope} />
              </div>
            )}
          </>
        )}
        {error && (
          <p
            role="alert"
            className="text-xs leading-relaxed wrap-anywhere text-destructive"
          >
            {error}
          </p>
        )}
        <DialogFooter className="flex-row justify-end gap-2">
          <Button size="sm" variant="ghost" disabled={busy} onClick={onClear}>
            Cancel
          </Button>
          <Button
            size="sm"
            variant="destructive"
            aria-describedby={choice ? noticeId : undefined}
            aria-busy={busy}
            disabled={busy || !choice}
            onClick={() => void submit()}
          >
            {busy && (
              <LoaderCircleIcon className="size-3.5 motion-safe:animate-spin" />
            )}
            {busy ? "Restoring…" : (choice?.action ?? "Restore")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
