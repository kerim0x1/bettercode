import { memo, useEffect, useMemo, useRef, useState } from "react"
import { create } from "zustand"
import {
  CheckIcon,
  ChevronDownIcon,
  CircleIcon,
  CopyIcon,
  ExternalLinkIcon,
  Loader2Icon,
  MaximizeIcon,
  XIcon,
  XCircleIcon,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { formatDuration } from "@/lib/format-duration"
import { toolActionIcon } from "@/lib/tool-step-icon"
import { copyText } from "@/lib/clipboard"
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
import { ChatImageGallery } from "./chat-image-gallery"
import {
  CrossChatToolPreview,
  useCrossChatToolHeaderDetail,
} from "./cross-chat-tool-preview"
import { LiveElapsedTime } from "./live-elapsed-time"
import {
  fullOutputText,
  ToolOutputNotice,
  useToolFullOutput,
} from "./tool-output-notice"
import { ToolDiffBody, ToolOutputBody } from "./tool-output-view"
import { extractImagesFromToolCall } from "@/lib/chat-images"

export type ToolCallData = {
  id: string
  name: string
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

/** A provider may stream output for minutes before reporting a result. Only
 * older recordings without a state need output as a completion signal. */
export function toolStepState(tool: ToolCallData) {
  if (tool.state === "output-error" || tool.error) return "failed"
  if (
    tool.state === "output-available" ||
    (!tool.state && (tool.output !== undefined || tool.completedAt))
  )
    return "complete"
  return "pending"
}

// Older Codex activity snapshots recorded the lifecycle item as the tool
// name. Pass its type along so grouping, the live label and the row agree.
const FILE_CHANGE_ITEM = /^file_?change$/i
export function describeTool(tool: ToolCallData) {
  return describeProviderToolActivity({
    toolName: tool.name,
    itemType: FILE_CHANGE_ITEM.test(tool.name)
      ? "file_change"
      : /^command_?execution$/i.test(tool.name)
        ? "command_execution"
        : undefined,
    title: tool.title,
    kind: tool.kind,
    input: tool.input,
    output: tool.output,
    fallbackSummary: tool.name,
  })
}

/**
 * Renders a single tool call as a slim timeline row inside a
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
  tc,
  defaultOpen = false,
  streaming = false,
  showGenericOutput = false,
  shellToolPartsExpanded = false,
  editToolPartsExpanded = false,
  showProviderBadge = false,
  workspaceRoot,
}: {
  tc: ToolCallData
  defaultOpen?: boolean
  streaming?: boolean
  showGenericOutput?: boolean
  shellToolPartsExpanded?: boolean
  editToolPartsExpanded?: boolean
  showProviderBadge?: boolean
  workspaceRoot?: string | null
}) {
  const normalizedToolName = tc.name.toLowerCase()
  const defaultExpanded = shouldExpandToolCallByDefault({
    toolName: normalizedToolName,
    defaultOpen,
    shellToolPartsExpanded,
    editToolPartsExpanded,
  })
  const [expanded, setExpanded] = useState(defaultExpanded)
  const fullOutput = useToolFullOutput(tc.fullOutput)
  const inp = tc.input as Record<string, unknown> | null
  const description = describeTool(tc)
  const action = description.action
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
  const scope = description.scope ? displayScope(description.scope) : ""
  const fileName = lastPathSegment(filePath || directoryPath)
  const displayName = description.summary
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
  const hasCodePreview =
    canShowPreview &&
    !!(
      isError ||
      inp ||
      tc.output !== undefined ||
      tc.outputPreview ||
      tc.fullOutput ||
      tc.error ||
      checklistItems.length > 0 ||
      toolImages.length > 0
    )

  useEffect(() => {
    setExpanded(defaultExpanded)
  }, [defaultExpanded])

  // One step open at a time: an open step closes when another one opens.
  // Only open steps listen, so opening one re-renders two rows, not all.
  useEffect(() => {
    if (!expanded) return
    return useOpenToolStep.subscribe((state) => {
      if (state.openId !== null && state.openId !== tc.id) setExpanded(false)
    })
  }, [expanded, tc.id])
  const toggleExpanded = () => {
    if (!hasCodePreview) return
    const next = !expanded
    setExpanded(next)
    const store = useOpenToolStep.getState()
    if (next) store.setOpenId(tc.id)
    else if (store.openId === tc.id) store.setOpenId(null)
  }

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
  return (
    <div
      className="overflow-hidden"
      data-tool-step={running ? "running" : state}
    >
      {/* Header row */}
      <div className="flex items-center gap-0.5">
        <button
          type="button"
          data-step-trigger=""
          onClick={toggleExpanded}
          disabled={!hasCodePreview}
          title={[providerLabel, filePath || displayDetail || pattern]
            .filter(Boolean)
            .join(" · ")}
          aria-expanded={hasCodePreview ? expanded : undefined}
          className={cn(
            "flex min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 py-1 text-left text-[11px] transition-colors duration-150",
            hasCodePreview
              ? "cursor-pointer hover:bg-muted/40"
              : "cursor-default"
          )}
        >
          <Icon
            className={cn(
              "size-3.5 shrink-0",
              isError ? "text-destructive/70" : "text-muted-foreground/70"
            )}
          />
          {showProviderBadge && (
            <span
              data-step-provider=""
              title={providerLabel}
              className="max-w-[120px] shrink-0 truncate rounded bg-muted px-1 py-px text-[9px] font-medium text-muted-foreground"
            >
              {providerLabel}
            </span>
          )}
          <span
            data-step-name=""
            className={cn(
              "shrink-0 font-medium",
              isError ? "text-destructive" : "text-foreground/85"
            )}
          >
            {displayName}
          </span>
          {fileName && (
            <span
              data-step-detail=""
              className="min-w-0 truncate rounded bg-muted/60 px-1.5 py-px font-mono text-[10px] text-muted-foreground"
            >
              {fileName}
            </span>
          )}
          {!fileName && displayDetail && (
            <code
              data-step-detail=""
              className="min-w-0 truncate rounded bg-muted/60 px-1.5 py-px font-mono text-[10px] text-muted-foreground"
            >
              {displayDetail}
            </code>
          )}
          {!fileName && !displayDetail && pattern && (
            <code
              data-step-detail=""
              className="min-w-0 truncate rounded bg-muted/60 px-1.5 py-px font-mono text-[10px] text-muted-foreground"
            >
              {pattern}
            </code>
          )}
          {isSearch && scope && (
            <span
              className="min-w-0 shrink truncate text-[10px] text-muted-foreground/60"
              title={description.scope}
            >
              in {scope}
            </span>
          )}
          <span
            data-step-status=""
            className="ml-auto flex shrink-0 items-center gap-1.5 pl-2"
          >
            <span
              className={
                isDone || running
                  ? "sr-only"
                  : "text-[10px] text-muted-foreground"
              }
            >
              {isError
                ? "Failed"
                : isDone
                  ? "Completed"
                  : running
                    ? "Running"
                    : "Incomplete"}
            </span>
            {hasLiveTimer ? (
              <LiveElapsedTime
                startedAt={startedAtMs}
                className="hidden text-[10px] text-muted-foreground/60 sm:inline"
              />
            ) : durationLabel ? (
              <span className="hidden text-[10px] text-muted-foreground/50 tabular-nums sm:inline">
                {durationLabel}
              </span>
            ) : null}
            {running && (
              <Loader2Icon className="size-3 text-muted-foreground motion-safe:animate-spin" />
            )}
            {isError ? (
              <XCircleIcon className="size-3 text-destructive" />
            ) : isDone ? (
              <CheckIcon className="size-3 text-success/80" />
            ) : null}
            {hasCodePreview && (
              <ChevronDownIcon
                className={cn(
                  "size-3 text-muted-foreground/40 transition-transform duration-200",
                  expanded && "rotate-180"
                )}
              />
            )}
          </span>
        </button>
        {filePath && (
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
        )}
      </div>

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

      {/* Inline image preview for image generation / inspection / image file reads */}
      {showInlineImageStrip && (
        <div className="mt-1.5 mb-2 ml-[22px]">
          <ChatImageGallery
            images={toolImages}
            workspaceRoot={workspaceRoot}
            compact
          />
        </div>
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
        <div
          data-step-checklist=""
          className="mt-0.5 mb-1.5 ml-[22px] rounded-lg border border-border/50 bg-muted/20 px-3 py-2"
        >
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
      )}

      {showDetails && checklistItems.length === 0 && !isChatBridgeTool && (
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
    </div>
  )
})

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
          : outputText || stringifyPreview(inp)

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

  if (!codeContent && !showDiff && !tc.fullOutput) {
    if (isError || hasImages) return null
    return (
      <div className="mb-2 ml-[22px] text-xs text-muted-foreground">
        {running ? "Waiting for output…" : "No output was recorded."}
      </div>
    )
  }
  return (
    <Dialog>
      <div
        data-step-output=""
        className="relative mt-0.5 mb-1.5 ml-[22px] overflow-hidden rounded-lg border border-border/50 bg-muted/20 motion-safe:animate-in motion-safe:duration-200 motion-safe:fade-in motion-safe:slide-in-from-top-1"
      >
        <ToolOutputActions
          language={
            languageLabel ??
            (showDiff ? "diff" : isBash ? "terminal" : "output")
          }
          copyValue={copyValue}
          clipped={clipped}
        />
        <div
          className="max-h-[280px] overflow-y-auto"
          tabIndex={0}
          role="region"
          aria-label="Tool output"
        >
          {showDiff ? (
            <ToolDiffBody
              oldText={inlineOldText}
              newText={inlineNewText}
              language={diffLanguage}
            />
          ) : (
            <ToolOutputBody
              plan={inlinePlan}
              command={outputCommand}
              streaming={running}
            />
          )}
        </div>
        {!showDiff && outputNotice("border-t border-border/40 px-3 py-1.5")}
      </div>

      <DialogContent
        data-output-dialog=""
        showCloseButton={false}
        className="flex h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] flex-col gap-0 overflow-hidden rounded-2xl bg-background p-0 sm:max-w-[100rem]"
      >
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-4 py-3">
          <Icon className="size-4 shrink-0 text-muted-foreground" />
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
          {copyValue && <CopyOutputButton copyValue={copyValue} />}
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
                oldText={oldContent}
                newText={codeContent}
                language={diffLanguage}
                size="full"
              />
            ) : (
              <ToolOutputBody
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

function ToolStepFailure({
  tc,
  context,
}: {
  tc: ToolCallData
  context: string
}) {
  const failureText = toolFailureText(tc.error)
  const failureDetail =
    failureText && !/^tool failed\.?$/i.test(failureText)
      ? failureText
      : toolFailureText(tc.output) ||
        tc.outputPreview ||
        fullOutputText(tc.output)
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

function stringifyPreview(value: unknown): string {
  if (typeof value === "string") return value
  if (value === null || value === undefined) return ""
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}

interface StructuredToolDiff {
  oldText: string
  newText: string
  unifiedDiff?: string
}

function asRecordObj(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

/**
 * Extracts structured old/new or unified diff previews across Claude
 * (`Edit`, `MultiEdit`, `NotebookEdit`), Codex (`fileChange` `changes[]`),
 * and Antigravity / ACP (`edit_file` `Target`/`Replacement`/`Edits`,
 * ACP `content: [{ type: "diff", oldText, newText }]`).
 */
export function extractStructuredToolDiff(
  inp: Record<string, unknown> | null,
  output: unknown
): StructuredToolDiff | null {
  if (inp) {
    if (
      typeof inp.old_string === "string" ||
      typeof inp.new_string === "string"
    ) {
      return {
        oldText: typeof inp.old_string === "string" ? inp.old_string : "",
        newText: typeof inp.new_string === "string" ? inp.new_string : "",
      }
    }
    if (typeof inp.Target === "string" || typeof inp.Replacement === "string") {
      return {
        oldText: typeof inp.Target === "string" ? inp.Target : "",
        newText: typeof inp.Replacement === "string" ? inp.Replacement : "",
      }
    }
    const editList = Array.isArray(inp.edits)
      ? inp.edits
      : Array.isArray(inp.Edits)
        ? inp.Edits
        : null
    if (editList && editList.length > 0) {
      const oldParts: string[] = []
      const newParts: string[] = []
      for (const entry of editList) {
        const rec = asRecordObj(entry)
        if (!rec) continue
        const oldVal = rec.old_string ?? rec.Target
        const newVal = rec.new_string ?? rec.Replacement
        if (typeof oldVal === "string") oldParts.push(oldVal)
        if (typeof newVal === "string") newParts.push(newVal)
      }
      if (oldParts.length > 0 || newParts.length > 0) {
        return {
          oldText: oldParts.join("\n---\n"),
          newText: newParts.join("\n---\n"),
        }
      }
    }
    if (typeof inp.patch === "string" && inp.patch.trim()) {
      return { oldText: "", newText: "", unifiedDiff: inp.patch }
    }
    if (typeof inp.diff === "string" && inp.diff.trim()) {
      return { oldText: "", newText: "", unifiedDiff: inp.diff }
    }
  }

  // Codex fileChange `changes[]` (in input or output)
  const outRec = asRecordObj(output)
  const changes = Array.isArray(inp?.changes)
    ? inp.changes
    : Array.isArray(outRec?.changes)
      ? outRec.changes
      : null
  if (changes && changes.length > 0) {
    const oldParts: string[] = []
    const newParts: string[] = []
    const unifiedParts: string[] = []
    for (const entry of changes) {
      const rec = asRecordObj(entry)
      if (!rec) continue
      const diffStr =
        typeof rec.diff === "string"
          ? rec.diff
          : typeof rec.patch === "string"
            ? rec.patch
            : null
      if (diffStr && diffStr.trim()) {
        const pathHeader =
          typeof rec.path === "string"
            ? `--- ${rec.path}\n+++ ${rec.path}\n`
            : ""
        unifiedParts.push(
          diffStr.startsWith("---") || diffStr.startsWith("@@")
            ? diffStr
            : `${pathHeader}${diffStr}`
        )
        continue
      }
      const oldVal = rec.oldText ?? rec.old_text ?? rec.old_content ?? rec.old
      const newVal = rec.newText ?? rec.new_text ?? rec.new_content ?? rec.new
      if (typeof oldVal === "string" || typeof newVal === "string") {
        if (typeof oldVal === "string") oldParts.push(oldVal)
        if (typeof newVal === "string") newParts.push(newVal)
      }
    }
    if (oldParts.length > 0 || newParts.length > 0) {
      return {
        oldText: oldParts.join("\n---\n"),
        newText: newParts.join("\n---\n"),
      }
    }
    if (unifiedParts.length > 0) {
      return {
        oldText: "",
        newText: "",
        unifiedDiff: unifiedParts.join("\n\n"),
      }
    }
  }

  // ACP `diffs[]` or `content: [{ type: "diff", path, oldText, newText }]`
  const acpDiffs = Array.isArray(outRec?.diffs) ? outRec.diffs : null
  if (acpDiffs && acpDiffs.length > 0) {
    const oldParts: string[] = []
    const newParts: string[] = []
    for (const block of acpDiffs) {
      const rec = asRecordObj(block)
      if (!rec) continue
      if (typeof rec.oldText === "string") oldParts.push(rec.oldText)
      if (typeof rec.newText === "string") newParts.push(rec.newText)
    }
    if (oldParts.length > 0 || newParts.length > 0) {
      return {
        oldText: oldParts.join("\n---\n"),
        newText: newParts.join("\n---\n"),
      }
    }
  }
  const acpContent = Array.isArray(outRec?.content) ? outRec.content : null
  if (acpContent) {
    const oldParts: string[] = []
    const newParts: string[] = []
    for (const block of acpContent) {
      const rec = asRecordObj(block)
      if (!rec || rec.type !== "diff") continue
      if (typeof rec.oldText === "string") oldParts.push(rec.oldText)
      if (typeof rec.newText === "string") newParts.push(rec.newText)
    }
    if (oldParts.length > 0 || newParts.length > 0) {
      return {
        oldText: oldParts.join("\n---\n"),
        newText: newParts.join("\n---\n"),
      }
    }
  }

  return null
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
    <div
      data-output-actions=""
      className="flex items-center gap-1 border-b border-border/50 bg-muted/40 py-1 pr-1.5 pl-3"
    >
      <span className="mr-auto min-w-0 truncate font-mono text-[11px] text-muted-foreground">
        {language}
      </span>
      {copyValue && <CopyOutputButton copyValue={copyValue} />}
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size={clipped ? "xs" : "icon-xs"}
          aria-label="Open the full output"
          title="Full view"
        >
          {clipped && "Full view"}
          <MaximizeIcon className="size-3" />
        </Button>
      </DialogTrigger>
    </div>
  )
}

function CopyOutputButton({ copyValue }: { copyValue: string }) {
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    []
  )
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-xs"
      aria-label={copied ? "Copied" : "Copy output"}
      title="Copy"
      onClick={(event) => {
        event.stopPropagation()
        void copyText(copyValue).then((ok) => {
          if (!ok) return
          setCopied(true)
          if (timer.current) clearTimeout(timer.current)
          timer.current = setTimeout(() => setCopied(false), 1500)
        })
      }}
    >
      {copied ? (
        <CheckIcon className="size-3 text-success" />
      ) : (
        <CopyIcon className="size-3" />
      )}
    </Button>
  )
}

export { formatDuration } from "@/lib/format-duration"
