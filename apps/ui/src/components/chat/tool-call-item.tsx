import { memo, useEffect, useMemo, useState } from "react"
import { create } from "zustand"
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckIcon,
  CircleIcon,
  ExternalLinkIcon,
  Loader2Icon,
  MaximizeIcon,
  UsersIcon,
  UserRoundIcon,
  XIcon,
  XCircleIcon,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { formatDuration } from "@/lib/format-duration"
import { toolActionIcon } from "@/lib/tool-step-icon"
import { ToolCallCard, ToolCopyButton } from "@/preview/affect/tool-call-card"
import {
  languageForPath,
  planToolOutput,
  type ToolOutputKind,
} from "@/lib/tool-output-format"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { describeProviderToolActivity } from "@betterc0de/schema/tool-activity"
import { formatProviderActivityLabel } from "@/lib/provider-label"
import { openSourceTarget } from "@/lib/source-opener"
import { toolFailureText } from "@/lib/execution-diagnostics"
import type { ToolFullOutputRef } from "@/lib/tool-full-output"
import { ExecutionFailure } from "./execution-failure"
import { ClaudeCliBadge, invokesClaudeCli } from "./command-cli"
import { ChatImageGallery } from "./chat-image-gallery"
import {
  CrossChatToolPreview,
  useCrossChatToolHeaderDetail,
} from "./cross-chat-tool-preview"
import { toolStepState } from "@/lib/tool-step-state"
import { LiveElapsedTime } from "./live-elapsed-time"
import {
  fullOutputText,
  ToolOutputNotice,
  useToolFullOutput,
} from "./tool-output-notice"
import { affectUI } from "@/lib/ui-preview"
import { FileGlyph } from "@/preview/patch-ui"
import {
  extractStructuredToolDiff,
  type StructuredToolDiff,
} from "@/lib/structured-tool-diff"
export { extractStructuredToolDiff } from "@/lib/structured-tool-diff"
import { ToolDiffBody, ToolPatchBody } from "./tool-output-view"
import { extractImagesFromToolCall } from "@/lib/chat-images"

export type ToolCallData = {
  id: string
  name: string
  assistantTextOffset?: number
  progress?: string
  /** Latest provider title; ACP providers change it per event. */
  title?: string
  /** The provider's own classification of the call (ACP `kind`). */
  kind?: string
  input: unknown
  output?: unknown
  state?: string
  providerKind?: string
  startedAt?: string
  completedAt?: string
  durationMs?: number
  error?: string
  outputPreview?: string
  outputTruncated?: boolean
  /**
   * The recorded output itself was cut in the middle (RAM-04 bound), not just
   * shortened for the preview; `outputBytes` is then the whole output's size.
   * Set by `withActivityOutputBounds` (lib/tool-full-output).
   */
  outputBounded?: boolean
  outputBytes?: number
  outputLineCount?: number
  /** Where the whole output of a bounded step can be read back. */
  fullOutput?: ToolFullOutputRef
  turnId?: string
  providerInstanceId?: string
  sessionId?: string
  taskId?: string
  parentTaskId?: string
  agentId?: string
  parentAgentId?: string
  parentToolId?: string
}

import { teamTool } from "@/lib/team-tool"
import { teamActivity, type TeamActivity } from "@/lib/team-activity"
import { AnswerMark } from "./answer-heading"

export { toolStepState }

// Older Codex activity snapshots recorded the lifecycle item as the tool
// name. Pass its type along so grouping, the live label and the row agree.
const FILE_CHANGE_ITEM = /^file_?change$/i
function normalizedCall(tool: ToolCallData): ToolCallData {
  // Some CLI adapters stream a JSON string until the call is complete.
  // Use the parsed object for the same summary and rich view as native input.
  if (
    typeof tool.input !== "string" ||
    tool.input.length > 256_000 ||
    !tool.input.trimStart().startsWith("{")
  )
    return tool
  try {
    const input = asRecordObj(JSON.parse(tool.input))
    if (input) return { ...tool, input }
  } catch {
    // Partial JSON still belongs in the argument inspector as text.
  }
  return tool
}

