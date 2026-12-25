import {
  providerToolId,
  scopedToolActivityId,
} from "@betterc0de/schema/activity-tools"
import { isRecord } from "@betterc0de/schema"
import type { EventStore } from "../../persistence/eventStore"
import type {
  ThreadActivityProjection,
  ThreadActivityProjectionQuery,
} from "../../persistence/projections"
import type { ThreadService } from "../../services/threads"
import {
  decorateLegacyViewWithTruncation,
  JOURNAL_PAYLOAD_TRUNCATED_KEY,
  legacyViewOf,
} from "../runtime/journalEntry"
import { parsePersistedProviderRuntimeEvent } from "../runtime/ProviderRuntimeJournalReplayer"
import { projectProviderEventToThreadActivity } from "./index"
import { primaryToolActivityOutput, toolOutputByteSize } from "./output-bounds"

export interface ThreadActivityFullOutputDeps {
  readonly activities: Pick<ThreadActivityProjectionQuery, "findById">
  readonly events: Pick<EventStore, "readProviderRuntimeByStreamVersion">
  readonly messages: Pick<ThreadService, "listTurnToolOutputs">
}

/** How much of its end a copy must share with the cut output it stands for. */
const COPY_ENDING_CHARS = 64

export type ThreadActivityFullOutput =
  | {
      readonly status: "found"
      readonly activityId: string
      readonly output: unknown
      /** UTF-8 bytes of `output` (of its JSON when it is not a string). */
      readonly bytes: number
      /**
       * The journal itself had to bound the event (its 1 MiB row limit), so
       * this copy may be shorter than what the provider returned.
       */
      readonly truncated: boolean
    }
  /** No activity with this id in this thread. */
  | { readonly status: "not_found" }
  /** The activity is not a tool call, or the call has no output. */
  | { readonly status: "no_output" }
  /**
   * Only a cut copy is left: the journal no longer holds the event
   * (retention) or never did, and neither the row nor the message is whole.
   */
  | { readonly status: "not_retained" }

/**
 * The full output of a tool activity whose stored payload was bounded
 * (`output-bounds.ts`), read back from the provider runtime journal.
 *
 * An activity's `sequence` is the journal row's `stream_version` in the
 * thread's stream: ingestion journals each event under the sequence it then
 * projects with, and startup replay projects a row with its stream version.
 * The row is decoded and projected again exactly as ingestion did, only
 * without the bound, and the copy whose activity id matches is the one the
 * stored activity came from. Once journal retention (30 days, 50,000
 * projected events) has removed the event, a whole copy elsewhere in the
 * database answers (`readStoredFullOutput`).
 */
export function readThreadActivityFullOutput(
  deps: ThreadActivityFullOutputDeps,
  threadId: string,
  activityId: string
): ThreadActivityFullOutput {
  const activity = deps.activities.findById(threadId, activityId)
  if (!activity) return { status: "not_found" }
  if (!activity.kind.startsWith("tool.")) return { status: "no_output" }
  const sequence = activity.sequence
  if (
    typeof sequence !== "number" ||
    !Number.isSafeInteger(sequence) ||
    sequence <= 0
  ) {
    return readStoredFullOutput(deps, activity)
  }

  const rows = deps.events.readProviderRuntimeByStreamVersion(
    threadId,
    sequence
  )
  // Provider runtime stream versions are not unique (no index enforces it),
  // so the newest row that projects to this activity is the one it came from.
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index]!
    let projected
    let journalTruncated: boolean
    try {
      const parsed = parsePersistedProviderRuntimeEvent(row)
      let view = legacyViewOf(parsed.entry)
      if (!view) continue
      if (parsed.entry.shape === "canonical" && parsed.truncation) {
        view = decorateLegacyViewWithTruncation(view, parsed.truncation)
      }
      journalTruncated = parsed.truncation !== null
      projected = projectProviderEventToThreadActivity(
        view,
        row.stream_version,
        { boundToolOutput: false }
      )
    } catch {
      // An unreadable row is the replayer's problem; it holds no output here.
      continue
    }
    if (!projected) continue
    // Older databases stored the unscoped id. Verify the turn as well as
    // the id before reading a previous version's retained output.
    if (
      projected.activity_id !== activityId &&
      (projected.turn_id !== activity.turn_id ||
        projected.kind !== activity.kind ||
        projected.activity_id !==
          scopedToolActivityId(activityId, activity.kind, activity.turn_id))
    )
      continue
    const payload = isRecord(projected.payload) ? projected.payload : {}
    const primary = primaryToolActivityOutput(payload)
    if (!primary) return { status: "no_output" }
    return {
      status: "found",
      activityId,
      output: primary.value,
      bytes: toolOutputByteSize(primary.value),
      truncated: journalTruncated,
    }
  }
  return readStoredFullOutput(deps, activity)
}

/**
 * The output from the stored row when it was never cut (rows from before the
 * bound are only cut on their way out), else from the turn's message, which
 * keeps more of a single value than a row that shares its budget with the
 * call's input. A message cuts long values as well, so its copy counts only
 * with the recorded size and the ending of the original.
 */
function readStoredFullOutput(
  deps: ThreadActivityFullOutputDeps,
  activity: ThreadActivityProjection
): ThreadActivityFullOutput {
  const payload = isRecord(activity.payload) ? activity.payload : {}
  const stored = primaryToolActivityOutput(payload)
  if (!stored) return { status: "not_retained" }
  let output = stored.value
  if (payload.outputTruncated === true) {
    const toolId = providerToolId(payload)
    if (!toolId || !activity.turn_id) return { status: "not_retained" }
    const ending = outputText(stored.value).slice(-COPY_ENDING_CHARS)
    output = deps.messages
      .listTurnToolOutputs(activity.thread_id, activity.turn_id, toolId)
      .find(
        (copy) =>
          toolOutputByteSize(copy) === payload.outputBytes &&
          outputText(copy).endsWith(ending)
      )
    if (output === undefined) return { status: "not_retained" }
  }
  return {
    status: "found",
    activityId: activity.activity_id,
    output,
    bytes: toolOutputByteSize(output),
    truncated: payload[JOURNAL_PAYLOAD_TRUNCATED_KEY] === true,
  }
}

function outputText(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value)
}
