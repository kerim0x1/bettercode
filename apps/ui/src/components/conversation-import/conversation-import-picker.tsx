import type {
  ConversationImportCandidate,
  ConversationImportList,
} from "@betterc0de/schema"
import { memo, useId } from "react"
import { affectUI } from "@/lib/ui-preview"
import { FileGlyph } from "@/preview/patch-ui"
import {
  CheckIcon,
  CircleAlertIcon,
  FolderIcon,
  FolderXIcon,
  GitBranchIcon,
  MessagesSquareIcon,
  RotateCwIcon,
  SearchIcon,
} from "lucide-react"
import { BrandMark } from "@/components/settings/brand-mark"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Progress } from "@/components/ui/progress"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import type { ConversationImportState } from "@/hooks/use-conversation-import"
import {
  CONVERSATION_IMPORT_PROVIDER_NAMES,
  IMPORT_SOURCES,
  conversationImportKey,
  filterConversationCandidates,
  formatMessageCount,
  formatSessionDate,
  groupSelectionState,
  isImportable,
  type ConversationImportFilter,
  type ConversationImportGroup,
} from "@/lib/conversation-import"
import { prettyModelId } from "@/lib/model-display-name"
import { cn } from "@/lib/utils"

/**
 * Picks earlier conversations to import, grouped by
 * project with a checkbox per project and per chat. Used inline by the
 * onboarding step and inside `ConversationImportDialog`; each owner puts
 * its own buttons below it and starts the import with `state.runImport`.
 */
export function ConversationImportPicker({
  state,
  listClassName,
}: {
  state: ConversationImportState
  /** Height bounds of the scrolling list. */
  listClassName?: string
}) {
  const { list, groups, importing, loading } = state
  const autoHint = useId()
  const shown = groups.flatMap((group) => group.candidates).filter(isImportable)
  const visibleSelected = shown.filter((candidate) =>
    state.selected.has(conversationImportKey(candidate))
  ).length
  const allSelected = shown.length > 0 && visibleSelected === shown.length
  const hidden = state.selectedCount - visibleSelected
  const skipped =
    list?.sources.reduce((total, source) => total + source.skipped, 0) ?? 0

  return (
    <div className="@container -mx-1 flex min-h-0 min-w-0 flex-col gap-3 overflow-y-auto px-1">
      <ProviderFilter
        value={state.filter}
        onChange={state.setFilter}
        list={list}
        loading={loading}
        disabled={importing || !list}
      />
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <div className="relative min-w-0 grow basis-full @min-[26rem]:basis-36">
          <SearchIcon
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            type="search"
            className="h-8 rounded-lg pr-2 pl-8 text-xs md:text-[13px]"
            aria-label="Search chats, projects, branches and models"
            placeholder="Search chats or projects"
            disabled={!list || importing}
            value={state.query}
            onChange={(event) => state.setQuery(event.currentTarget.value)}
          />
        </div>
        <span
          className="text-xs text-muted-foreground tabular-nums"
          aria-live="polite"
        >
          {state.selectedCount} selected
          {hidden > 0 ? ` (${hidden} hidden)` : ""}
        </span>
        {hidden > 0 ? (
          <Button
            size="xs"
            variant="ghost"
            disabled={importing || loading}
            onClick={state.clearSelection}
          >
            Clear all
          </Button>
        ) : null}
        <div className="ml-auto flex items-center gap-1">
          <Button
            variant="ghost"
            size="xs"
            disabled={importing || loading || shown.length === 0}
            onClick={() => state.select(shown, !allSelected)}
          >
            {allSelected ? "Deselect" : "Select all"}
          </Button>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Rescan local chats"
            title="Rescan local chats"
            disabled={importing || state.loading}
            // Counted files stay cached by size and time, so another look
            // picks up new sessions and finishes counting the rest.
            onClick={() => state.reload()}
          >
            <RotateCwIcon
              className={cn(state.loading && "motion-safe:animate-spin")}
            />
          </Button>
        </div>
      </div>

      <div
        aria-busy={loading}
        className={cn(
          "relative min-h-28 overflow-y-auto overscroll-contain rounded-xl border border-border/70 bg-background/60",
          listClassName
        )}
      >
        <PickerBody state={state} />
      </div>

      {list && state.loadError ? (
        <p role="alert" className="text-xs text-destructive">
          {state.loadError}
        </p>
      ) : null}
      {list && (!list.complete || skipped > 0) && !loading ? (
        <p className="text-[11px] text-muted-foreground">
          {!list.complete &&
            "Some message counts are pending. Rescan to update them. "}
          {skipped > 0 &&
            `${skipped} ${skipped === 1 ? "chat was" : "chats were"} outside the scan limits or unreadable.`}
        </p>
      ) : null}

      <ImportStatus state={state} />
      <label className="flex shrink-0 cursor-pointer items-center justify-between gap-3 pr-1 has-[:disabled]:cursor-default">
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="text-[13px] font-medium">
            Automatically import new chats
          </span>
          <span id={autoHint} className="text-xs text-muted-foreground">
            Check on startup and every five minutes while open. Skip archived
            chats and those active in the last five minutes.
          </span>
        </span>
        <Switch
          aria-label="Automatically import new chats"
          aria-describedby={autoHint}
          checked={state.autoImport}
          disabled={importing || (!state.autoImport && (loading || !list))}
          onCheckedChange={state.changeAutoImport}
        />
      </label>
      {state.preferenceError ? (
        <p role="alert" className="text-xs text-destructive">
          {state.preferenceError}
        </p>
      ) : null}
    </div>
  )
}