export function describeTool(tool: ToolCallData) {
  const input = normalizedCall(tool).input
  const description = describeProviderToolActivity({
    toolName: tool.name,
    itemType: FILE_CHANGE_ITEM.test(tool.name)
      ? "file_change"
      : /^command_?execution$/i.test(tool.name)
        ? "command_execution"
        : undefined,
    title: tool.title,
    kind: tool.kind,
    input,
    output: tool.output,
    fallbackSummary: tool.name,
  })
  const team = teamTool(tool.name)
  if (!team) return description
  const agent = asRecordObj(input)?.name
  const detail =
    team.key === "spawn_agent" && typeof agent === "string"
      ? agent
      : team.group === "Chats"
        ? description.detail
        : undefined
  return {
    ...description,
    action:
      team.group === "Sub Agents" ? ("agent" as const) : description.action,
    summary: team.label,
    detail,
  }
}

export function runningToolLabel({
  action,
  summary,
}: ReturnType<typeof describeTool>) {
  switch (action) {
    case "command":
      return "Running command"
    case "web_search":
      return "Searching the web"
    case "web_fetch":
      return "Reading web page"
    case "search":
      return "Searching files"
    case "read":
      return "Reading file"
    case "file_change":
      return "Editing file"
    case "list":
      return "Listing files"
    default:
      return summary
  }
}

/**
 * Renders a single tool call as an expandable card inside a
 * {@link ToolCallGroup} dropdown.
 *
 * The row shows the tool icon, a compact summary of the most relevant input
 * (file name / shell command / search pattern) and the completion state.
 * Clicking the row opens its output inline (at most 280px tall, scrolling);
 * Copy and Full view sit above the result.
 *
 * A command shows as `$ command` and its output with the terminal colors it
 * printed; Read and Write show the file's code highlighted in its language
 * with line numbers; Edit and Patch show a highlighted diff. A streaming
 * tool shows a pulsing caret and a spinner until its output arrives. The per-row provider badge is off by default — the group
 * header carries the provider label unless a turn mixes providers.
 */
