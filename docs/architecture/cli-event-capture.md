# CLI chat and tool capture

BetterC0de listens to events from the provider session that owns a chat. A
tool call can start before its arguments are complete. One call can produce
many output chunks, a replacement snapshot, and a final status. Some CLIs
only provide the result. The desktop and phone need to agree with the
saved conversation in all of those cases.

## Reference implementation

This comparison uses [T3 Code at 929ed17c8e08](https://github.com/pingdotgg/t3code/tree/929ed17c8e08d5407b5e2b6c0e9c415da0132ea3).
The [provider contracts](https://github.com/pingdotgg/t3code/blob/929ed17c8e08d5407b5e2b6c0e9c415da0132ea3/docs/internals/03_providers.md)
describe the ownership rules. The links below point to the implementation
reviewed for this change. BetterC0de has no runtime dependency on T3 Code.

| Concern | T3 Code | BetterC0de |
| --- | --- | --- |
| Provider processes | [Codex](https://github.com/pingdotgg/t3code/blob/929ed17c8e08d5407b5e2b6c0e9c415da0132ea3/apps/server/src/orchestration-v2/Adapters/CodexAdapterV2.ts) uses the app-server protocol. [Claude](https://github.com/pingdotgg/t3code/blob/929ed17c8e08d5407b5e2b6c0e9c415da0132ea3/apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts) consumes the agent SDK stream. | The provider instance creates the native adapter. Its session owns the subprocess, cancellation and pending requests. Codex uses JSON-RPC over stdio. Claude uses the SDK or its terminal adapter. ACP clients consume session notifications and terminal calls. |
| Event ownership | [ProviderEventIngestor](https://github.com/pingdotgg/t3code/blob/929ed17c8e08d5407b5e2b6c0e9c415da0132ea3/apps/server/src/orchestration-v2/ProviderEventIngestor.ts) distinguishes messages, turn items, output, requests, subagents and turn completion. | ProviderSessionRegistry and ProviderHub route canonical events. Child activity keeps the parent tool and agent references. The root owns the terminal signal. |
| Ordering | [TurnItemPositionStore](https://github.com/pingdotgg/t3code/blob/929ed17c8e08d5407b5e2b6c0e9c415da0132ea3/apps/server/src/orchestration-v2/TurnItemPositionStore.ts) tracks item positions. | A saved reply carries a text position for each tool. The desktop renders the group where the first observation arrived, even when the result came later. |
| Persistence | [EventSink](https://github.com/pingdotgg/t3code/blob/929ed17c8e08d5407b5e2b6c0e9c415da0132ea3/apps/server/src/orchestration-v2/EventSink.ts) commits ordered groups before publishing. [ThreadStream](https://github.com/pingdotgg/t3code/blob/929ed17c8e08d5407b5e2b6c0e9c415da0132ea3/apps/server/src/orchestration-v2/ThreadStream.ts) handles subscriptions and replay. | ProviderRuntimeIngestion journals structural events, snapshots text and projects SQLite activities. The WebSocket publishes the shared activity and runtime views. See [event persistence](event-persistence.md) for retention, timing and recovery. |

## Following a turn through BetterC0de

1. Start in [providerDriverInstances.ts](../../apps/backend/src/provider/runtime/providerDriverInstances.ts).
   Select the actual provider instance when inspecting a multi-account setup.
   A native thread ID has meaning within its owning session.
2. Follow the adapter. [CodexEventStream](../../apps/backend/src/provider/runtime/codex/translator/event-stream.ts)
   tracks the root and known children, merges terminal-only items and filters
   repeated starts and completions. [Claude tool blocks](../../apps/backend/src/provider/runtime/claude/claudeToolBlocks.ts)
   distinguish assistant text, tool use and result content.
   [ACP terminals](../../apps/backend/src/provider/runtime/acp/AcpToolTerminals.ts)
   associate output with the owning tool. The
   [compatibility adapter](../../apps/backend/src/provider/runtime/betterc0deCompat/BetterC0deCompatAdapter.ts)
   accepts both part updates and session events.
3. Check the [runtime schema](../../packages/schema/src/provider-runtime.ts)
   and [bridge](../../apps/backend/src/provider/runtime/legacyBridge.ts). Preserve
   arguments when only a completion carries them. Route command and patch
   streams by item ID. Unidentified terminal data must never become assistant
   prose. Use only text and summaries the provider exposes for display.
4. [Ingestion](../../apps/backend/src/provider/runtime/ProviderRuntimeIngestion.ts)
   maintains a single assistant message per host turn. Its projection sequence
   keeps replay from appending a saved prefix twice. A tool request pauses that
   turn. Its resolution continues the same message. Parallel calls with
   identical arguments keep distinct IDs. Activity IDs include the turn so
   reuse of a provider call ID in a later turn cannot overwrite the first.
   Full output lookup also understands older activity IDs. When the journal no
   longer holds the event, it answers from the stored activity or the turn's
   message if one of them has the output whole, otherwise with
   `activity_output_not_retained`. Detached tools
   can finish after the answer. Their results stay on the original turn.
   Repeated completion frames and stale text cannot finalize the next reply.
5. [The shared reducer](../../packages/schema/src/activity-tools.ts) handles
   live observations and activity reconstruction. Incremental output appends.
   Cumulative output replaces the prior preview. Progress updates are a
   separate label. A failed result can carry both stdout and an error. A late
   update must not reopen a finished tool.
6. On desktop, [the event bus](../../apps/ui/src/hooks/use-chat-event-bus.ts)
   applies the server's activity once and sends the runtime frame to the live
   chat without locally projecting it again. [Turn tool layout](../../apps/ui/src/components/chat/turn-tool-sequence.tsx)
   uses UTF-16 offsets into the original reply. Calls at one boundary share a
   disclosure. Linked work stays together. Old messages, plans and invalidated
   offsets keep their original text intact. The saved reply remains one
   message for copying, retry, search and restore.
7. On the [phone](../../apps/mobile/src/lib/runtime-events.ts), consume the
   matching activity and runtime channels. Keep the latest partial answer when
   a turn ends unexpectedly. A replay gap triggers a fresh snapshot through
   the existing connection recovery path.

On Windows, when closing an idle Codex metadata probe or a session after a
successful turn, the host closes stdin and waits up to four seconds for the
process and its pipes to close. This avoids racing short-lived helpers. Active
turns, child agents and outstanding requests keep their existing process-tree
cancellation path. A failed cleanup stays tracked.

## Tool approvals and delegated work

The chat's **Full access** selection sends `bypass`. An older saved permission
named `full-access` still means automatic edits. A Codex session receives the
current selection separately from its saved runtime mode, including when a
missing native thread has to be replaced.

A workspace rule can require the CLI to send tool requests through BetterC0de.
The host checks each call against the active chat mode, workspace trust and
matching rules. An unrelated rule leaves Full access in effect for the rest
of the turn. The host records automatic decisions in the canonical journal.
Only requests that need a response reach the chat and its notifications.
If delivery of an automatic approval fails while the request is still open,
the chat offers that request for manual review. Questions, plan reviews and
matching **Ask** rules remain interactive.

Codex sometimes identifies a file approval by item ID alone. The stream
matches that ID within the same native thread and turn, then checks every
path, including rename destinations. A scoped restriction still applies if
the target is missing. The transport acknowledgement of a completed reply
cannot generate a second decision.

Codex also uses MCP elicitation for tool consent. BetterC0de recognizes
single-use consent only for an active, app-managed server and an exact
match on the running tool, arguments and empty confirmation form. Ordinary
forms and third-party requests stay on the user-input path. A CLI using
its native never-ask policy may decline a form before the app receives it.

Codex child requests use the parent turn for chat delivery and retain the
child's own request and turn identifiers for the reply. A worker launched
from the Workbench takes its permission from the launching chat. The
[team coordinator](../../apps/backend/src/services/orchestrator/README.md)
limits new and queued workers to its active permission. For providers that
apply native permission changes on the next turn, stop an already running
turn before restarting it with a narrower preset.

## Public progress and terminal state

Codex public summaries can arrive in indexed fragments. Keep the indexes in
order, separate distinct points with a blank line and reconcile the final item
or turn snapshot. Claude can correct an earlier displayed block after another
has started. Rebuild that block in place and preserve adjacent blocks. For
ACP, honour the content audience and discard hidden or diagnostic content.
An empty final update can change the tool's status without erasing its output.

The renderer applies a replacement to the current turn. It keeps earlier
steps across a tool boundary and does not append an already displayed prefix
after a reconnect. The assistant message carries an optional `turnStatus`
through SQLite, history reads and thread copies. The terminal outcomes are
`completed`, `interrupted`, `cancelled` and `failed`. Older messages can
omit this field. A stopped turn keeps the partial answer and public steps
that were available before cancellation. Stop immediately closes the local
stream. The first matching server acknowledgement reconciles the original
message's status and timings by turn ID, even if another turn has started.

## Usage and elapsed time

The context gauge and a single reply measure different things.
[CodexTurnUsage](../../apps/backend/src/provider/runtime/codex/translator/turn-usage.ts)
starts with the first observed request in the current turn. Later increments
come from the cumulative counters. Replayed snapshots and child notifications
do not increase the parent total. Cached input and reasoning are already
included in Codex input and output, so the four usage buckets are disjoint.
Without a request breakdown a cumulative snapshot stays on the thread.
[Claude results](../../apps/backend/src/provider/runtime/claude/claudeResultUsage.ts)
already summarize the turn. Each reply retains its own provider and model,
including when a later turn uses a different provider. The desktop and
transcript use the provider's elapsed time if present. Ingestion uses event
times for public progress. It projects the final measurements onto the
outgoing terminal frame so replay and the saved message agree. If the
measured thinking time exceeds the total duration, the live client clears
its estimate and the saved reply omits that measurement. The usage
projection records reported USD amounts without inferring a price from a
model name or a subscription.

## Limits and checks

Only events exposed to the managed session are available. An arbitrary CLI
running elsewhere, a tool suppressed before the provider reports it, or a
provider that omits its arguments cannot be reconstructed from chat text.
The event bridge does not parse rendered terminal screens or collect private
model traces. Existing workspace permissions and conversation auto-save
settings apply. A live preview, a saved message and a journal entry have
different size limits. A saved message retains up to 128 tool calls and
bounds individual tool values at 64 KiB. Large results can be fetched from
the journal while retained, subject to its own limit.

Run from the repository root with the documented Node and npm versions.

```sh
npm run build:schema
npm run test:backend -- src/provider/runtime/ProviderRuntimeIngestion.cli.test.ts src/provider/activity-projection/full-output.test.ts
npm run test:backend -- src/provider/runtime/codex src/provider/runtime/claude src/provider/runtime/acp src/provider/runtime/betterc0deCompat
npm test -- src/lib/provider-events.test.ts src/components/chat/turn-tool-sequence.test.tsx
npm run test:mobile
```

The SQLite test closes and reopens a temporary database. It covers concurrent
calls, reused IDs, terminal-only replies, partial output and interruption.
The renderer tests compare live and reloaded ordering, collapsed tool details
and behavior across approvals. Use synthetic data when reproducing protocol
problems. Never commit raw provider logs, local prompts or credentials.