function PickerBody({ state }: { state: ConversationImportState }) {
  const { list, groups } = state
  if (!list && state.loading) {
    return (
      <div
        role="status"
        className="flex h-full min-h-24 flex-col items-center justify-center gap-2 px-4 py-8 text-center text-xs text-muted-foreground"
      >
        <Spinner className="size-4 text-muted-foreground motion-reduce:animate-none" />
        <span>
          {state.autoImport
            ? "Checking for new chats to import…"
            : "Looking for local chats…"}
        </span>
        <span className="text-[11px] text-muted-foreground/80">
          A long history takes a few seconds the first time.
        </span>
      </div>
    )
  }
  if (!list) {
    return (
      <div
        role="alert"
        className="flex min-h-24 flex-col items-center justify-center gap-2 px-4 py-8 text-center text-xs"
      >
        <span className="flex items-center gap-1.5 text-destructive">
          <CircleAlertIcon className="size-3.5" aria-hidden="true" />
          {state.loadError ?? "Couldn't read the earlier conversations."}
        </span>
        <Button variant="outline" size="xs" onClick={() => state.reload()}>
          Retry
        </Button>
      </div>
    )
  }
  if (groups.length === 0) {
    const anyFound = list.sources.some((source) => source.found)
    return (
      <div className="flex min-h-24 items-center justify-center px-4 py-8 text-center text-xs text-muted-foreground">
        {state.query.trim()
          ? "No chats match your search."
          : state.filter !== "all"
            ? `No ${CONVERSATION_IMPORT_PROVIDER_NAMES[state.filter]} conversations on this computer.`
            : anyFound
              ? "No earlier conversations to import."
              : "No T3 Code, Codex or Claude Code chats found on this computer."}
      </div>
    )
  }
  return (
    <div className="divide-y divide-border/50">
      {groups.map((group) => (
        <CandidateGroup key={group.key} group={group} state={state} />
      ))}
    </div>
  )
}

/**
 * A dash distinguishes partly selected projects even in monochrome themes.
 */
const CHECKBOX_STATES =
  "rounded-[5px] border-foreground/30 data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=checked]:text-primary-foreground data-[state=indeterminate]:border-foreground/60 data-[state=indeterminate]:[&>span]:mx-auto data-[state=indeterminate]:[&>span]:h-0.5 data-[state=indeterminate]:[&>span]:w-2 data-[state=indeterminate]:[&>span]:bg-foreground data-[state=indeterminate]:[&_svg]:hidden"

const FILTERS: ConversationImportFilter[] = ["all", ...IMPORT_SOURCES]