export const ToolCallItem = memo(function ToolCallItem({
  tc: record,
  teamRow,
  defaultOpen = false,
  forceOpenSeq,
  streaming = false,
  showGenericOutput = false,
  shellToolPartsExpanded = false,
  editToolPartsExpanded = false,
  showProviderBadge = false,
  workspaceRoot,
}: {
  tc: ToolCallData
  teamRow?: TeamActivity
  defaultOpen?: boolean
  forceOpenSeq?: number
  streaming?: boolean
  showGenericOutput?: boolean
  shellToolPartsExpanded?: boolean
  editToolPartsExpanded?: boolean
  showProviderBadge?: boolean
  workspaceRoot?: string | null
}) {
  const tc = useMemo(() => normalizedCall(record), [record])
  const normalizedToolName = tc.name.toLowerCase()
  const defaultExpanded = shouldExpandToolCallByDefault({
    toolName: normalizedToolName,
    defaultOpen,
    shellToolPartsExpanded,
    editToolPartsExpanded,
  })
  const { expanded, toggleExpanded } = useToolDisclosure(
    tc.id,
    defaultExpanded,
    forceOpenSeq
  )
  const fullOutput = useToolFullOutput(tc.fullOutput)
  const inp = tc.input as Record<string, unknown> | null
  const description = describeTool(tc)
  const action = description.action
  const claudeCommand = invokesClaudeCli(description)
  // Only a file gets an editor link. A search scope or a listed directory is
  // context for the row, not something the editor can open.
  const filePath =
    (action === "read" || action === "file_change" || action === "image") &&
    description.path
      ? description.path.replace(/\\/g, "/")
      : ""
  const directoryPath =
    action === "list" && description.path
      ? description.path.replace(/\\/g, "/")
      : ""
  const command = description.command ?? ""
  const pattern = description.pattern ?? ""
  const fileName = lastPathSegment(filePath || directoryPath)
  const displayName =
    !fileName &&
    action === "read" &&
    !tc.kind &&
    tc.title &&
    tc.title !== tc.name
      ? tc.title
      : description.summary
  const isChatBridgeTool = action === "chat_bridge"
  const crossChatHeader = useCrossChatToolHeaderDetail({
    toolName: isChatBridgeTool ? tc.name : "",
    input: isChatBridgeTool ? tc.input : null,
    output: isChatBridgeTool ? tc.output : null,
  })
  const displayDetail =
    isChatBridgeTool && crossChatHeader.targetTitle
      ? crossChatHeader.preview
        ? `→ ${crossChatHeader.targetTitle} · ${crossChatHeader.preview}`
        : `→ ${crossChatHeader.targetTitle}`
      : (description.detail ?? "")
  const Icon = toolActionIcon(action, tc.name)
  const state = toolStepState(tc)
  const isError = state === "failed"
  const isDone = state !== "pending"
  const running = streaming && !isDone
  const toolName = normalizedToolName
  const providerLabel = formatProviderActivityLabel(tc, "Tool")
  const startedAtMs =
    tc.startedAt && !isDone && streaming ? Date.parse(tc.startedAt) : Number.NaN
  const hasLiveTimer = Number.isFinite(startedAtMs)
  const durationLabel =
    typeof tc.durationMs === "number"
      ? formatDuration(tc.durationMs)
      : !hasLiveTimer && tc.startedAt && running
        ? "running"
        : ""

  const toolImages = useMemo(
    () => extractImagesFromToolCall(tc, workspaceRoot, { streaming }),
    [tc, workspaceRoot, streaming]
  )
  const structuredDiff = useMemo(
    () => extractStructuredToolDiff(inp, tc.output),
    [inp, tc.output]
  )
  const checklistItems = useMemo(() => extractChecklistItems(inp), [inp])

  // Determine what code to show. The classified action decides; the name
  // heuristics only cover tools the classifier files under "other".
  const hasEditInput = structuredDiff !== null
  const isEdit =
    action === "file_change"
      ? hasEditInput
      : action === "other" &&
        (toolName.includes("edit") || toolName.includes("patch"))
  const isWrite =
    action === "file_change"
      ? !hasEditInput
      : action === "other" && toolName.includes("write")
  const isRead =
    action === "read" ||
    action === "list" ||
    (action === "other" &&
      (toolName.includes("read") || toolName.includes("cat")))
  const isBash =
    action === "command" || (action === "other" && isShellToolName(toolName))
  const isSearch = action === "search" || action === "web_search"
  const isRichSdkTool =
    action === "web_search" ||
    action === "web_fetch" ||
    action === "image" ||
    action === "agent" ||
    action === "chat_bridge" ||
    toolName.startsWith("mcp__") ||
    checklistItems.length > 0 ||
    toolImages.length > 0
  const isGenericTool =
    !isWrite && !isEdit && !isRead && !isBash && !isSearch && !isRichSdkTool
  const canShowPreview = !isGenericTool || showGenericOutput || isError
  const hasCodePreview = !!(
    isError ||
    tc.input !== undefined ||
    tc.output !== undefined ||
    tc.outputPreview ||
    tc.fullOutput ||
    tc.error ||
    checklistItems.length > 0 ||
    toolImages.length > 0
  )

  const outputKind: ToolOutputKind = isWrite
    ? "write"
    : isRead
      ? "read"
      : isSearch
        ? "search"
        : isBash
          ? "command"
          : "other"
  const showInlineImageStrip =
    toolImages.length > 0 && (action === "image" || expanded)
  const showDetails = hasCodePreview && expanded
  const detail = fileName || displayDetail || pattern
  const team = teamTool(tc.name)
  const activity =
    teamRow ??
    (team?.group === "Sub Agents" ? teamActivity([tc]).get(tc.id) : undefined)
  return (
    <ToolCallCard
      name={team?.label ?? tc.name}
      nameAs={team ? "span" : "code"}
      title={(activity
        ? [
            activity.caller.name,
            team?.label,
            activity.peer?.name,
            activity.detail,
          ]
        : [providerLabel, displayName, filePath || detail]
      )
        .filter(Boolean)
        .join(" · ")}
      icon={
        activity?.caller.logo ? (
          <AnswerMark logo={activity.caller.logo} />
        ) : affectUI && (filePath || directoryPath) && !isError ? (
          <FileGlyph
            name={filePath || directoryPath}
            folder={!!directoryPath}
          />
        ) : (
          <Icon />
        )
      }
      status={
        running
          ? "running"
          : isError
            ? "error"
            : isDone
              ? "success"
              : "incomplete"
      }
      time={
        hasLiveTimer ? (
          <LiveElapsedTime startedAt={startedAtMs} />
        ) : durationLabel ? (
          <span>{durationLabel}</span>
        ) : null
      }
      open={showDetails}
      onOpenChange={hasCodePreview ? toggleExpanded : undefined}
      args={
        isChatBridgeTool || checklistItems.length || !canShowPreview
          ? undefined
          : tc.input
      }
      badge={
        <>
          {activity && (
            <span data-team-caller="" title={activity.caller.name}>
              {activity.caller.name}
            </span>
          )}
          {!activity &&
            showProviderBadge &&
            (tc.providerKind || tc.providerInstanceId) &&
            !(claudeCommand && providerLabel === "Claude CLI") && (
              <span
                data-step-provider=""
                title={providerLabel}
                className="truncate rounded bg-muted px-1 py-px text-[10px] text-muted-foreground"
              >
                {providerLabel}
              </span>
            )}
          {claudeCommand && <ClaudeCliBadge />}
        </>
      }
      summary={
        activity ? (
          activity.peer || activity.detail ? (
            <TeamDetail activity={activity} />
          ) : null
        ) : (
          toolSummary(tc, description, team ? "" : displayName, detail, running)
        )
      }
      action={
        filePath && (
          <StepFileAction filePath={filePath} workspaceRoot={workspaceRoot} />
        )
      }
      preview={
        showInlineImageStrip && (
          <div className="px-3 pb-3">
            <ChatImageGallery
              images={toolImages}
              workspaceRoot={workspaceRoot}
              compact
            />
          </div>
        )
      }
    >
      {/* Closed like any other step; the row's red icon and name say it
            failed, opening it shows why. */}
      {isError && showDetails && (
        <ToolStepFailure
          tc={tc}
          context={[providerLabel, command || filePath || displayDetail]
            .filter(Boolean)
            .join("\n")}
        />
      )}

      {/* Structured rich card for cross-chat bridge tools (no raw UUID JSON) */}
      {showDetails && isChatBridgeTool && !isError && (
        <CrossChatToolPreview
          toolName={tc.name}
          input={tc.input}
          output={tc.output}
          streaming={streaming}
          isDone={isDone}
        />
      )}

      {/* Structured checklist preview for TodoWrite / update_steps */}
      {showDetails && checklistItems.length > 0 && (
        <StepChecklist checklistItems={checklistItems} />
      )}

      {!canShowPreview && (
        <p className="ui-tcl__pending">
          Generic Tool Output is off in Chat settings.
        </p>
      )}
      {showDetails &&
        canShowPreview &&
        checklistItems.length === 0 &&
        !isChatBridgeTool && (
          <ToolStepOutput
            tc={tc}
            outputKind={outputKind}
            isEdit={isEdit}
            filePath={filePath}
            command={command}
            displayName={displayName}
            Icon={Icon}
            fullOutput={fullOutput}
            running={running}
            structuredDiff={structuredDiff}
            hasImages={toolImages.length > 0}
          />
        )}
    </ToolCallCard>
  )
})

