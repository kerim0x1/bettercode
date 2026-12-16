# Experimental chat orchestration

Choose a main model from Claude Code, Codex, Grok CLI or Antigravity in the chat model picker. Open **Orchestration** beside permissions to select subagents. A Gemini 4 Neon chat on Antigravity can use **Claude**, **OpenAI** and **Grok** together. With Grok 4.6 as the main model, the menu offers Claude, OpenAI and Antigravity. Enabling orchestration also turns on the experimental feature in Settings. No team creation or preassigned roles are required. The selection belongs to the chat or to the unsent draft. Provider calls begin when the user sends a message.

For manual orchestration, changing the main provider immediately changes the visible worker choices. The same shared rule filters the composer indicator, outgoing request and backend catalog so a hidden main provider cannot remain an executable worker choice. If filtering leaves no selected workers, the next message uses ordinary chat; no other provider is enabled implicitly. Saved provider preferences remain intact for a later switch back.

The backend resolves the permitted native CLI model catalog for the current project, including exact account instance IDs and project restrictions. A missing custom selection fails explicitly. In manual mode the main model chooses whether to delegate, which model to use, each worker's name/role, and task boundaries. Multiple agents can use the same model. API-only adapters are excluded because this harness requires native CLI MCP support.

Each provider opens a supported-model list with independent model toggles and **All models**. New selections store exact provider/account/model triples, so enabling one account's Astra does not enable Sol or another account's Astra. “All models” selects the currently displayed models; models discovered later are not added silently. The backend filters its trusted catalog against this list before exposing `available_models` and admitting tasks. Missing or disallowed selections fail explicitly rather than selecting a replacement. Saved snapshots retain the model restriction across reloads and continuations. Older provider-only selections keep their previous all-model behavior until edited. The 128-model limit applies to the selected pool, not the complete provider catalog.

## Model-led delegation in Agent chat

With orchestration enabled, **Auto** gives the main model BetterC0de tools for direct desktop Agent turns. It reads the message and decides whether to delegate. No particular phrasing or count is required. For example, the model can handle `spawn mal 5 neon 4 gemini sub agents die hallo sagen` by looking up Gemini 4 Neon under Antigravity and assigning five independent greetings. It can also answer a question about delegation without creating any workers.

The desktop sends `orchestrationPrompt` to request tool access. It never sends a worker plan. The optional command hint in the composer can offer to enable orchestration, queue an explicit request or avoid comparing multiple coordinators. It has no authority to start work. The automatic grant excludes remote clients, worker messages, relays, generated plans and autonomous turns. It expires on turn completion, failed admission or backend restart.

Auto discovers native worker models on the first catalog or assignment tool call. It uses the coordinator's account for its own provider. To choose among multiple accounts of another provider, select the exact account and models in **Custom**. Missing providers do not block other available models. The coordinator gets the supported thinking options in `available_models` and may pass a requested option ID as `reasoningEffort`. A custom pool keeps its saved model restrictions and effort levels.

Only a worker tool call creates a child chat. Auto admits up to 64 assignments per turn, with four running at once and eight across the application. The chat shows actual assignments and retains the latest twenty tasks for follow-ups. A message without new assignments leaves the existing panel attached to its original request.

## Contracts and ownership

- `packages/schema/src/orchestrator.ts`: runtime-validated chat selection, sessions, jobs and shared context.
- `model-catalog.ts`: provider/account/model selection from the backend catalog and project policy.
- `service.ts`: scheduling, permissions, bounded history, cancellation and recovery. Configuration occurs under normal chat turn admission, so duplicate/rejected requests cannot reset a running team's budget. `dispatch` admits a turn; canonical provider events complete it.
- `mcp.ts`: loopback-only, HMAC-authenticated server `betterc0de_orchestrator`. Credentials belong to one thread and canonical workspace; they are never persisted. This is not an operating-system sandbox between processes running as the same user.
- `composer-orchestration.tsx` shows Auto, Custom or Off and the per-chat model selection in both composer layouts. Settings retains the global experimental kill switch.
- `orchestrator-team-status.tsx`: actual spawned agents, status, approval navigation, stop controls and shared context. UI lifetime does not own execution.

`available_models` returns exact model keys. `spawn_agent(modelKey, name, role, task, requestId)` assigns one task. After completion the same name and exact model account continue in the same child chat under that coordinator. A changed role description does not discard the conversation. Distinct names and concurrent tasks stay independent. Deleted, archived, relocated, busy and interrupted threads cannot be resumed by this path. Identical retries return the original job; conflicting retries fail. `task_status` and `wait_task` return bounded output; `cancel_task` stops one worker. Workers receive only `context_inbox`, `read_context` and `share_context`, without delegation. Every tool validates inputs and outputs with Zod. Old persisted teams and the `team_members` / `spawn_task` tools remain compatible, but the UI no longer creates fixed teams.

