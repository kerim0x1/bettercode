import { Fragment, useMemo, type ComponentProps } from "react"
import { teamActivity } from "@/lib/team-activity"
import { assistantParagraphSeparator } from "@betterc0de/schema"
import { AssistantResponse } from "./assistant-response"
import { ToolCallGroup, type ToolCallGroupWorkEntry } from "./tool-call-group"
import type { ToolCallData } from "./tool-call-item"

/** Activities retain richer results and file references. The transcript knows
 * the location of each call and whether a turn ended while it was running. */
export function recordedTurnTools(
  activities: ToolCallData[],
  saved: ToolCallData[] | undefined
): ToolCallData[] {
  if (!activities.length) return saved ?? []
  if (!saved?.length) return activities
  // The loaded activity page may start midway through this turn. Put any
  // missing calls before the next shared ID, even when timestamps tie. Only
  // newer snapshots carry positions and use the same IDs as the journal.
  const rows = new Map(activities.map((tool) => [tool.id, tool]))
  const before = new Map<string, ToolCallData[]>()
  let pending: ToolCallData[] = []
  for (const snapshot of saved) {
    const tool = rows.get(snapshot.id)
    if (!tool) {
      if (
        snapshot.assistantTextOffset !== undefined &&
        snapshot.name.toLowerCase() !== "exitplanmode"
      )
        pending.push(snapshot)
      continue
    }
    if (pending.length) {
      before.set(tool.id, pending)
      pending = []
    }
    if (!tool.completedAt && snapshot.completedAt) {
      rows.set(tool.id, { ...tool, ...snapshot })
      continue
    }
    // A terminal-only activity can be missing the start's arguments.
    const emptyInput =
      tool.input == null ||
      (typeof tool.input === "object" && Object.keys(tool.input).length === 0)
    rows.set(tool.id, {
      ...tool,
      input: emptyInput ? (snapshot.input ?? tool.input) : tool.input,
      assistantTextOffset:
        snapshot.assistantTextOffset ?? tool.assistantTextOffset,
    })
  }
  if (!before.size) return [...rows.values(), ...pending]
  const tools: ToolCallData[] = []
  for (const tool of rows.values()) {
    const missing = before.get(tool.id)
    if (missing) tools.push(...missing)
    tools.push(tool)
  }
  return tools.concat(pending)
}

type Section = {
  offset: number
  before: string
  tools: ToolCallData[]
  work: ToolCallGroupWorkEntry[]
}

/** Split at known paragraph boundaries only. A CLI may replace the whole
 * answer, invalidating a previously recorded position. Never cut a code fence
 * in half or detach a subagent from its task tree. */
export function layoutTurnTools(
  text: string,
  tools: ToolCallData[],
  work: ToolCallGroupWorkEntry[],
  allowSplit = true
): { sections: Section[]; remaining: string } {
  if (!tools.length && !work.length) return { sections: [], remaining: text }
  const fallback = () => ({
    sections: [{ offset: 0, before: "", tools, work }],
    remaining: text,
  })
  if (!allowSplit || !text || !tools.some((tool) => tool.assistantTextOffset))
    return fallback()
  const grouped = new Map<number, ToolCallData[]>()
  const linked =
    work.length > 0 ||
    tools.some(
      (tool) => tool.parentToolId || tool.parentAgentId || tool.parentTaskId
    )
  // Work items do not carry text positions. Keep their tree together at
  // the first tool, including parallel children that finish much later.
  const first = tools[0]?.assistantTextOffset ?? 0
  for (const tool of tools) {
    const offset = (linked ? first : tool.assistantTextOffset) ?? 0
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > text.length)
      return fallback()
    const existing = grouped.get(offset)
    if (existing) existing.push(tool)
    else grouped.set(offset, [tool])
  }
  let start = 0
  const sections: Section[] = []
  for (const [offset, group] of [...grouped].sort(([a], [b]) => a - b)) {
    if (
      offset > 0 &&
      offset < text.length &&
      assistantParagraphSeparator(
        text.slice(Math.max(0, offset - 4), offset),
        text.slice(offset, offset + 4)
      ) !== ""
    )
      return fallback()
    const before = text.slice(start, offset)
    if ((before.match(/^ {0,3}(?:`{3,}|~{3,})/gm)?.length ?? 0) % 2 === 1)
      return fallback()
    sections.push({ offset, before, tools: group, work })
    start = offset
  }
  return { sections, remaining: text.slice(start) }
}

type SequenceProps = Omit<
  ComponentProps<typeof ToolCallGroup>,
  "tools" | "work" | "teamRows"
> & {
  sections: Section[]
  response: Omit<ComponentProps<typeof AssistantResponse>, "children">
}

export function TurnToolSequence({
  sections,
  response,
  ...props
}: SequenceProps) {
  const { providerKind, modelId } = response
  const teamRows = useMemo(
    () =>
      teamActivity(
        sections.flatMap((section) => section.tools),
        { providerKind, modelId }
      ),
    [sections, providerKind, modelId]
  )
  return sections.map(({ offset, before, tools, work }) => (
    <Fragment key={offset}>
      {before.trim() && (
        <div data-chat-find-text="true" className="mb-2">
          <AssistantResponse {...response}>{before}</AssistantResponse>
        </div>
      )}
      <ToolCallGroup
        {...props}
        teamRows={teamRows}
        tools={tools}
        work={work}
        treeKey={
          props.treeKey && offset
            ? `${props.treeKey}:at:${offset}`
            : props.treeKey
        }
      />
    </Fragment>
  ))
}