function useToolDisclosure(
  id: string,
  defaultExpanded: boolean,
  forceOpenSeq?: number
) {
  const [expanded, setExpanded] = useState(defaultExpanded)
  useEffect(() => {
    setExpanded(defaultExpanded)
  }, [defaultExpanded])
  useEffect(() => {
    if (!forceOpenSeq) return
    setExpanded(true)
    useOpenToolStep.getState().setOpenId(id)
  }, [forceOpenSeq, id])

  // One step open at a time: an open step closes when another one opens.
  // Only open steps listen, so opening one re-renders two rows, not all.
  useEffect(() => {
    if (!expanded) return
    return useOpenToolStep.subscribe((state) => {
      if (state.openId !== null && state.openId !== id) setExpanded(false)
    })
  }, [expanded, id])
  const toggleExpanded = (next: boolean) => {
    setExpanded(next)
    const store = useOpenToolStep.getState()
    if (next) store.setOpenId(id)
    else if (store.openId === id) store.setOpenId(null)
  }

  return { expanded, toggleExpanded }
}

function StepFileAction({
  filePath,
  workspaceRoot,
}: {
  filePath: string
  workspaceRoot?: string | null
}) {
  return (
    <button
      type="button"
      className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary/50 focus-visible:outline-none"
      onClick={() => {
        void openSourceTarget(
          { kind: "file", filePath },
          { workspacePath: workspaceRoot }
        )
      }}
      title={`Open ${filePath}`}
      aria-label={`Open ${filePath} in editor`}
    >
      <ExternalLinkIcon className="size-3" />
    </button>
  )
}

