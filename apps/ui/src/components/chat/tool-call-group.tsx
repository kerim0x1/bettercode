import { memo, useEffect, useMemo, useRef, useState } from "react"
import {
  BrainIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleCheckIcon,
  LayersIcon,
  ServerIcon,
  WrenchIcon,
  WorkflowIcon,
} from "lucide-react"
import { cn } from "@/lib/utils"
import {
  useSubagentFocusStore,
  type SubagentFocusTarget,
} from "@/lib/native-subagents"
import { teamTool } from "@/lib/team-tool"
import { teamActivity, type TeamActivity } from "@/lib/team-activity"
import { AnswerMark } from "./answer-heading"
import { ToolCallGroup as ToolCardGroup } from "@/preview/affect/tool-call-card"
import { AgentActivityOrb } from "@/components/ai-elements/agent-activity"
import { toolActionIcon } from "@/lib/tool-step-icon"
import type { OrbState } from "thinking-orbs"
import {
  ToolCallItem,
  describeTool,
  formatDuration,
  runningToolLabel,
  toolStepState,
  type ToolCallData,
} from "@/components/chat/tool-call-item"
import {
  type ToolActivityDescription,
  type ToolAction,
} from "@betterc0de/schema/tool-activity"
import { formatProviderActivityLabel } from "@/lib/provider-label"
import { builtinProviders } from "@/lib/builtin-providers"
import { logoNeedsDarkInvert } from "@/lib/logo-invert"
import { buildToolCallTree, type ToolCallTreeNode } from "@/lib/tool-call-tree"
import { foldRepeatedToolRuns, foldedRunLabel } from "@/lib/tool-run-folding"

import { ExecutionFailure } from "./execution-failure"
import { ClaudeCliBadge, invokesClaudeCli } from "./command-cli"
import { LiveElapsedTime } from "./live-elapsed-time"

const TOOL_ACTIVITY_ORB = {
  command: "working",
  read: "working",
  file_change: "shaping",
  search: "searching",
  web_search: "searching",
  web_fetch: "searching",
  list: "searching",
  image: "shaping",
  agent: "solving",
  chat_bridge: "working",
  other: "working",
} satisfies Record<ToolAction, OrbState>

export type ToolCallGroupWorkEntry = {
  id: string
  label: string
  detail?: string
  diagnostics?: string
  providerKind?: string
  providerInstanceId?: string
  providerLabel?: string
  kind: string
  tone: "thinking" | "tool" | "info" | "approval" | "error"
  createdAt: string
  sessionId?: string
  taskId?: string
  parentTaskId?: string
  agentId?: string
  parentAgentId?: string
  parentToolId?: string
}

/** The last focus request that was shown. The store keeps its target for the
 * highlight in the sidebar, but it opens and scrolls to the row only once. */
let handledFocusSeq = 0

type GroupItem =
  | { type: "tool"; sortKey: string; order: number; tool: ToolCallData }
  | {
      type: "work"
      sortKey: string
      order: number
      work: ToolCallGroupWorkEntry
    }

/** The trigger shows live progress while closed. Only the user toggles the
 * group. Output preferences apply to individual steps inside it.
 *
 * The provider badge renders once in the header when the whole group shares
 * one provider, and falls back to per-row badges for mixed-provider turns.
 */