Workers use the ordinary chat dispatch pipeline. Workspace trust, explicit grants, provider policy, admission and checkpoints still apply. In Agent mode, an explicit **Full Access** selection (`bypass`) on the coordinator passes to workers assigned during that turn. Read-only and non-Agent turns stay read-only. Other presets, including the legacy `full` and `full-access` aliases, grant workers at most `ask-on-edit`. Roles, task descriptions and shared context cannot change permissions.

Lowering the coordinator's permission limits new and queued workers immediately. A worker still starting under a broader permission is rejected before provider dispatch. Raising the limit requires a new coordinator turn. Full Access requires a signed connection for the selected provider, account and model. A connection issued under a narrower preset cannot acquire that authority. Already dispatched jobs keep their own provider session. Finishing the coordinator turn or restarting the backend ends permission to create new Full Access jobs.

Only requests that need a response put a worker in `waiting`. The user can answer questions and review approvals in the worker chat. Automatic policy decisions do not pause a worker or clear another unanswered request.

Provider selection changes apply on the next message. When the orchestration MCP configuration changes, Codex, Grok CLI and Antigravity restart existing sessions with their resume cursor under provider admission. Unchanged sessions are reused. Claude resolves the MCP configuration per query. The selected main model remains changeable between turns. Finish or stop outstanding workers before beginning another orchestrated turn. Disabling orchestration stops workers and restores ordinary chat. The user can enable it again. The global setting revokes capabilities immediately and cancels workers asynchronously. Failed interruption retains occupied slots and a retryable error.

## Shared threads, plans and information

**Share context** grants a snapshot to the main model, a specific spawned agent, or the whole team. Legacy teams also support grants to a configured member's future tasks. Choose a thread, its latest saved proposed plan, or a note. Only the authenticated desktop owner can grant source threads, including explicit cross-project grants.

`context-sources.ts` copies at most 100 recent visible user/assistant messages into 12,000 characters, excluding reasoning, raw tool output, attachments and hidden handoffs. Missing/empty sources fail; truncation is reported. Snapshots are immutable copies, not subscriptions. Share again to capture updates.

`context.ts` authorizes delivery and forwarding. Agents read addressed items and their own notes, write bounded notes, and forward only items they can already read within this team. A grant to one agent does not grant another agent using the same model access. The main model cannot implicitly read worker-only grants. Agents cannot fetch arbitrary source thread IDs. Every tool call rechecks feature enablement, workspace trust, scope and task state. Worker access expires on completion or cancellation.

The UI shows provenance, recipient, truncation and fetch receipts. Fetching does not prove understanding. Sharing does not interrupt an active call, wake a completed worker or start a paid turn. The main model assigns follow-up work with a new task ID and the same worker name. Up to 64 context items are persisted; idempotent writes roll back in memory on persistence failure. Removal deletes a snapshot and its forwards, but cannot erase already fetched text from provider conversations. Polls return metadata, not context bodies or full worker output.

## Bounds and recovery

Each selected account/model has its own **Thinking** setting. **Auto** (an omitted or null `reasoningEffort`) uses the provider default; it does not disable thinking. Manual values must match the model's advertised `effort`, `reasoning` or `reasoningEffort` descriptor. Missing capabilities allow Auto only. The backend revalidates the selected level on each main turn and rejects stale values before replacing the session. Selections survive chat persistence and continuation. Workers receive both the common reasoning field and the descriptor's exact model-selection option, including for Grok ACP. The main model can see the fixed level in `available_models` but cannot change it through `spawn_agent`.

Manual chat orchestration permits up to 128 available models, two concurrent workers per chat, eight active workers globally, and twelve newly spawned tasks per main turn. It retains up to twenty previous jobs plus the current turn's jobs. Legacy teams retain their saved concurrency and lifetime task limits. There are at most 24 cached sessions, a 15-minute worker timeout and 24,000 output characters per task. These limits are not a monetary spending cap.

Snapshots use the indexed reserved activity ID `orchestrator:<threadId>`. Restart marks unfinished work `interrupted` without replaying model calls. Deletion, retention, worktree teardown and shutdown stop dependent work first.

Workers share the project. The main model is instructed to assign disjoint files, supply context, collect results and review combined changes. There is no file-level write isolation or automatic Git merge; provider-native agent tools remain available. Real CLI availability and the model's decision to delegate require an account-backed end-to-end run. Deterministic tests cover scheduling, scoped MCP calls, context access and native adapter start/resume configuration without paid model calls.

Run `npm test -w @betterc0de/backend -- src/services/orchestrator`. Provider bridge tests additionally cover Claude SDK options, Codex start/resume overrides, Grok and Antigravity ACP scoping and ProviderHub capability refresh.