function StepChecklist({
  checklistItems,
}: {
  checklistItems: ChecklistEntry[]
}) {
  return (
    <div data-step-checklist="" className="px-3 py-2">
      <ul className="flex flex-col gap-1 text-[11.5px]">
        {checklistItems.map((item, index) => (
          <li
            key={`${index}:${item.label}`}
            className="flex items-start gap-2 text-foreground/85"
          >
            {item.status === "completed" ? (
              <CheckIcon className="mt-0.5 size-3.5 shrink-0 text-success" />
            ) : item.status === "in_progress" ? (
              <Loader2Icon className="mt-0.5 size-3.5 shrink-0 animate-spin text-primary motion-reduce:animate-none" />
            ) : (
              <CircleIcon className="mt-0.5 size-3 shrink-0 text-muted-foreground/50" />
            )}
            <span
              className={cn(
                "min-w-0 leading-snug",
                item.status === "completed" &&
                  "text-muted-foreground line-through"
              )}
            >
              {item.label}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Plan and tokenize output only when its row is open. Keep the loader in
 * the parent so collapsing a step preserves an already requested result. */
function ToolStepOutput({
  tc,
  outputKind,
  isEdit,
  filePath,
  command,
  displayName,
  Icon,
  fullOutput,
  running,
  structuredDiff,
  hasImages,
}: {
  tc: ToolCallData
  outputKind: ToolOutputKind
  isEdit: boolean
  filePath: string
  command: string
  displayName: string
  Icon: ReturnType<typeof toolActionIcon>
  fullOutput: ReturnType<typeof useToolFullOutput>
  running: boolean
  structuredDiff: StructuredToolDiff | null
  hasImages: boolean
}) {
  const inp = tc.input as Record<string, unknown> | null
  const state = toolStepState(tc)
  const isError = state === "failed"
  const isDone = state !== "pending"
  const isBash = outputKind === "command"
  const isWrite = outputKind === "write"
  // The backend may retain a head and tail, or the renderer may only have
  // shortened the preview. Resolve the saved text only for expanded steps.
  const recorded = useMemo(
    () =>
      typeof tc.outputPreview === "string" &&
      (!tc.outputTruncated || running || tc.output == null)
        ? tc.outputPreview
        : fullOutputText(tc.output),
    [tc.output, tc.outputPreview, tc.outputTruncated, running]
  )
  const outputText =
    fullOutput.state.status === "loaded" ? fullOutput.state.text : recorded
  const codeContent = isWrite
    ? String(
        inp?.content ??
          inp?.Content ??
          inp?.contents ??
          inp?.new_source ??
          structuredDiff?.unifiedDiff ??
          ""
      ) || outputText
    : isEdit
      ? (structuredDiff?.unifiedDiff ??
        structuredDiff?.newText ??
        String(inp?.new_string || inp?.Replacement || ""))
      : outputKind === "read" || outputKind === "search"
        ? outputText
        : isBash
          ? outputText || command
          : outputText

  const oldContent = isEdit
    ? (structuredDiff?.oldText ?? String(inp?.old_string || inp?.Target || ""))
    : ""
  const isUnifiedDiffOnly = Boolean(structuredDiff?.unifiedDiff) && !oldContent
  // A command shows itself above its output, so the output alone is planned.
  const outputBody = isBash ? outputText : codeContent
  const fullPlan = useMemo(
    () =>
      planToolOutput({
        kind: outputKind,
        text: outputBody,
        filePath: isUnifiedDiffOnly ? "changes.diff" : filePath,
        command,
      }),
    [outputKind, outputBody, isUnifiedDiffOnly, filePath, command]
  )
  // The inline view shows the start; the full view and Copy have it all.
  const inlinePlan = useMemo(
    () => ({
      ...fullPlan,
      text: clipLines(fullPlan.text, INLINE_OUTPUT_CHARS),
    }),
    [fullPlan]
  )
  const showDiff =
    isEdit &&
    !isUnifiedDiffOnly &&
    (oldContent.length > 0 ||
      (structuredDiff !== null && codeContent.length > 0))
  const diffLanguage = filePath ? languageForPath(filePath) : null
  const languageLabel = showDiff ? diffLanguage : fullPlan.language
  const copyValue = showDiff
    ? codeContent || oldContent
    : fullPlan.copyText || (isBash ? command : "")
  const outputCommand = isBash ? command : null

  const inlineOldText = showDiff
    ? clipLines(oldContent, INLINE_OUTPUT_CHARS)
    : ""
  const inlineNewText = showDiff
    ? clipLines(codeContent, INLINE_OUTPUT_CHARS)
    : ""
  const clipped = showDiff
    ? inlineNewText !== codeContent || inlineOldText !== oldContent
    : inlinePlan.text !== fullPlan.text
  const previewOnly =
    tc.outputTruncated &&
    (tc.output == null || running || recorded === tc.outputPreview)
  const outputNotice = (className: string) => (
    <ToolOutputNotice
      outputTruncated={previewOnly}
      outputBounded={tc.outputBounded}
      outputBytes={tc.outputBytes}
      canLoadFullOutput={Boolean(tc.fullOutput)}
      fullOutput={fullOutput.state}
      onLoadFullOutput={fullOutput.load}
      className={className}
    />
  )

  // Some CLI refusals arrive as both the error and the entire result.
  // The failure row already displays and copies that line. Keep separate
  // logs, command previews, diffs and fetchable output available.
  if (
    isError &&
    !isBash &&
    !isWrite &&
    !isEdit &&
    !tc.outputBounded &&
    !tc.outputTruncated &&
    !tc.fullOutput &&
    outputText.length <= 240 &&
    !/[\r\n]/.test(outputText) &&
    outputText === toolStepFailureDetail(tc)
  )
    return null

  if (!codeContent && !showDiff && !tc.fullOutput) {
    if (isError || hasImages) return null
    return (
      <div className="ui-tcl__section">
        <span className="ui-tcl__label">Result</span>
        <p className="ui-tcl__pending">
          {running ? "Waiting for output…" : "No output was recorded."}
        </p>
      </div>
    )
  }
  return (
    <Dialog>
      <div className="ui-tcl__section">
        <ToolOutputActions
          language={
            languageLabel ??
            (showDiff ? "diff" : isBash ? "terminal" : "output")
          }
          copyValue={copyValue}
          clipped={clipped}
        />
        <div data-step-output="" className="overflow-hidden">
          <div
            className="max-h-[280px] overflow-y-auto"
            tabIndex={0}
            role="region"
            aria-label="Tool output"
          >
            {showDiff ? (
              <ToolDiffBody
                filePath={filePath}
                parts={clipped ? undefined : structuredDiff?.parts}
                oldText={inlineOldText}
                newText={inlineNewText}
                language={diffLanguage}
              />
            ) : (
              <ToolPatchBody
                filePath={filePath}
                parts={clipped ? undefined : structuredDiff?.parts}
                plan={inlinePlan}
                command={outputCommand}
                streaming={running}
              />
            )}
          </div>
          {!showDiff && outputNotice("border-t border-border/40 px-3 py-1.5")}
        </div>
      </div>

      <DialogContent
        data-output-dialog=""
        showCloseButton={false}
        className="flex h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] flex-col gap-0 overflow-hidden rounded-2xl bg-background p-0 sm:max-w-[100rem]"
      >
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-4 py-3">
          {affectUI && filePath && !isError ? (
            <FileGlyph name={filePath} />
          ) : (
            <Icon className="size-4 shrink-0 text-muted-foreground" />
          )}
          <DialogTitle className="min-w-0 flex-1 truncate text-sm">
            {displayName}
          </DialogTitle>
          {languageLabel && <Badge variant="outline">{languageLabel}</Badge>}
          {running ? (
            <Badge variant="secondary">
              <Loader2Icon className="size-3 motion-safe:animate-spin" />{" "}
              Streaming
            </Badge>
          ) : isError ? (
            <Badge variant="outline" className="text-destructive">
              <XCircleIcon className="size-3" /> Failed
            </Badge>
          ) : isDone ? (
            <Badge variant="outline" className="text-success">
              <CheckIcon className="size-3" /> Done
            </Badge>
          ) : null}
          {copyValue && <ToolCopyButton text={copyValue} label="output" />}
          <DialogClose asChild>
            <Button variant="ghost" size="icon-sm" aria-label="Close output">
              <XIcon className="size-4" />
            </Button>
          </DialogClose>
          {filePath && (
            <code
              className="basis-full truncate font-mono text-xs text-muted-foreground"
              title={filePath}
            >
              {filePath}
            </code>
          )}
        </div>
        <div
          className="min-h-0 flex-1 overflow-y-auto p-4"
          tabIndex={0}
          role="region"
          aria-label="Full tool output"
        >
          <div className="mx-auto max-w-[1200px] overflow-hidden rounded-xl border border-border bg-background text-foreground">
            {showDiff ? (
              <ToolDiffBody
                filePath={filePath}
                parts={structuredDiff?.parts}
                oldText={oldContent}
                newText={codeContent}
                language={diffLanguage}
                size="full"
              />
            ) : (
              <ToolPatchBody
                filePath={filePath}
                parts={structuredDiff?.parts}
                plan={fullPlan}
                command={outputCommand}
                streaming={running}
                size="full"
              />
            )}
          </div>
          {!showDiff && outputNotice("mx-auto mt-3 max-w-[1200px] text-xs")}
        </div>
      </DialogContent>
    </Dialog>
  )
}

function toolSummary(
  tc: ToolCallData,
  description: ReturnType<typeof describeTool>,
  displayName: string,
  detail: string,
  running: boolean
) {
  const { action } = description
  const isSearch = action === "search" || action === "web_search"
  const scope = description.scope ? displayScope(description.scope) : ""
  const summary = !displayName
    ? ""
    : running
      ? tc.progress || runningToolLabel(description)
      : action === "web_fetch" && /^https?:\/\//i.test(detail)
        ? "Read"
        : displayName === tc.name
          ? ""
          : displayName
  const shortDetail =
    action === "web_fetch"
      ? detail.replace(/^https?:\/\/(?:www\.)?/i, "")
      : detail
  return summary || shortDetail || scope ? (
    <>
      {summary}
      {shortDetail && shortDetail !== summary && (
        <>
          {summary && (action === "web_search" ? " for " : " ")}
          <span>{shortDetail}</span>
        </>
      )}
      {isSearch && scope && <span title={description.scope}> in {scope}</span>}
    </>
  ) : null
}

function TeamDetail({
  activity: { peer, incoming, detail },
}: {
  activity: TeamActivity
}) {
  const Arrow = incoming ? ArrowLeftIcon : ArrowRightIcon
  const Fallback = peer?.name === "Team" ? UsersIcon : UserRoundIcon
  return (
    <span data-team-detail="">
      {peer && (
        <>
          <Arrow className="size-3 shrink-0" aria-hidden="true" />
          <span className="sr-only">{incoming ? "from" : "to"}</span>
          <span className="flex size-3.5 shrink-0">
            {peer.logo ? (
              <AnswerMark logo={peer.logo} />
            ) : (
              <Fallback aria-hidden="true" className="size-3.5" />
            )}
          </span>
          <span data-team-peer="" title={peer.name}>
            {peer.name}
          </span>
        </>
      )}
      {detail && (
        <span className="min-w-0 truncate">
          {peer && "· "}
          {detail}
        </span>
      )}
    </span>
  )
}

function toolStepFailureDetail(tc: ToolCallData) {
  const failureText = toolFailureText(tc.error)
  if (failureText && !/^tool failed\.?$/i.test(failureText)) return failureText
  return (
    toolFailureText(tc.output) || tc.outputPreview || fullOutputText(tc.output)
  )
}

function ToolStepFailure({
  tc,
  context,
}: {
  tc: ToolCallData
  context: string
}) {
  const failureDetail = toolStepFailureDetail(tc)
  const failureSummary =
    failureDetail?.split(/\r?\n/, 1)[0]?.slice(0, 240) ||
    "The tool reported a failure without an error message. Expand the step to inspect its input and output."

  return (
    <ExecutionFailure
      title="Tool failed"
      message={failureSummary}
      details={
        failureDetail && failureDetail !== failureSummary
          ? failureDetail
          : undefined
      }
      context={context}
    />
  )
}

export function shouldExpandToolCallByDefault({
  toolName,
  defaultOpen = false,
  shellToolPartsExpanded = false,
  editToolPartsExpanded = false,
}: {
  toolName: string
  defaultOpen?: boolean
  shellToolPartsExpanded?: boolean
  editToolPartsExpanded?: boolean
}): boolean {
  const normalized = toolName.toLowerCase()
  if (defaultOpen) return true
  if (shellToolPartsExpanded && isShellToolName(normalized)) return true
  if (editToolPartsExpanded && isEditToolName(normalized)) return true
  return false
}

function isShellToolName(toolName: string): boolean {
  return (
    toolName.includes("bash") ||
    toolName.includes("shell") ||
    toolName.includes("exec") ||
    toolName.includes("command")
  )
}

function isEditToolName(toolName: string): boolean {
  return (
    FILE_CHANGE_ITEM.test(toolName) ||
    toolName.includes("edit") ||
    toolName.includes("write") ||
    toolName.includes("patch")
  )
}

function lastPathSegment(value: string): string {
  const normalized = value.replace(/\\/g, "/").replace(/\/+$/, "")
  return normalized.split("/").pop() || normalized
}

/**
 * A search scope as the row shows it: a glob stays whole because its last
 * segment ("*.ts") says nothing about where the search ran; a directory or
 * file collapses to its name, the full path stays in the tooltip.
 */
function displayScope(scope: string): string {
  return /[*?{[]/.test(scope) ? scope : lastPathSegment(scope)
}

function asRecordObj(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

interface ChecklistEntry {
  label: string
  status: "completed" | "in_progress" | "pending"
}

export function extractChecklistItems(
  inp: Record<string, unknown> | null
): ChecklistEntry[] {
  if (!inp) return []
  const rawList = Array.isArray(inp.todos)
    ? inp.todos
    : Array.isArray(inp.steps)
      ? inp.steps
      : null
  if (!rawList || rawList.length === 0) return []
  const entries: ChecklistEntry[] = []
  for (const item of rawList) {
    const rec = asRecordObj(item)
    if (!rec) continue
    const label =
      (typeof rec.content === "string" && rec.content.trim()) ||
      (typeof rec.title === "string" && rec.title.trim()) ||
      (typeof rec.step === "string" && rec.step.trim()) ||
      (typeof rec.text === "string" && rec.text.trim()) ||
      ""
    if (!label) continue
    const rawStatus =
      typeof rec.status === "string" ? rec.status.toLowerCase() : ""
    const status: ChecklistEntry["status"] =
      rawStatus === "completed" || rawStatus === "done"
        ? "completed"
        : rawStatus === "in_progress" || rawStatus === "inprogress"
          ? "in_progress"
          : "pending"
    entries.push({ label, status })
  }
  return entries
}

/** The one tool step whose output is open, across the whole transcript. */
const useOpenToolStep = create<{
  openId: string | null
  setOpenId: (id: string | null) => void
}>((set) => ({
  openId: null,
  setOpenId: (openId) => set({ openId }),
}))

/** The inline view shows about this many characters, cut at a line end. */
const INLINE_OUTPUT_CHARS = 8000

function clipLines(text: string, limit: number): string {
  if (text.length <= limit) return text
  const end = text.lastIndexOf("\n", limit)
  return text.slice(0, end > 0 ? end : limit)
}

/** Keep the actions outside the scrolling result so they never cover text. */
function ToolOutputActions({
  language,
  copyValue,
  clipped,
}: {
  language: string
  copyValue: string
  clipped: boolean
}) {
  return (
    <div data-output-actions="" className="ui-tcl__section-head">
      <span className="ui-tcl__label">Result</span>
      <span className="min-w-0 truncate font-mono text-[11px] text-muted-foreground">
        {language}
      </span>
      {copyValue && <ToolCopyButton text={copyValue} label="output" />}
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size={clipped ? "xs" : "icon-xs"}
          aria-label="Open the full output"
          title="Full view"
        >
          {clipped && <span>Full view</span>}
          <MaximizeIcon className="size-3" />
        </Button>
      </DialogTrigger>
    </div>
  )
}

export { formatDuration } from "@/lib/format-duration"