export const ToolCallGroup = memo(function ToolCallGroup({
  tools,
  teamRows: turnRows,
  work = [],
  streaming = false,
  defaultOpen = false,
  showToolDetails = false,
  showGenericOutput = false,
  shellToolPartsExpanded = false,
  editToolPartsExpanded = false,
  workspaceRoot,
  treeKey,
  className,
}: {
  tools: ToolCallData[]
  teamRows?: ReadonlyMap<string, TeamActivity>
  work?: ToolCallGroupWorkEntry[]
  streaming?: boolean
  defaultOpen?: boolean
  showToolDetails?: boolean
  showGenericOutput?: boolean
  shellToolPartsExpanded?: boolean
  editToolPartsExpanded?: boolean
  workspaceRoot?: string | null
  treeKey?: string
  className?: string
}) {
  const teamRows = useMemo(
    () => turnRows ?? teamActivity(tools),
    [turnRows, tools]
  )
  const items = useMemo(() => mergeGroupItems(tools, work), [tools, work])
  const tree = useMemo(() => buildGroupTree(items), [items])
  // A long turn produces hundreds of rows — forty searches, a dozen reads,
  // forty searches again — which pushes the informative ones off screen.
  // Adjacent rows with the same action fold into one countable row whose
  // label spells out what differed (the files, patterns or commands), and
  // that still expands to the originals. Rows with children never fold.
  const { foldedTree, claudeCommands, descriptions } = useMemo(() => {
    const descriptions = new Map<string, ToolActivityDescription>()
    const claudeCommands = new Set<string>()
    for (const tool of tools) {
      const description = describeTool(tool)
      descriptions.set(tool.id, description)
      if (invokesClaudeCli(description)) claudeCommands.add(tool.id)
    }
    const foldedTree = foldRepeatedToolRuns(tree, (node) => ({
      id: node.id,
      kind: node.kind,
      ...toolRowFoldKey(node, streaming, descriptions),
      hasChildren: node.children.length > 0,
    }))
    return { foldedTree, claudeCommands, descriptions }
  }, [tree, tools, streaming])
  const [collapsedNodeIds, setCollapsedNodeIds] = useState<Set<string>>(() =>
    readCollapsedNodes(treeKey)
  )
  const [open, setOpen] = useState(defaultOpen)
  const containerRef = useRef<HTMLDivElement>(null)
  const focusTarget = useSubagentFocusStore((s) => s.target)
  const focusMatch = useMemo(
    () => (focusTarget ? findFocusedSubagent(tree, focusTarget) : null),
    [tree, focusTarget]
  )

  useEffect(() => {
    if (!focusTarget || !focusMatch || focusTarget.seq === handledFocusSeq)
      return
    setOpen(true)
    if (focusMatch.ancestors.length > 0) {
      setCollapsedNodeIds((current) => {
        let changed = false
        const next = new Set(current)
        for (const ancestorId of focusMatch.ancestors) {
          if (next.delete(ancestorId)) changed = true
        }
        if (changed) writeCollapsedNodes(treeKey, next)
        return changed ? next : current
      })
    }
    if (typeof window === "undefined") return
    const frame = window.requestAnimationFrame(() => {
      const root = containerRef.current
      if (!root) return
      const escapeAttr = (value: string) =>
        typeof CSS !== "undefined" && typeof CSS.escape === "function"
          ? CSS.escape(value)
          : value.replace(/["\\]/g, "\\$&")
      const selector = focusMatch.toolId
        ? `[data-subagent-tool-id="${escapeAttr(focusMatch.toolId)}"]`
        : focusMatch.agentId
          ? `[data-subagent-agent-id="${escapeAttr(focusMatch.agentId)}"]`
          : null
      if (!selector) return
      const targetEl = root.querySelector<HTMLElement>(selector)
      if (!targetEl) return
      handledFocusSeq = focusTarget.seq
      const reduced =
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches
      targetEl.scrollIntoView?.({
        block: "center",
        behavior: reduced ? "auto" : "smooth",
      })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [focusTarget, focusMatch, treeKey])

  if (items.length === 0) return null

  const failedCount =
    tools.filter((tool) => toolStepState(tool) === "failed").length +
    work.filter((entry) => entry.tone === "error").length
  const runningTool = streaming
    ? tools.findLast((tool) => toolStepState(tool) === "pending")
    : undefined
  const lastWork = streaming ? work.at(-1) : undefined
  const activeTeamRow = runningTool && teamRows.get(runningTool.id)
  const liveLabel = runningTool
    ? activeTeamRow
      ? [
          activeTeamRow.caller.name,
          descriptions.get(runningTool.id)?.summary,
          activeTeamRow.peer?.name,
        ]
          .filter(Boolean)
          .join(" · ")
      : buildLiveLabel(descriptions.get(runningTool.id)!)
    : lastWork?.kind === "task.started" || lastWork?.kind === "task.progress"
      ? lastWork.label
      : ""
  const isWorking = Boolean(liveLabel)
  const durationMs = groupDurationMs(tools, work)
  const groupStartMs = groupStartedAtMs(tools, work)
  const durationLabel =
    !isWorking && typeof durationMs === "number" && durationMs > 0
      ? formatDuration(durationMs)
      : ""
  const sharedProviderLabel = uniqueProviderLabel(tools, work)
  const sharedProviderLogo = sharedProviderLabel
    ? builtinProviders.find(
        (provider) =>
          formatProviderActivityLabel({
            providerKind: provider.providerKind,
          }) === sharedProviderLabel.split(" / ")[0]
      )?.logo
    : undefined

  const stepLabel = `${items.length} ${items.length === 1 ? "step" : "steps"}`
  const orbState = runningTool
    ? TOOL_ACTIVITY_ORB[descriptions.get(runningTool.id)!.action]
    : "working"

  const renderNode = (node: GroupTreeNode) => (
    <ToolTreeNodeRow
      key={node.id}
      node={node}
      teamRows={teamRows}
      collapsedNodeIds={collapsedNodeIds}
      focusedToolId={focusMatch?.toolId}
      focusSeq={focusMatch ? focusTarget?.seq : undefined}
      onToggle={(nodeId) => {
        setCollapsedNodeIds((current) => {
          const next = new Set(current)
          if (next.has(nodeId)) next.delete(nodeId)
          else next.add(nodeId)
          writeCollapsedNodes(treeKey, next)
          return next
        })
      }}
      defaultOpen={showToolDetails}
      streaming={streaming}
      showGenericOutput={showGenericOutput}
      shellToolPartsExpanded={shellToolPartsExpanded}
      editToolPartsExpanded={editToolPartsExpanded}
      showProviderBadge={!sharedProviderLabel}
      workspaceRoot={workspaceRoot}
    />
  )

  const teamOnly =
    tools.length > 0 && tools.every((tool) => teamRows.has(tool.id))
  const marks = teamOnly
    ? [
        ...new Set(
          tools.flatMap((tool) => {
            const row = teamRows.get(tool.id)!
            return [row.caller.logo, row.peer?.logo].filter(Boolean)
          })
        ),
      ]
    : []
  const icons = teamOnly
    ? open || !marks.length
      ? [<WorkflowIcon key="team" />]
      : marks.slice(0, 3).map((logo) => <AnswerMark key={logo} logo={logo} />)
    : tools.length
      ? tools.slice(-3).map((tool) => {
          const row = teamRows.get(tool.id)
          const logo = row?.peer?.logo ?? row?.caller.logo
          if (logo) return <AnswerMark key={tool.id} logo={logo} />
          const Icon = toolActionIcon(
            descriptions.get(tool.id)?.action,
            tool.name
          )
          return <Icon key={tool.id} />
        })
      : work.slice(-3).map((entry) => {
          const Icon = entry.kind.endsWith(".completed")
            ? CircleCheckIcon
            : BrainIcon
          return <Icon key={entry.id} />
        })
  if (isWorking) {
    const orb = <AgentActivityOrb key="active" state={orbState} />
    if (activeTeamRow && !open) {
      icons.splice(0, icons.length, orb)
      const logo = activeTeamRow.peer?.logo ?? activeTeamRow.caller.logo
      if (logo) icons.push(<AnswerMark key={logo} logo={logo} />)
    } else icons[icons.length - 1] = orb
  }
  const count = tools.length
    ? `Used ${tools.length} ${tools.length === 1 ? "tool" : "tools"}`
    : stepLabel
  return (
    <div ref={containerRef} className="contents">
      <ToolCardGroup
        open={open}
        onOpenChange={setOpen}
        className={className}
        icons={icons}
        label={liveLabel || count}
        title={[sharedProviderLabel, stepLabel, liveLabel]
          .filter(Boolean)
          .join(" · ")}
        running={isWorking}
        failed={failedCount}
        time={
          isWorking && groupStartMs !== null ? (
            <LiveElapsedTime startedAt={groupStartMs} />
          ) : (
            durationLabel || null
          )
        }
        badge={
          !open &&
          claudeCommands.size > 0 &&
          sharedProviderLabel !== "Claude CLI" && <ClaudeCliBadge />
        }
        provider={
          sharedProviderLabel && (
            <span data-step-provider="" title={sharedProviderLabel}>
              {sharedProviderLogo && (
                <img
                  src={sharedProviderLogo}
                  alt=""
                  className={cn(
                    "object-contain",
                    logoNeedsDarkInvert(sharedProviderLogo) && "dark:invert"
                  )}
                />
              )}
              <span>{sharedProviderLabel}</span>
            </span>
          )
        }
      >
        {foldedTree.map((entry) =>
          entry.type === "run" ? (
            <FoldedToolRun
              key={entry.id}
              signature={entry.signature}
              agents={
                entry.signature === "Sub Agents"
                  ? groupAgents(entry.nodes, teamRows)
                  : []
              }
              details={entry.details}
              count={entry.nodes.length}
              forceOpenSeq={
                focusTarget &&
                entry.nodes.some((node) =>
                  findFocusedSubagent([node], focusTarget)
                )
                  ? focusTarget.seq
                  : undefined
              }
              hasClaudeCommand={entry.nodes.some(
                (node) =>
                  node.kind === "tool" &&
                  node.value &&
                  claudeCommands.has(node.value.id)
              )}
            >
              {entry.nodes.map(renderNode)}
            </FoldedToolRun>
          ) : (
            renderNode(entry.node)
          )
        )}
      </ToolCardGroup>
    </div>
  )
})

function groupAgents(
  nodes: readonly GroupTreeNode[],
  rows: ReadonlyMap<string, TeamActivity>
) {
  const agents = new Map<string, TeamActivity["caller"]>()
  for (const node of nodes) {
    const row = node.value && rows.get(node.value.id)
    if (!row) continue
    if (row.caller.logo) agents.set(row.caller.name, row.caller)
    if (row.peer && row.peer.name !== "Team" && row.peer.name !== "You")
      agents.set(row.peer.name, row.peer)
  }
  return [...agents.values()]
}

/**
 * One row standing in for a run of same-action rows, e.g.
 * "Read file ×6 · a.ts, b.ts, c.ts, +3". Collapsed by default — the label
 * already says what the run touched — but every original row is still one
 * click away.
 */
function FoldedToolRun({
  signature,
  agents,
  details,
  count,
  forceOpenSeq,
  hasClaudeCommand,
  children,
}: {
  signature: string
  agents: TeamActivity["caller"][]
  details: readonly string[]
  count: number
  forceOpenSeq?: number
  hasClaudeCommand: boolean
  children: React.ReactNode
}) {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (forceOpenSeq) setOpen(true)
  }, [forceOpenSeq])
  const label = foldedRunLabel(signature, count, details)
  return (
    <div className="flex flex-col gap-px" data-folded-steps="">
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        aria-expanded={open}
        className="flex w-full cursor-pointer items-center gap-1.5 rounded-md px-1 py-1 text-left text-[11px] text-muted-foreground transition-colors duration-150 hover:bg-muted/40 hover:text-foreground"
      >
        {agents.length ? (
          <>
            <span className="shrink-0 font-medium text-foreground">
              {signature}
            </span>
            <span
              className="min-w-0 flex-1 truncate"
              title={agents.map((agent) => agent.name).join(", ")}
            >
              {agents.slice(0, 3).map((agent) => (
                <span
                  key={agent.name}
                  data-team-member=""
                  title={agent.name}
                  className="mr-2.5 inline-flex items-center gap-1 align-middle"
                >
                  {agent.logo && (
                    <span className="flex size-3.5">
                      <AnswerMark logo={agent.logo} />
                    </span>
                  )}
                  <span data-agent-name="">{agent.name}</span>
                </span>
              ))}
              {agents.length > 3 && `+${agents.length - 3}`}
            </span>
          </>
        ) : (
          <>
            <LayersIcon className="size-3.5 shrink-0" strokeWidth={1.75} />
            <span className="min-w-0 flex-1 truncate">
              {!open && hasClaudeCommand && <ClaudeCliBadge />}
              {label}
            </span>
          </>
        )}
        <span className="shrink-0 text-[10px] text-muted-foreground/60 tabular-nums">
          {agents.length ? `${count} steps` : count}
        </span>
        <ChevronDownIcon
          className={cn(
            "size-3.5 shrink-0 transition-transform duration-200",
            open && "rotate-180"
          )}
        />
      </button>
      {open ? (
        <div className="ml-[11px] flex flex-col gap-px border-l border-border/40 pl-2">
          {children}
        </div>
      ) : null}
    </div>
  )
}

type GroupTreeNode = ToolCallTreeNode<ToolCallData, ToolCallGroupWorkEntry>

function findFocusedSubagent(
  nodes: readonly GroupTreeNode[],
  target: SubagentFocusTarget,
  ancestors: string[] = []
): {
  readonly ancestors: string[]
  readonly toolId?: string
  readonly agentId?: string
} | null {
  for (const node of nodes) {
    if (node.kind === "tool" && node.value) {
      const tool = node.value as ToolCallData
      if (
        (target.toolId && tool.id === target.toolId) ||
        (target.agentId &&
          (tool.agentId === target.agentId || tool.taskId === target.agentId))
      ) {
        return {
          ancestors: [...ancestors, node.id],
          toolId: tool.id,
          agentId: tool.agentId ?? target.agentId,
        }
      }
    }
    if (node.kind === "work" && node.value) {
      const work = node.value as ToolCallGroupWorkEntry
      if (
        (target.toolId && work.parentToolId === target.toolId) ||
        (target.agentId &&
          (work.agentId === target.agentId || work.taskId === target.agentId))
      ) {
        return {
          ancestors: [...ancestors, node.id],
          toolId: work.parentToolId,
          agentId: work.agentId ?? work.taskId ?? target.agentId,
        }
      }
    }
    if (
      (node.kind === "agent" || node.kind === "task") &&
      target.agentId &&
      node.label === target.agentId
    ) {
      return {
        ancestors: [...ancestors, node.id],
        agentId: target.agentId,
      }
    }
    if (node.children.length > 0) {
      const nested = findFocusedSubagent(node.children, target, [
        ...ancestors,
        node.id,
      ])
      if (nested) return nested
    }
  }
  return null
}

function ToolTreeNodeRow({
  node,
  teamRows,
  collapsedNodeIds,
  focusedToolId,
  focusSeq,
  onToggle,
  defaultOpen,
  streaming,
  showGenericOutput,
  shellToolPartsExpanded,
  editToolPartsExpanded,
  showProviderBadge,
  workspaceRoot,
}: {
  node: GroupTreeNode
  teamRows: ReadonlyMap<string, TeamActivity>
  collapsedNodeIds: ReadonlySet<string>
  focusedToolId?: string
  focusSeq?: number
  onToggle: (nodeId: string) => void
  defaultOpen: boolean
  streaming: boolean
  showGenericOutput: boolean
  shellToolPartsExpanded: boolean
  editToolPartsExpanded: boolean
  showProviderBadge: boolean
  workspaceRoot?: string | null
}) {
  const hasChildren = node.children.length > 0
  const expanded = hasChildren && !collapsedNodeIds.has(node.id)
  const toolVal = node.kind === "tool" ? (node.value as ToolCallData) : null
  const workVal =
    node.kind === "work" ? (node.value as ToolCallGroupWorkEntry) : null
  const subagentToolId = toolVal?.id ?? workVal?.parentToolId
  const subagentAgentId =
    toolVal?.agentId ??
    workVal?.agentId ??
    workVal?.taskId ??
    (node.kind === "agent" || node.kind === "task" ? node.label : undefined)
  const toggle = hasChildren ? (
    <button
      type="button"
      className="mt-1 grid size-5 shrink-0 place-items-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
      aria-label={expanded ? "Collapse nested steps" : "Expand nested steps"}
      aria-expanded={expanded}
      onClick={() => onToggle(node.id)}
    >
      {expanded ? (
        <ChevronDownIcon className="size-3" />
      ) : (
        <ChevronRightIcon className="size-3" />
      )}
    </button>
  ) : null

  return (
    <div
      className="betterc0de-tool-row"
      data-step-kind={node.kind}
      data-subagent-tool-id={subagentToolId || undefined}
      data-subagent-agent-id={subagentAgentId || undefined}
    >
      <div className="flex min-w-0 items-start gap-0.5">
        {toggle}
        <div className="min-w-0 flex-1">
          {toolVal ? (
            <ToolCallItem
              tc={toolVal}
              teamRow={teamRows.get(toolVal.id)}
              defaultOpen={defaultOpen}
              forceOpenSeq={
                focusedToolId && toolVal.id === focusedToolId
                  ? focusSeq
                  : undefined
              }
              streaming={streaming}
              showGenericOutput={showGenericOutput}
              shellToolPartsExpanded={shellToolPartsExpanded}
              editToolPartsExpanded={editToolPartsExpanded}
              showProviderBadge={showProviderBadge}
              workspaceRoot={workspaceRoot}
            />
          ) : workVal ? (
            <WorkEntryRow
              entry={workVal}
              showProviderBadge={showProviderBadge}
            />
          ) : (
            <CorrelationNodeRow node={node} />
          )}
        </div>
      </div>
      {expanded ? (
        <div
          data-nested-steps=""
          className="ml-2.5 border-l border-border/40 pl-2"
        >
          {node.children.map((child) => (
            <ToolTreeNodeRow
              key={child.id}
              node={child}
              teamRows={teamRows}
              collapsedNodeIds={collapsedNodeIds}
              focusedToolId={focusedToolId}
              focusSeq={focusSeq}
              onToggle={onToggle}
              defaultOpen={defaultOpen}
              streaming={streaming}
              showGenericOutput={showGenericOutput}
              shellToolPartsExpanded={shellToolPartsExpanded}
              editToolPartsExpanded={editToolPartsExpanded}
              showProviderBadge={showProviderBadge}
              workspaceRoot={workspaceRoot}
            />
          ))}
        </div>
      ) : null}
    </div>
  )
}

function CorrelationNodeRow({ node }: { node: GroupTreeNode }) {
  const Icon =
    node.kind === "session"
      ? ServerIcon
      : node.kind === "agent"
        ? BrainIcon
        : WrenchIcon
  const prefix =
    node.kind === "session"
      ? "Session"
      : node.kind === "agent"
        ? "Agent"
        : "Task"
  return (
    <div
      data-step-parent=""
      className="flex min-w-0 items-center gap-2 rounded-md px-1.5 py-1 text-[11px] text-muted-foreground"
    >
      <Icon className="size-3.5 shrink-0 opacity-70" />
      <span className="shrink-0 font-medium text-foreground/80">{prefix}</span>
      <span className="min-w-0 truncate" title={node.label}>
        {node.label}
      </span>
      <span className="ml-auto shrink-0 text-[10px] text-muted-foreground/60 tabular-nums">
        {node.children.length} {node.children.length === 1 ? "step" : "steps"}
      </span>
    </div>
  )
}

function WorkEntryRow({
  entry,
  showProviderBadge,
}: {
  entry: ToolCallGroupWorkEntry
  showProviderBadge: boolean
}) {
  if (entry.tone === "error") {
    return (
      <ExecutionFailure
        title={
          showProviderBadge && entry.providerLabel
            ? `${entry.providerLabel} · ${entry.label}`
            : entry.label
        }
        message={entry.detail || "No further error details were supplied."}
        details={entry.diagnostics}
        context={entry.providerLabel}
      />
    )
  }
  const isCompletion =
    entry.kind === "task.completed" ||
    entry.kind.endsWith(".completed") ||
    entry.kind === "files.persisted"
  const Icon = isCompletion ? CircleCheckIcon : BrainIcon
  return (
    <div
      data-work-event={entry.kind}
      className="flex items-center gap-2 rounded-md px-1.5 py-1 text-[11px] text-muted-foreground"
    >
      <Icon
        className={cn(
          "size-3.5 shrink-0 opacity-70",
          isCompletion && "text-success opacity-100"
        )}
      />
      {showProviderBadge && entry.providerLabel && (
        <span
          title={entry.providerLabel}
          className="max-w-[120px] shrink-0 truncate rounded bg-muted px-1 py-px text-[9px] font-medium"
        >
          {entry.providerLabel}
        </span>
      )}
      <span className="min-w-0 wrap-anywhere">{entry.label}</span>
      {entry.detail && (
        <span className="min-w-0 text-[11px] wrap-anywhere text-muted-foreground">
          {entry.detail}
        </span>
      )}
    </div>
  )
}

/** Interleave tools and work entries chronologically; items without a
 * timestamp keep their insertion order (streaming tools have no startedAt). */
function mergeGroupItems(
  tools: ToolCallData[],
  work: ToolCallGroupWorkEntry[]
): GroupItem[] {
  const items: GroupItem[] = [
    ...tools.map((tool, i) => ({
      type: "tool" as const,
      sortKey: tool.startedAt ?? "",
      order: i,
      tool,
    })),
    ...work.map((entry, i) => ({
      type: "work" as const,
      sortKey: entry.createdAt,
      order: tools.length + i,
      work: entry,
    })),
  ]
  return items.sort((a, b) => {
    if (a.sortKey && b.sortKey && a.sortKey !== b.sortKey) {
      return a.sortKey.localeCompare(b.sortKey)
    }
    return a.order - b.order
  })
}

function buildGroupTree(items: GroupItem[]): GroupTreeNode[] {
  return buildToolCallTree<ToolCallData, ToolCallGroupWorkEntry>(
    items.map((item) =>
      item.type === "tool"
        ? {
            kind: "tool" as const,
            id: item.tool.id,
            sortKey: item.sortKey,
            order: item.order,
            correlation: correlationFor(item.tool),
            value: item.tool,
          }
        : {
            kind: "work" as const,
            id: item.work.id,
            sortKey: item.sortKey,
            order: item.order,
            correlation: correlationFor(item.work),
            label: item.work.label,
            workKind: item.work.kind,
            value: item.work,
          }
    )
  )
}

function correlationFor(item: ToolCallData | ToolCallGroupWorkEntry) {
  return {
    sessionId: item.sessionId,
    taskId: item.taskId,
    parentTaskId: item.parentTaskId,
    agentId: item.agentId,
    parentAgentId: item.parentAgentId,
    parentToolId: item.parentToolId,
  }
}

const COLLAPSED_TREE_STORAGE_PREFIX = "betterc0de:tool-tree:collapsed:"

function readCollapsedNodes(treeKey: string | undefined): Set<string> {
  if (!treeKey || typeof window === "undefined") return new Set()
  try {
    const parsed = JSON.parse(
      window.localStorage.getItem(
        `${COLLAPSED_TREE_STORAGE_PREFIX}${treeKey}`
      ) ?? "[]"
    )
    return Array.isArray(parsed)
      ? new Set(
          parsed.filter((value): value is string => typeof value === "string")
        )
      : new Set()
  } catch {
    return new Set()
  }
}

function writeCollapsedNodes(
  treeKey: string | undefined,
  collapsed: ReadonlySet<string>
): void {
  if (!treeKey || typeof window === "undefined") return
  try {
    window.localStorage.setItem(
      `${COLLAPSED_TREE_STORAGE_PREFIX}${treeKey}`,
      JSON.stringify([...collapsed].sort())
    )
  } catch {
    // Storage is optional (private browsing and quota failures are harmless).
  }
}

function groupStartedAtMs(
  tools: ToolCallData[],
  work: ToolCallGroupWorkEntry[]
): number | null {
  let min = Number.POSITIVE_INFINITY
  for (const tool of tools) {
    if (!tool.startedAt) continue
    const parsed = Date.parse(tool.startedAt)
    if (Number.isFinite(parsed)) min = Math.min(min, parsed)
  }
  for (const entry of work) {
    const parsed = Date.parse(entry.createdAt)
    if (Number.isFinite(parsed)) min = Math.min(min, parsed)
  }
  return min === Number.POSITIVE_INFINITY ? null : min
}

/** Wall-clock span of the turn's activity (first start → last completion),
 * falling back to the sum of per-tool durations when timestamps are absent. */
function groupDurationMs(
  tools: ToolCallData[],
  work: ToolCallGroupWorkEntry[]
): number | undefined {
  let min = Number.POSITIVE_INFINITY
  let max = Number.NEGATIVE_INFINITY
  let sum = 0
  let hasSum = false
  const push = (value: string | undefined) => {
    if (!value) return
    const parsed = Date.parse(value)
    if (!Number.isFinite(parsed)) return
    min = Math.min(min, parsed)
    max = Math.max(max, parsed)
  }
  for (const tool of tools) {
    push(tool.startedAt)
    push(tool.completedAt)
    if (typeof tool.durationMs === "number") {
      sum += tool.durationMs
      hasSum = true
    }
  }
  for (const entry of work) push(entry.createdAt)
  if (min !== Number.POSITIVE_INFINITY && max > min) return max - min
  return hasSum ? sum : undefined
}

/** One badge in the header when every step shares a provider; per-row badges
 * otherwise (mixed-provider swarm turns). */
function uniqueProviderLabel(
  tools: ToolCallData[],
  work: ToolCallGroupWorkEntry[]
): string | undefined {
  const labels = new Set<string>()
  for (const tool of tools) {
    if (tool.providerKind || tool.providerInstanceId) {
      labels.add(formatProviderActivityLabel(tool, "Tool"))
    }
  }
  for (const entry of work) {
    if (entry.providerLabel) labels.add(entry.providerLabel)
    else if (entry.providerKind || entry.providerInstanceId)
      labels.add(formatProviderActivityLabel(entry))
  }
  if (labels.size !== 1) return undefined
  return [...labels][0]
}

/**
 * What decides whether a row folds (its action label) and what it contributes
 * to the folded label (the file, pattern or command that distinguishes it).
 * Folding by action alone used to hide "npm test" behind "Ran command ×16";
 * now the label lists the distinct details, so the count hides nothing a
 * reader needs.
 */
function toolRowFoldKey(
  node: GroupTreeNode,
  streaming: boolean,
  descriptions: ReadonlyMap<string, ToolActivityDescription>
): {
  signature: string
  detail?: string
} {
  if (node.kind === "work") {
    // Three plugins each run a SessionStart hook, so every turn opens with
    // three identical "Hook started" rows. Same-label work rows fold like
    // tool rows do; a failure never folds away.
    const work = node.value as ToolCallGroupWorkEntry | undefined
    if (!work || work.tone === "error") return { signature: "" }
    const detail = work.detail?.trim()
    return detail
      ? { signature: work.label, detail }
      : { signature: work.label }
  }
  if (node.kind !== "tool") return { signature: "" }
  const tool = node.value as ToolCallData | undefined
  if (!tool) return { signature: "" }
  // Keep a failure and the current operation visible even in a long run.
  const state = toolStepState(tool)
  if (state === "failed" || (streaming && state === "pending"))
    return { signature: "" }
  const description = descriptions.get(tool.id)!
  const team = teamTool(tool.name)
  if (team?.group === "Sub Agents")
    return {
      signature: team.group,
      detail:
        team.key === "spawn_agent" && description.detail
          ? description.detail
          : team.label,
    }
  const detail = foldDetail(description)
  return detail
    ? { signature: description.summary, detail }
    : { signature: description.summary }
}

const FOLD_DETAIL_MAX_LENGTH = 40

function foldDetail(description: ToolActivityDescription): string | undefined {
  const raw = description.path
    ? lastPathSegment(description.path)
    : (description.pattern ?? description.command ?? description.detail)
  const trimmed = raw?.trim()
  if (!trimmed) return undefined
  return trimmed.length > FOLD_DETAIL_MAX_LENGTH
    ? `${trimmed.slice(0, FOLD_DETAIL_MAX_LENGTH - 1)}…`
    : trimmed
}

function lastPathSegment(value: string): string {
  const normalized = value.replace(/\\/g, "/").replace(/\/+$/, "")
  return normalized.split("/").pop() || normalized
}

function buildLiveLabel(presentation: ToolActivityDescription): string {
  const label = runningToolLabel(presentation)
  const detail = presentation.detail
    ?.trim()
    .replace(/^https?:\/\/(?:www\.)?/i, "")
  return detail ? `${label} · ${detail.slice(0, 48)}` : label
}