/** A small segmented control in the toolbar language (raised bar, flat active fill). */
function ProviderFilter({
  value,
  onChange,
  list,
  loading,
  disabled,
}: {
  value: ConversationImportFilter
  onChange: (value: ConversationImportFilter) => void
  list: ConversationImportList | null
  loading: boolean
  disabled: boolean
}) {
  return (
    <div
      role="radiogroup"
      aria-label="Show conversations from"
      className="grid shrink-0 grid-cols-2 gap-1 rounded-xl border border-border/60 bg-muted/40 p-1 @min-[29rem]:grid-cols-4"
    >
      {FILTERS.map((filter, index) => {
        const active = filter === value
        const label =
          filter === "all"
            ? "All sources"
            : CONVERSATION_IMPORT_PROVIDER_NAMES[filter]
        const source = list?.sources.find((entry) => entry.provider === filter)
        const count =
          list && filterConversationCandidates(list.candidates, filter).length
        const status = loading
          ? "Scanning…"
          : !list
            ? "Unavailable"
            : source?.found === false
              ? "Not found"
              : `${count} ${count === 1 ? "chat" : "chats"}`
        return (
          <button
            key={filter}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={active ? 0 : -1}
            disabled={disabled}
            onClick={() => onChange(filter)}
            onKeyDown={(event) => {
              // Arrow keys move and select, as in other radio groups.
              const step =
                event.key === "ArrowRight" || event.key === "ArrowDown"
                  ? 1
                  : event.key === "ArrowLeft" || event.key === "ArrowUp"
                    ? -1
                    : 0
              if (!step && event.key !== "Home" && event.key !== "End") return
              event.preventDefault()
              const next =
                event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? FILTERS.length - 1
                    : (index + step + FILTERS.length) % FILTERS.length
              const target = FILTERS[next]
              if (!target) return
              onChange(target)
              const radios =
                event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>(
                  '[role="radio"]'
                )
              radios?.[next]?.focus()
            }}
            className={cn(
              "flex min-w-0 flex-col items-start gap-0.5 rounded-lg border px-2 py-1.5 text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default motion-reduce:transition-none @min-[33rem]:px-3",
              active
                ? "border-foreground/20 bg-card text-card-foreground shadow-sm"
                : "border-transparent text-foreground/90 enabled:hover:bg-muted"
            )}
          >
            <span className="flex w-full items-center gap-1.5 font-medium">
              <span className="flex shrink-0" aria-hidden="true">
                {filter !== "all" ? (
                  <BrandMark id={filter} />
                ) : (
                  <MessagesSquareIcon className="size-3.5" />
                )}
              </span>
              <span className="truncate">{label}</span>
            </span>
            <span className="pl-5 text-[11px] text-muted-foreground tabular-nums">
              {status}
            </span>
          </button>
        )
      })}
    </div>
  )
}

function CandidateGroup({
  group,
  state,
}: {
  group: ConversationImportGroup
  state: ConversationImportState
}) {
  const name = group.name ?? "Without a folder"
  const importable = group.candidates.filter(isImportable).length
  const checked = groupSelectionState(group, state.selected)
  return (
    <section aria-label={name}>
      <div className="flex items-center gap-2.5 border-b border-border/40 bg-muted/35 px-3 py-2">
        <Checkbox
          className={CHECKBOX_STATES}
          checked={checked}
          disabled={state.importing || state.loading || importable === 0}
          aria-label={`Select every chat in ${name}`}
          onCheckedChange={(value) =>
            state.select(group.candidates, value === true)
          }
        />
        {affectUI && group.path ? (
          <FileGlyph name={group.path} root />
        ) : group.path ? (
          <FolderIcon
            className="size-4 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
        ) : (
          <MessagesSquareIcon
            className="size-4 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-semibold" title={name}>
            {name}
          </p>
          {group.path ? (
            <p
              className="truncate font-mono text-[10.5px] text-muted-foreground"
              title={group.path}
            >
              {group.path}
            </p>
          ) : null}
        </div>
        {group.path && !group.folderExists ? (
          <span
            className="flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground"
            title="The folder no longer exists. These chats import without a folder."
          >
            <FolderXIcon className="size-3.5" aria-hidden="true" />
            <span className="sr-only @min-[20rem]:not-sr-only">
              Folder not found
            </span>
          </span>
        ) : null}
        <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
          {group.candidates.length}
        </span>
      </div>
      <ul className="flex flex-col gap-0.5 p-1">
        {group.candidates.map((candidate) => (
          <li key={conversationImportKey(candidate)}>
            <CandidateRow
              candidate={candidate}
              checked={state.selected.has(conversationImportKey(candidate))}
              disabled={state.importing || state.loading}
              select={state.select}
            />
          </li>
        ))}
      </ul>
    </section>
  )
}

const CandidateRow = memo(function CandidateRow({
  candidate,
  checked,
  disabled,
  select,
}: {
  candidate: ConversationImportCandidate
  checked: boolean
  disabled: boolean
  select: ConversationImportState["select"]
}) {
  const model = candidate.model ? prettyModelId(candidate.model) : ""
  const origin =
    candidate.provider === "t3code" && candidate.originProvider
      ? CONVERSATION_IMPORT_PROVIDER_NAMES[candidate.originProvider]
      : ""
  const meta = [
    model || origin,
    formatMessageCount(candidate.messageCount),
    candidate.archived ? "Archived" : "",
  ]
    .filter(Boolean)
    .join(" · ")
  const canResume = candidate.provider !== "t3code" && candidate.resumable
  const imported = !isImportable(candidate)
  const text = (
    <>
      <BrandMark id={candidate.provider} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px]" title={candidate.title}>
          {candidate.title}
        </span>
        <span className="flex items-center gap-2 text-[11px] text-muted-foreground">
          {meta ? (
            <span
              className="truncate"
              title={origin && model ? `${origin} · ${meta}` : meta}
            >
              {meta}
            </span>
          ) : null}
          {candidate.branch ? (
            <span
              className="sr-only flex min-w-0 items-center gap-1 @min-[21rem]:not-sr-only"
              title={candidate.branch}
            >
              <GitBranchIcon className="size-3 shrink-0" aria-hidden="true" />
              <span className="truncate font-mono">{candidate.branch}</span>
            </span>
          ) : null}
          {!meta && !candidate.branch
            ? CONVERSATION_IMPORT_PROVIDER_NAMES[candidate.provider]
            : null}
        </span>
      </span>
      <span className="flex shrink-0 flex-col items-end gap-0.5 text-[11px] text-muted-foreground">
        <time
          dateTime={candidate.updatedAt}
          title={new Date(candidate.updatedAt).toLocaleString()}
        >
          {formatSessionDate(candidate.updatedAt)}
        </time>
        <span>
          {imported ? "In BetterC0de" : canResume ? "Resumable" : "Copy"}
        </span>
      </span>
    </>
  )
  const row =
    "flex items-center gap-1.5 rounded-lg py-1.5 pr-2 pl-2 @min-[21rem]:gap-2.5 @min-[24rem]:pl-[34px]"
  if (imported) {
    return (
      <div className={cn(row, "text-muted-foreground")}>
        <CheckIcon
          className="size-4 shrink-0 text-success"
          aria-hidden="true"
        />
        {text}
      </div>
    )
  }
  return (
    <label
      className={cn(
        row,
        "cursor-pointer has-[:disabled]:cursor-default",
        checked ? "bg-primary/[0.08]" : "hover:bg-muted/50"
      )}
    >
      <Checkbox
        className={CHECKBOX_STATES}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(value) => select([candidate], value === true)}
      />
      {text}
    </label>
  )
})

function ImportStatus({ state }: { state: ConversationImportState }) {
  const { progress, outcome } = state
  if (progress) {
    const percent =
      progress.total > 0
        ? Math.round((progress.done / progress.total) * 100)
        : 0
    return (
      <div role="status" className="flex flex-col gap-1.5">
        <span className="text-xs text-muted-foreground tabular-nums">
          Importing {progress.done} of {progress.total}…
        </span>
        <Progress
          value={percent}
          aria-valuenow={percent}
          aria-label="Import progress"
          className="h-1 [&>[data-slot=progress-indicator]]:motion-reduce:transition-none"
        />
      </div>
    )
  }
  if (!outcome) return null
  return (
    <div role="status" className="flex flex-col gap-1 text-xs">
      {outcome.imported > 0 || outcome.skipped > 0 ? (
        <span className="flex items-center gap-1.5">
          <CheckIcon className="size-3.5 text-success" aria-hidden="true" />
          {outcome.imported > 0
            ? `Imported ${outcome.imported} ${outcome.imported === 1 ? "chat" : "chats"}.`
            : "Nothing new to import."}
          {outcome.skipped > 0 ? (
            <span className="text-muted-foreground">
              {outcome.skipped} {outcome.skipped === 1 ? "was" : "were"} already
              in BetterC0de.
            </span>
          ) : null}
        </span>
      ) : null}
      {outcome.failed.length > 0 ? (
        <div role="alert" className="flex flex-col gap-0.5 text-destructive">
          <span className="flex items-center gap-1.5">
            <CircleAlertIcon className="size-3.5" aria-hidden="true" />
            {outcome.failed.length === 1
              ? "1 conversation couldn't be imported."
              : `${outcome.failed.length} conversations couldn't be imported.`}
          </span>
          <ul className="pl-5 text-[11px] text-muted-foreground">
            {outcome.failed.slice(0, 5).map((failure) => (
              <li key={failure.key} className="truncate">
                {failure.title ? `${failure.title}: ` : ""}
                {failure.error}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  )
}
