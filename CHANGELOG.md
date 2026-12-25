# Changelog

All notable changes to BetterC0de are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

A `v<version>` tag can only be released when this file has a `## [<version>]` section. The release workflow publishes that section as the GitHub release notes, and the pre-push hook refuses the tag without it.

## [Unreleased]

## [0.1.0-beta.14] - 2026-12-25

### Highlights

- **Long chats open sooner.** The newest activities appear first, and the rest follows in the background.
- **Undo is safer.** Undoing the first turn keeps what you edited afterwards, and a failed file snapshot no longer stops every chat.
- **Answers reach the agent.** Question cards and forms from Cursor, Codex and MCP servers pass on what you picked or typed.
- **Paste works in the browser preview,** along with copy, cut, undo and Select all.
- **Paired devices load long chats faster,** because the data is sent compressed.
- **The Marketplace offers only MCP servers that their vendor publishes.**

### Security

- **The Marketplace only offers MCP servers their vendor publishes.** Ten entries started npm packages that do not exist, whose names anyone could have taken, and the GitHub entry an archived package without security fixes. Context7 and Notion now use the vendors' packages; the other entries are gone. Servers you installed from the old entries stay in your list: remove those that never started.

### Fixed

- Opening or leaving a chat with many agents no longer draws every agent row in the sidebar again.

- On a busy Windows PC, the app is more likely to find and end processes that a crash left behind.

- **Cursor receives the answer you picked.** Questions from Cursor were asked a second time as an approval, and approving it chose the first option. A typed answer now reaches the model too, and dismissing a question tells Cursor it was cancelled.

- **Forms from MCP servers work in Codex.** Titled choices, yes/no fields, numbers and lists were sent back as plain text, which a server that checks its form refused. Lists and yes/no fields now also show their choices.

- **Two Cursor accounts work side by side.** A second account was shown as broken and without models whenever both were checked at the same time.

- **Codex shows “Context compacted” again.** Current Codex versions report it in a new form that the chat ignored.

- **Provider event traces hide more credentials.** The optional trace now removes GitHub and Google keys, passwords in URLs and `password=` or `token=` values, like the app log, and no longer leaves out repeated parts of an event.

- **Outdated approval and question cards close.** A card left over from a restart or a stopped turn came back after every answer.

- **Closing a question lets the agent continue.** The X on a question card from Codex, Cursor or Claude only hid it, and the turn kept waiting. The agent is now told that there is no answer.

- **Opening the plugin marketplace no longer freezes the app for a moment.**

- **An interrupted plugin update no longer lists a plugin twice or loses it.** Leftover folders are cleaned up at the next start, and a plugin whose only copy is the backup comes back.

- **Files the agent edits again after you accepted them come back for review.** They stayed hidden for the rest of the turn.

- **One unsuitable MCP server no longer stops the import from Claude and Codex.** It is named with the reason; all other servers, skills and agents are imported.

- **The microphone settings open on pages without https.** They crashed there and now say what is missing. Plugging in a device no longer turns the microphone on for a moment.

- **The folder picker opens on the window you used.** With several windows it always opened on the first one.

- **HTML previews load files from a `vendor` folder.** Styles and scripts there were refused; `node_modules` and hidden files still are.

- **A newly installed, moved or removed CLI is noticed without restarting the app.**

- **CLIs started by the app use your own configuration folders, proxy and certificates.** With `CLAUDE_CONFIG_DIR` or `CODEX_HOME` set, plugins were changed in one folder and listed from another.

- **Codex agents keep their instructions on import.** Instructions, names and descriptions written with single quotes or on one line were dropped.

- **Claude settings no longer show up as broken MCP servers.** Account, project and hook entries of the Claude configuration were listed as servers that could not be imported.

- **MCP servers can be edited again after one changed from a web address to a command.** Leftover HTTP headers made every later change to the list fail.

- **MCP commands on Windows keep their file extension.** A server set up as `npx.cmd` was not found, and a bare name could resolve to a shell script Windows cannot run.

- **MCP servers and plugins from Codex are read completely.** Server arguments written over several lines and section headers followed by a comment were skipped or misread, and switching such a plugin on or off could write a second section that Codex refuses.

- **Code blocks and tool output always show their own text.** A file read again after a small change, or the new side of a diff, could show the older text when length, start and end were the same.

- **Copy, paste, cut, undo and Select all work in the browser preview.** The preview took these keys from every page, so a password could not be pasted into a login field.

- **Faster file list for code search.** The `file_map` tool answers in about half the time in a project with 3,000 files.

- **Faster chats on the phone and in the browser.** Paired devices receive long chats, diffs and the web app compressed, which cuts the download of a long chat to a small part of its size. The desktop window is unchanged.

- **More installed CLIs and logins are recognized.** Setup, settings and image generation find Claude Code from its own Windows installer, a Codex login in the macOS keychain, and logins in a folder set with `CODEX_HOME` or `CLAUDE_CONFIG_DIR`.

- **Plugin switches work on macOS and Linux.** `BETTERC0DE_PURE`, `BETTERC0DE_DISABLE_DEFAULT_PLUGINS` and `BETTERC0DE_PLUGIN_META_FILE` were shown as active but had no effect there.

- **CLIs installed with volta, mise or snap** show their real version on macOS and Linux, and image generation works with such a Codex.

- **A failed file snapshot no longer stops every chat.** If Git can't save the files at the end of a turn, for example because the chat's folder was deleted, the answer is kept, the chat says that this turn has no restore point, and all chats go on. Before, the backend stopped and ended every running chat. Undo refuses to go back to such a turn instead of restoring the files of another one.

- **Undoing the first turn keeps later edits.** After an undo of a chat's first turn, the next message takes a new snapshot of the files. Before, the next undo overwrote what you had edited in between, and a chat that moved to a worktree refused every message.

- **Undo works after a late turn start.** When an agent reported the start of a turn after **Stop** had ended it, the next undo in that chat could fail halfway.

- **Shell output with one very long line.** A command whose first output line is longer than the output limit now returns the start of that line instead of nothing.

- Cancelling the download of one speech model no longer stops the download of another.

- Dictation on this device no longer ends with an error, and loses your sentence, when you speak again after five minutes of silence.

- Remote Access closes a file of the web app again when a device asks only for its headers or disconnects before the download starts.

- **Show full output** on a tool step in an older chat also works after its event record has expired, as long as the chat itself still holds the whole output.

- **Agents and providers.**
  - The models of Claude API, OpenAI and Grok stay in the model picker while the provider cannot be reached or a key waits out a rate limit.
  - On macOS and Linux, a file that BetterC0de saves keeps its permissions, for example group write access.
  - When Claude declines a request over the API, the chat says so instead of showing an empty reply.
  - OpenAI-compatible models that support neither a reasoning setting nor tools now answer. The request was repeated without only one of the two.
  - On API providers, plain settings of an MCP server such as `DEBUG=1` or `NODE_ENV=production` are no longer cut out of its tool results. Credentials stay hidden.
  - Claude API replies keep the thinking of every step of a turn, not only that of the last one.
  - The context display of Claude API and OpenAI-compatible chats shows the size of the last request. It added up every request of a turn, so a turn with several tool calls looked far too full.
  - On API providers, Read, Write and Edit say why they failed (file not found, too large, not a regular file, not UTF-8), and a file change that finished just before Stop or a time limit is no longer reported as failed.
  - On API providers, the Edit tool now works on several lines at once in files with Windows line endings, and keeps those endings.
  - The next message after Stop tells the provider that the previous turn was interrupted and includes available partial context. This also works when the next message changes the task or switches provider.
  - Claude API, OpenAI, OpenRouter, Grok API and LM Studio accept an approval or Stop as soon as a tool prompt appears. The legacy Claude SDK path releases pending approvals before waiting for the SDK to stop. Direct API dispatches report timeouts at the deadline and hold the workspace lease until the adapter has stopped.
  - Stop on BetterC0de compatibility prevents a prompt that has yet to be sent and waits for a submitted prompt before aborting it on the server. A remote session stays tracked if its active turn could not be aborted.
  - After agents woke each other's chats several times, your own message in one of them can send to other chats right away again. The limit against endless loops used to stay for 15 minutes, and a wake refused because the chat was busy counted too.
  - Late provider approvals and Codex completion events stay with their original turn. Chat sends reach a healthy instance when the first instance is quarantined, and Stop works on live sessions without reopening saved ones.
  - Worktree reset and removal require confirmed provider cleanup. Approval replies stay with the session that asked, and Cursor and Grok become available again after a delayed stop is confirmed. Sending in one chat reads session bindings for that chat only.
  - Agents that read another chat see the right provider when that chat uses a CLI instance with its own name.
  - A turn with a very large amount of tool output no longer makes the agent forget the chat. When its history is handed to a new session or an API provider, the oldest tool output is shortened first, and the request, the answers and the latest tool calls stay.
  - A chat on the Claude API keeps working after Claude wrote a file of more than 10,000 characters. Every later message in that chat was refused before.
  - A chat whose latest answers used very many tools (more than 128 in one answer, or about 300 in total) no longer refuses the next message on desktop.
  - Slow Codex startup has its own deadline and closes the agent process if startup times out. A slow session configuration check no longer blocks other providers, and concurrent retries of a chat message share the same hook run.
  - On the Claude API and OpenAI-compatible providers, a Write or Edit cut off by the output limit is never run, so it can no longer empty a file. Tool turns get a larger output allowance.
  - Stopping a chat on an API-key provider while a slow command runs no longer blocks every chat of that provider until the app restarts. New messages work again once the command has ended.
  - Agents that search your chats now find words with a capital umlaut, branch names, and older matches that newer messages used to hide. Searching for common words or within one project is much faster.
  - Active agent turns are no longer cut off after 30 minutes (10 minutes for direct API turns); only a stretch without any activity ends a turn, and waiting for your approval or answer doesn't count. Approvals and questions no longer resolve or deny on their own after 5 minutes for Claude Code, API, Cursor or Grok agents. `BETTERC0DE_PROVIDER_TURN_TIMEOUT_MS`, `BETTERC0DE_PROVIDER_TURN_MAX_DURATION_MS` and `BETTERC0DE_PROVIDER_MAX_IDLE_SESSIONS` tune the limits.
  - An Autonomous Work run with several tasks no longer ends when a reply says that one of them is completed, or that not all of them are.
  - When an agent asks another chat, the answer sent back now reaches that agent too, with its next turn. Before, only you could see it in the chat.
  - **Stop swarm** stops the agents' running turns; before, only the badges changed and the agents worked on. A swarm that is stopped or paused while its worktrees are created no longer starts anyway.
  - Resuming a paused swarm no longer reports agents that are still working as failed, and answers that arrive during the pause count. Resume works after a restart, and a run ends when its last agent fails.
  - A single 429 or 529 from an API key is retried with backoff before the turn fails. A rate-limited key is set aside for at most 5 minutes, and **Retry now** in the key settings clears the wait.
  - With several accounts of one provider, a chat that waits for a usage limit resumes when its own account resets, not another one.
  - A chat that starts while all API keys wait after a rate limit now names that limit and its end, so it can resume by itself like the chat that ran into the limit.
  - Claude Code installed through npm on Windows works again: turns no longer fail with `EINVAL` while the provider status looks healthy.
  - An Autonomous Work run pauses when the provider's usage or rate limit ends one of its turns, instead of sending its remaining follow-ups into the limit. Resume it after the reset.
  - An agent that writes to another chat, stops waiting and tries again no longer starts a second turn there.
  - Image attachments reach Claude Code and Grok or Cursor agents that accept images; other attachments show a notice instead of being dropped silently.
  - A provider plugin that offers a model of the same name no longer takes over Codex or Cursor chats. **Stop** did not reach the plugin there.
  - **Stop** works reliably on Grok and Cursor and right after sending on Codex, and one very large protocol message no longer ends a Codex, Grok or Cursor session.
  - A note that an agent in another chat left stays unread when the message that would deliver it cannot start, and goes out with the next one.
  - After **Edit and resend** or a revert, Cursor, Grok and Antigravity no longer remember the messages you removed. The next message starts a new session with the chat as it is now.
  - Stopping a BetterC0de compatibility chat whose local server hangs takes about a second and no longer ends the other chats of that provider.
  - Dismissing a question from Claude Code tells it so. It used to be told that you had answered, and went on without an answer.
  - An approval or question from Claude Code closes when Claude Code withdraws it, for example because a hook decided it, instead of staying open until the turn ends.
  - **Edit and resend** and a revert in a BetterC0de compatibility chat remove the whole turn from the agent's memory. Only the last step of a turn with tool calls was removed.
  - Agent CLIs keep your non-secret environment (SSH agent, locale, proxy and Windows system variables) while credentials of other tools are removed. On Windows the agent's Bash tool uses Git Bash when it is installed and rejects multi-line commands under `cmd.exe` instead of running only the first line. Stop and timeouts end the whole process tree.
  - When a turn in another chat fails or is stopped, the agent waiting for its answer learns so at once instead of being told that it is still working.
  - On macOS, apps launched from Finder or the Dock find tools installed with Homebrew, nvm or volta.
  - Names with accents or other special characters no longer break now and then in what the app reads from Claude Code, Cursor and Antigravity, such as connector names.
  - Claude Terminal finds its transcript on Windows and for project paths with special characters, and trims history so the command line stays within OS limits.
  - “On message send” hooks no longer run for a message that is refused because its chat is still busy. A queued message ran them again on every try.
  - On macOS and Linux, a Codex, Claude Code or Grok CLI installed with bun is updated with bun. Before, the update installed a second copy with npm and the old version stayed in use.
  - A provider works again by itself when its old process needed longer to stop after a settings change. Before, it could refuse messages until BetterC0de was restarted.
  - Updating a CLI while a chat is running no longer reports a failed update when the new version was installed. It is used once running chats have stopped. An update that changed nothing no longer shows an endless spinner.
  - A long Codex plan keeps its beginning. When the turn ended, a plan streamed in more than 1,000 parts was replaced by its last part.
  - Long answers stay complete when many chats or sub-agents with large tool results run at the same time. Before, the rest of the oldest answer could be missing after a reload.
  - Tools of your own MCP servers show their name, such as "Create task" or "Merge pull request". Many were labelled "Subagent", "Read file" or "Changed files" because of letters inside the name.
  - Idle agent processes are released after 10 minutes, with at most 4 kept warm per provider instance. The provider status warns about an outdated Codex CLI.

- **App lifecycle.**
  - `/format` writes exactly what the project's Prettier prints, also for `package.json`, files with their own rules and ignored files. It leaves an already formatted file untouched and says when the workspace has to be trusted first.
  - A project can turn off a formatter or language server that the global config enables, and an entry in the project config no longer resets the other global ones.
  - Editing a message that was sent into a running turn no longer deletes the request before it when **Revert files too** is chosen. That option is now unavailable where it would remove earlier messages.
  - A saved command output that another program holds open no longer makes commands and hooks fail with a permission error until the app restarts.
  - The backend restarts itself after a crash; after repeated crashes a banner offers **Restart backend**. A crashed window reloads, and a hung window offers **Wait** or **Reload** instead of a blocking error box.
  - Closing the window while the app starts no longer shows a failure dialog, and launching again while the app shuts down relaunches it.
  - On Windows, a CLI check, Git command or formatter that hangs is ended in one step instead of two. A CLI check that Windows could not end that way is now killed directly.
  - On Windows, an agent whose processes end by themselves while it is being stopped no longer counts as still running, which blocked Codex, ACP agents and generated titles until a restart.
  - Terminals and dev servers a window started end when that window crashes, reloads or closes, and windows reconnect to the backend right after the computer wakes from sleep.
  - The first window appears sooner: plugin loading, the settings key and CLI scans no longer block it, and the CLI scanner no longer reads files synchronously on the main thread.
  - Plugins load after the window appears. A plugin that throws from a timer or listener is disabled instead of quitting the app, and plugin calls time out after 120 seconds.
  - The application log and bug reports show the backend's own level for each line. Every line used to be marked as an error.
  - Long unbroken text in the log, such as a hash or encoded data, no longer holds up the desktop app while it is checked for secrets.
  - In development (`npm run dev`), a rebuilt shared schema package restarts the backend too, so a new setting is no longer rejected as invalid until the whole app is restarted.

- **Chats, memory and performance.**
  - Opening a chat no longer downloads every diff and inline attachment; diffs load when expanded and attachments when shown. Very large tool output keeps its first and last part with the original size, and **Show full output** loads the rest while the backend still keeps it.
  - The cards for reading, searching and listing chats say that they are still reading, or that the result is not available, instead of showing an empty result.
  - Messages without a readable time show no time instead of "Invalid Date", and 999,999 tokens read 1m instead of 1000k.
  - The error report you can copy contains the stack trace of errors that BetterC0de handled itself.
  - Pictures in a chat stay downloadable after the agent changes their file, and also when many are open. On Linux, two pictures whose names differ only in case are no longer mixed up.
  - An image in an answer that can't be loaded shows **Image unavailable** with **Retry** instead of a broken picture.
  - After you open a subagent from the sidebar, the chat scrolls to it once. Every later tool event opened its group and scrolled back again.
  - A Codex subagent, or a Claude agent started in the background, shows **Working** until its task ends. It showed Done right after the launch.
  - Clicking a PDF, text or other non-image attachment of a sent message downloads it. The desktop app did nothing before.
  - **Retry** and **Edit and resend** on older messages use the current model list. After the list had loaded or changed, they could say that it was still loading, and an edit could rewind the chat without sending.
  - Long chats offer **Show earlier messages** and load older history while you scroll up, so messages before the last turns can be read again and chats over 1,000 messages show their full history. Opening a chat reads the newest 100 messages.
  - Deleting a chat right after sending several messages no longer brings it back with the last one.
  - A message sent during a reconnect refresh no longer disappears.
  - A chat keeps its title when you send a message after its history failed to load.
  - Queued messages survive when two windows are open. One window could overwrite the drafts queued in the other, and still offered drafts that the other had already sent.
  - **Autonomous Work runs in the backend.** A run keeps going after a window reload or with no window open, comes back paused after a backend restart, and its controls and state are shared across windows and paired devices with full access. Resume sends the next turn as soon as the chat is idle. A run needs conversation auto-save and a provider BetterC0de runs itself, and it can't start while a goal is active in the same chat (or the other way round). Follow-up turns use the model chosen at start or resume.
  - A message relayed from a chat with `]` in its title shows its card and title instead of the raw header line.
  - A chat's permission level, model selection and orchestration are stored with the chat in the backend, so they survive restarts, appear on other devices and update other open windows right away. The remote web UI's turns now include your skills, MCP servers, subagents and rules, prepared by the backend exactly like desktop turns.
  - Quitting the app no longer changes which session of a chat counts as the latest. In a chat that used two providers, approvals and checkpoints after a restart could refer to the one used earlier.
  - **Goal** in the composer's add menu keeps the first word of a draft such as “Edit the README” or “Set the timeout”.
  - Phone plan approvals show the plan text, also when it arrives after the card opened.
  - The phone uses much less data: after a reply it loads only the newest messages of the open chat instead of every message and tool step of whichever chat finished.
  - The phone app says so when the desktop stops answering halfway through a download, instead of showing an empty list or “Invalid backend response”.
  - A forked chat keeps which provider wrote each reply and the note on a shortened one, also after a restart.
  - A chat no longer gets a piece of JSON as its title when the model's answer is cut off.
  - A chat on the phone opens at its newest message, and you can scroll up and read while the agent writes.
  - Tool durations on the phone read like the desktop's: "2m" instead of "1m 60s", and hours for long ones.
  - The phone's file viewer stays at the same line when you come back from the editor.
  - A file that changed on the desktop while you edited it on the phone no longer freezes the editor when it has thousands of lines.
  - On the phone, a failed pairing attempt keeps the link you typed instead of putting an older one back, and a scanned code pairs once.
  - Expanded file changes on the phone show blank lines and say how many lines they leave out.
  - With two open approvals in a chat, answering the second on the phone no longer makes the first one's buttons active again.
  - Code blocks inside numbered steps and empty lines in quotes read correctly in the phone's chat.
  - Renaming a new chat on the phone keeps what you typed when the chat gets its automatic title meanwhile.
  - The phone's file list no longer jumps back to an older search or folder when that answer arrives late.
  - On the phone, leaving the terminal while it opens and coming back shows that same terminal instead of starting a second one.
  - On a slow connection the phone no longer drops a finished reply, or a chat you just created, when an older answer from the desktop arrives late.
  - Opening a chat on the phone selects the model of its last reply again. A message sent from there ran on the provider's first model.
  - Desktop and phone derive open approvals and questions from one shared rule. A question or plan approval closed by a resolution of another kind (for example a question the provider cancelled) no longer stays open on the desktop, a question request without questions offers a free-text answer on both, and the phone lists requests in the desktop's order.
  - A chat whose tool history failed to load reads it again the next time you open it.
  - Answering an agent's questions in the panel above the composer works in chats that run in a Git worktree. Every answer was refused there.
  - When answers to an agent's questions can't be sent, the panel says why and keeps them for another try. Before, they were lost and the chat stayed on “Working”.
  - An agent's questions no longer come back after you answered them in the panel or in the composer.
  - Memory stays bounded: the least recently used chats free their messages and activity, checkpoints, closed editor tabs, terminal output and canvas logs are capped, closed tabs release their Monaco models, off-screen canvas previews pause, and the right-panel browser releases its page after 5 minutes hidden.
  - A new install returns the space of deleted chats to the disk when `BETTERC0DE_VACUUM_INTERVAL_MS` is set. The setting had no effect before; existing databases stay as they are.
  - Streaming no longer re-renders the composer, sidebars, title bar or right panel, and providers are polled once per window instead of once per pane.
  - The running time of a chat counts from the start of its current turn. Rows shown later could count from an earlier turn or from zero.
  - `/undo` no longer downloads every diff of the thread, and Git status no longer blocks the backend with synchronous `git config` calls.
  - A checkpoint restore that is refused because a file Git ignores is in the way no longer locks the chat and the project. The message names the file.
  - Changed SQL and Lua comment lines and other lines that start with `--` or `++` count in the change map, `/diff` and the exported statistics.
  - Rules, skills, MCP servers and hooks are kept in one place owned by the backend, with locked, atomic saves; older values from `settings.json` are moved there automatically without losing anything. A custom data folder no longer loses hooks, skills or rules, the prompt names exactly the MCP servers a turn attaches, and Settings → Hooks shows the last run of message hooks again. A paired browser on a full session shows your global rules read-only in Settings → Rules; read-only sessions are told why they're hidden.
  - One rule file with a long list of file patterns no longer switches off all rules of the project, including `AGENTS.md`.
  - Settings → Skills → **Sync from CLI** no longer erases your MCP servers or imported Claude plugins, and no longer counts project skills it doesn't import; onboarding import adds to the existing list.
  - Chats imported from Claude Code keep the output of every tool the agent ran at the same time, not only of the last one.
  - **Install** in the onboarding's Marketplace step installs the entry. It only showed a check mark before. The step lists only entries it can install.
  - When the import at the end of the onboarding fails, BetterC0de says so and names Sync from CLI as the way to try again. Before, the failure was hidden.
  - **Reject** in the review bar now restores a file to its state before the turn, using the turn's Git checkpoint; it appears once the turn has finished. Before, it wrote the edited content back and reported success. Outside Git repositories Reject is no longer offered.
  - Typing a `/` command or `@` mention, console output and opening dialogs no longer re-render the whole window.
  - The copy, retry and revert actions under an answer are always visible instead of appearing only on hover, and they and the turn duration use the full muted text contrast.

- Agent CLIs and dev servers that could not be ended in time when the app closed are ended at the next start.

- The context display goes down right after a compaction. It kept the old value until the next answer had finished.

- The usage page no longer shows a Codex limit as 0 % used when Codex did not say how much is used.

- The usage page names the real reason when Codex's token split does not cover every token: session logs that are missing, unreadable or too large to unpack.

- The usage page reads Claude Code's and Codex's data from the folders named by `CLAUDE_CONFIG_DIR` and `CODEX_HOME`, like chats and the import do. It showed no usage when they were set.

- Forked Claude chats no longer count twice on the usage page. A fork starts with a copy of the earlier replies, and both files were added up. The page reads the transcripts anew once after the update.

- A second Grok CLI instance can send messages. Every request to it was refused with “Unknown provider kind: grok-cli”.

- You can write into the chat of a finished sub-agent. The message used to fail with “This worker task was cancelled before dispatch.” until the app was restarted.

- A sub-agent that could not be stopped still shows that it waits for your answer, and its 15-minute limit applies again.

- **Regular expressions in the Editor search.** Open files are searched in the background, so a pattern that never finishes no longer freezes the window; it stops after 3 seconds with a message.

- **The file tree stays still while an agent works.** Background refreshes redraw it only when files were added, removed or renamed, and open folders no longer flash “Loading folder…” above their files.

- **Large chat lists appear sooner in a remote browser.** The list loads up to 1,000 chats per request instead of 200, so 3,000 chats need 3 round trips instead of 16.

- **The phone shows every waiting approval after a lost connection.** On reconnect it reads the chat list first, so an approval of a turn that started meanwhile appears, also in chats you never opened there, and one answered on the desktop disappears even while many chats run.

- **Long chats open sooner.** A chat shows with its newest 200 activities plus every open approval, question, plan, sub-agent and tool call; the full text of older tool calls follows in the background. A chat with 1,000 large tool results shows after about 3 MB instead of 13 MB.

- An open image tab such as an SVG no longer hides that file from the editor search and from Find references.

- Changing the name or another field of an MCP server no longer breaks its arguments. Empty arguments and arguments with quotes, such as JSON, were rewritten on every save.

- Commands such as `/security-review`, `/plan-feature` or `/build-android` run again. They were read as `/security`, `/plan` and `/build`, which changed the chat's mode and sent only the rest of the name or nothing.

- Go to symbol, the outline and the breadcrumbs no longer list function calls as methods, and opening `file#symbol` goes to the definition instead of an earlier call.

- After renaming or moving an open file or its folder on Windows, clicking it in the Explorer returns to its tab. A second tab with its own copy opened before, and saving one could overwrite the other.

- **Commit, push & PR** no longer commits files you left out when the push is tried again. After a failed push the next attempt, also in a reopened dialog, only pushes the finished commit and says how many changed files stay uncommitted.

- **Files that are not UTF-8 keep their characters.** Saving such a file, for example an older Windows source with umlauts, is refused with a message instead of replacing every umlaut with “�”, and **Replace all** leaves these files alone and names them.

- In a chat with its own worktree, Quick Open, symbol search, the command palette and the file and Git dialogs use that worktree instead of the main checkout.

- **Replace all** in Editor search no longer cuts text at the wrong place in lines with a letter such as “İ”, and search marks the right characters there.

- **Replace all** with a regular expression changes the matches the list shows: `^` and `$` work on every line instead of only at the start and end of the file, and `\s+$` no longer joins lines.

- In Canvas, style edits made in one project's preview go to that project's chat. With several previews they could be sent to the chat of whichever preview was selected last.

- The project card starts empty when the active chat belongs to another project. A typed commit message, the branch list and the scripts of the last project stayed and could be used in the next one.

- The project card can publish a new branch. The button appeared only for a branch that was already on the remote.

- Staged renames can be unstaged. The Changes panel shows a renamed file as the removed and the added file; before, unstaging a part always ended in “Diff changed”, and a pure rename was not listed at all.

- “Execute Plan” sends the whole plan again. Before, only the title, the description and the checklist reached the agent; assumptions, code blocks and notes were dropped without a hint. An edited checklist is added to the plan.

- Escape while editing a step of a plan cancels that edit only. Before, it closed the dialog and dropped every change to the checklist.

- Editing the command of a hook that is switched off no longer switches it on, and “Add Hook” starts with an empty form after another hook was edited.

- A half-written pull request review stays when you look at “Files changed” and come back. The diff is also no longer loaded again on each visit.

- Opening Autonomous Work again lists only the unfinished tasks. Before, Start sent the finished ones as open and the agent did them again.

- The Pull Requests page no longer lists a pull request as open after it was merged or closed in BetterC0de.

- An MCP server that was added and then removed can be added again without reopening the page.

- The “Pull request created” panel stays open when the dialog was opened from the chat header.

- Colours in the browser preview's style panel: opening the picker no longer changes a black, grey or unset colour, and it no longer flickers until it is closed. The marker shows the current colour.

- “@” file mentions work anywhere in a message, and choosing a file no longer deletes the text after it. E-mail addresses do not open the file menu any more.

- The command palette, Quick Open and both symbol lists scroll to the entry that the arrow keys highlight.

- The command palette offers the editor's own commands (split, definition, references, rename, format, preview) only in Editor mode. Elsewhere they did nothing.

- Plans show their code blocks unchanged. Before, a comment in a shell block could become the title, addresses disappeared from commands, and indentation was lost, also in nested lists.

- Folder browser (used where no system dialog exists, such as a paired browser): “Open folder” opens the folder on screen instead of its first subfolder, Retry works, going up from a top-level folder works, and the arrow keys no longer clear the search.

- Canvas: clicking the caption of the inspected device keeps the selected element after a redirect or a click inside the page.

- Canvas: the location of a task card (“Space / List”) can be edited.

- Canvas: keys in an open format or note menu no longer move, add or open objects on the board, and Enter works on the format bar's buttons.

- Canvas: a new note or object no longer lands at the spot of an earlier right-click.

- Editor: edits by the agent are marked in files with more than about 1,400 lines too, and typing in a marked file is faster.

- The file preview says when a file no longer exists, and a backend restart reloads it once instead of up to three times.

- Chat search shows the text around the match instead of the start of the message, and opens the existing chat of a project whose path is spelled differently.

- Changes panel: after staging a collapsed change the next one is no longer collapsed, and the “Diff changed” notice goes away when you switch the file, the side or the project.

- Editor: undo keeps working in an open file after you looked at an image, a comparison or a file that was still loading, or opened the split view.

- Title bar menus: New Chat opens the same dialog as Ctrl+N and no longer creates a chat when you cancel, Report Issue opens this project's issues, and About shows the version.

- Setup: the CLI Tools page no longer shows spinning marks forever when the check fails.

- The warning about unavailable secure storage comes back when the keyring fails again after it had worked, even if you dismissed an earlier warning.

- Marketplace: an icon that could not be loaded no longer replaces the icon of the next item you open.

- Setup: when Claude and Codex both have an MCP server with the same name, you can now import only one of them.

- Editor image preview: Fit now also fits tall images, zooming in works for small images, and you can scroll to the left edge of a zoomed image.

- Resizing the left sidebar, the right panel, the console, the Editor chat or the Canvas chat no longer sticks to the mouse after you release it over an embedded page.

- With a tag or a single commit checked out, new worktrees and automations start from it instead of failing with "thread worktree create failed", and the branch list no longer shows "(HEAD detached at …)" as a branch.

- Reverting to a checkpoint works in a project without commits. Files the turn created were removed, but the app reported a failure and offered no undo.

- Checkpoints of two projects in one repository no longer share a snapshot: the second one could miss new files, and restoring it removed them.

- A commit whose title contains words like "nothing to commit" is no longer reported as failed after it was made.

- Unstaging files, one by one or all at once, works before the first commit of a project.

- Failed pushes and pulls name the real cause: no network, a missing HTTPS sign-in, diverged branches and merge conflicts have their own message, and a branch name with 404 in it no longer reads as a missing repository.

- An invalid remote URL, remote name or branch name says what is wrong instead of "git remotes/add failed".

- On Windows, **Open in → Terminal** and **WSL** work with Windows Terminal installed. Both ended with "launcher validation failed" before anything started.

- Installed editors no longer disappear from **Open in** for minutes when the computer is busy during the first check, and the check reads far fewer files.

- A CLI that ends right away no longer switches off commit messages, chat titles and summaries until the app restarts. With a long prompt on Windows its own error message is shown now, too.

- Commit messages, chat titles and summaries work with Claude Code installed through npm on Windows. Every request failed before.

- CLIs that write titles, commit messages and summaries no longer keep running after BetterC0de has crashed. The next start ends them.

- When the helper server for titles and commit messages ends on its own, the next request starts a new one instead of failing again and again.

- A finished title, commit message or summary is no longer replaced by an error when only the clean-up after it failed.

- Summaries with Claude use the chosen **Extra High** effort. They ran at **Max**, which takes longer and uses more of the plan.

- Turning pull request wake-ups off while a check is running no longer sends one more message to the chat.

- A repository no longer counts as one without a GitHub remote for a minute because Git was too busy to answer.

- The search in the folder picker shows a link to a file as a file, not as a folder.

- When only a restart brings image generation back, the message says so instead of "try again shortly".

- **Every setting does what it says.** Each settings row has an icon and a description of what it changes; settings without an effect are gone.
  - **Chat → Text:** Message Text Size now sizes the messages themselves; before, it only changed the space around them, so its 14px default never showed. The default stays at the 13px messages had, and a size you picked carries over. Compact Messages, moved here from Layout, now tightens the space between messages. Reasoning Summaries is disabled while Thinking Blocks is off.
  - **Layout:** Workspace Sidebar, Terminal, Chat UI Style, Chat Width and Chat Scale are removed; none of them changed anything. Sidebar Width now sets the real sidebar width, the same one dragging its edge changes. Files View and Review / Diff follow the mode: the right panel in Agent, the left sidebar in Editor and Canvas. In Agent mode, Review / Diff opens the right panel's Diff view and shows whether it is open; before, it switched an inline panel that never appeared.
  - **Appearance:** Theme Mode Lock (no effect) and Save (changes save on their own) are removed, and Export, Import and Reset sit in a Backup group. An imported theme keeps its own accent color instead of losing it whenever another appearance setting changed, Hue also tints at red, and Reduce Transparency's solid borders now apply in dark themes. Import checks the JSON, applies the theme it contains and says when the text isn't an export; Reset also restores the default theme and mode. Terminal Titles sits next to the terminal font, and the default UI font is named Figtree.
  - **Notifications & Sound:** system notifications work in the desktop app; the app refused their permission, so they never appeared. The permission row explains its state, and a new In the app group has Error Toasts and Attention Badges, which were saved settings without a switch.
  - **General:** Confirm Archive and Confirm Delete are honoured. Archiving a chat from a menu asks first (it never did), deleting a chat skips the question when Confirm Delete is off, and deleting all chats of a project always asks.
  - **Permissions:** Claude Code's rule files show the Claude logo and say when rules are saved, lists show "Loading rules…" instead of "No rules" while they load, and the copy is plainer. **Remote Access:** the Reachability text is one sentence and the "Test the recommended link" link is gone.
  - **Rules:** if your rules file can't be read, the editor stays read-only with a Retry button so saving can't overwrite it; save errors are shown; "Use starter rules" asks before replacing your rules. The prompt preview is labelled as approximate, and rule files show which tool reads them (Claude Code, Codex, Cursor). Rules and Compatibility use the chat's worktree when it has one, matching what the agent sees.
  - **Docs:** "API Reference" (a dead link) is now "Product guide"; Getting Started points to Settings → Providers and corrects its slash command and Diff panel steps.
  - **Hooks:** event descriptions say exactly when each hook runs, deleting a hook asks first, paired browsers say hooks are managed on the desktop, and an unreadable hooks file shows an error instead of an empty list.
  - **Hooks:** moving old hooks out of `settings.json` keeps up to 1,000 of them, as many as a message can run, instead of 256.
  - **Compatibility:** one failed request no longer blanks the page; developer reference tables are removed, and instruction, skill and provider rows show tool logos.
  - **Experimental:** clearer Orchestration and Jev code search descriptions with the providers they apply to, and plainer save errors.
  - **Skills, MCP and Plugins:** MCP servers, skills and subagents imported from Claude Code or Codex stay removed or hidden; only "Sync from CLI" brings them back. HTTP and SSE MCP servers can be edited without losing their URL or headers, imported servers show where they came from, and "Sync from CLI" lists what it imported and skipped. "Sync from CLI" also imports Claude Code agents and reports failures instead of saving empty copies; skills managed by Claude Code or Codex can be opened or hidden. Plugin config fields no longer drop characters while typing, and install, toggle and remove failures show the reason. All three confirm deletions, warn before replacing an item with the same name, and say in a paired browser that they're managed in the desktop app.

## [0.1.0-beta.13] - 2026-12-16

### Fixed

- **Codex and Claude cost estimates.** Usage now accounts for model changes, service tiers and prompt size when recorded. Older Codex requests with no recorded tier use Standard rates. The report shows how much usage relies on that assumption.

- **Desktop connection.** Running a development build or a startup test alongside the installed app no longer diverts its chat and Git requests to the wrong backend on Windows.

- **Lower memory and CPU usage.** Chat updates reuse unchanged tool results and skip inactive conversations. CLI discovery and agent history keep smaller previews, the desktop and backend share validation rules, and Git counters request line counts without downloading full patches.

- **Faster CLI selection on desktop.** Recently verified models are available while BetterC0de checks installed CLIs in the background. Opening a chat no longer loads a closed terminal or probes unused local speech models.

- **Long Antigravity tasks.** A delegated task can wait longer for its workers. A stalled session closes before retrying and repeated timeout messages collapse into one.

- **Git and commit drafts.** Git refreshes recover after a backend restart and share slow status checks. Generate uses currently available CLI models and preserves your draft when generation fails.

- **Sub-agents stay under their main chat in Folder list.** Workers no longer create separate projects named after temporary folders. The team panel shows the model, task, duration and status together. Select a named reply to open that worker’s chat.

- **Agent chat supports natural requests for sub-agents.** With Orchestration set to Auto, the main model reads the message, checks available models including Gemini via Antigravity, and decides when to delegate. Only actual assignments appear in chat and Fleet. Custom selections still limit which models can work on a task.

### Changed

- The live chat footer now shows the same animated grid as Thinking while the agent works. Finished replies keep the static Worked timer.

## [0.1.0-beta.12] - 2026-12-15

### Changed

- **Chats start sooner.** Codex keeps a prepared session ready for each workspace and hands it to the next chat. Provider status checks and CLI locations are remembered, and Claude Code loads in the background. While a turn is being set up, the chat shows **Preparing turn**.
- **Faster checkpoints.** Snapshots are written without starting Git for most repositories. Very large worktrees (over 1 GB or 50,000 files) skip automatic snapshots instead of slowing turns down, and a follow-up message waits for the previous turn to finish cleaning up instead of failing.
- **Explicit agent batches.** In Agent mode, a message such as "spawn 20 agents" or a counted list of models runs one numbered batch of workers for that turn. Antigravity models can be workers.
- Larger image attachments are accepted on the desktop.

## [0.1.0-beta.11] - 2026-12-15

### Fixed

- **Codex cost history includes GPT-6.3 Astra, GPT-6.2 Astra and Sol, and GPT-6.1 Terra.** Usage recalculates estimates from retained token counts. Pricing coverage follows the selected date range, excludes empty sessions and lists any days still missing rates or token details.

- **Codex images appear once.** The chat gallery now uses the saved app copy and skips the duplicate preview for the original CLI path. The generation card shows elapsed time, and failed previews can be retried without generating a new image.

- **Sub-agent cards take up less space.** Compact list and Task cards keep the model, project, branch and token count together below the worker’s title when space allows.

- **Agent handoffs are easier to follow.** Team tool calls show who ran each step and which agent wrote a note or received a task. Relayed messages show the sender once, with a direct link to the original chat.

- **Sub Agents keep their conversation for follow-up tasks.** A completed worker can continue in the same chat when the coordinator uses its name and model again. The chat list updates during delegation, the composer shows the selected model names, and repeated team actions fold into a single expandable row.

- **CLI chats keep text and tool results together.** Tool calls appear where they started in a reply. Parallel calls, approvals, interrupted commands and repeated tool IDs keep their own arguments, output and status across reloads. A subagent finishing its work leaves the main turn active.

- Public Thinking summaries now keep distinct steps through corrections and reloads. Failed and interrupted replies keep their status, and long source lists expand within the chat.

- Deepgram, provider and code search credentials survive a restart and unrelated settings edits. Failed saves leave the replacement available to retry. You can remove a saved Deepgram key from voice setup.

- Desktop dictation now works with Deepgram keys that can transcribe speech but cannot issue temporary tokens. The saved key stays in the backend.

- Voice setup releases the microphone even if permission arrives after closing the dialog or the level meter fails to start.

- Saved Codex replies count the model requests in the current turn. Claude's reported USD amounts appear in usage statistics. Replies keep the original provider, model and elapsed time after a reload.

- On Windows, closing an idle Codex chat or refreshing its model list gives short-lived helpers time to exit cleanly.

- Gemini 4 Neon and other Antigravity models can now lead orchestrated chats. Choose Claude Code, Codex and Grok CLI subagents together or separately. BetterC0de remembers all three selections when you reopen the chat.

- **Orchestration controls.** Use the icon beside permissions to turn on delegation. The menu shows the main model once and explains which providers can delegate if the current choice is unsupported. Expand a provider under **Subagents** to select models and adjust their thinking levels. Collapse it to see the selected names. Above the composer, hover or focus a model for its name and thinking level, or click it to adjust the level. With more than five models, **+N** opens the remaining choices. Escape returns focus to the control that opened the menu.

### Added

- **Import local chats** from T3 Code, Codex and Claude Code in the chat list or Settings → General. Search by project, branch, title or model. You can also enable automatic imports of new conversations at startup and while the desktop window is open.

- **Ask agent in Canvas** draws notes, shapes, text, tasks, frames and connections from a `/canvas` request. Select existing items to edit them. A live pointer follows each step, and one Undo reverses the batch.

- **Draft an automation from a description.** In **New automation**, tell the agent what to do and when. Optionally pick a chat for context, then review the proposed name, prompt and trigger before saving. **Set up manually** opens the editor directly.

- **Redesigned workspace.** New chats show recent conversations, activity, file edits and usage. In a conversation the input stays at the bottom. Expand tool calls, review diffs and approvals, and open files, Git, the terminal and browser from the workspace panel. Drag chats into panes to compare them while keeping their own drafts and model choices.

- **Repo Map** in the right sidebar groups files by folder and shows the active branch, Git changes and reported agent activity. Folder headers and file tiles use the same Material icons as Files. Search and paging controls stay visible as you scroll. Highlight an agent or filter by changed files. Select a tile to open the file, or press Shift+Enter to review its diff.

- **Fleet and workflows.** Choose Fleet from the chat list to follow orchestrators and open individual workers. Browse agents, manage desktop agents and inspect scheduled and webhook automations with their run history.

- **Workspace settings and usage.** Keep the chat sidebar open while adjusting settings or checking usage. Export daily token counts, sessions and reported costs as CSV.

- **Checkpoint restore options.** Choose to restore the chat, project files or both. Restoring files requires a Git checkpoint and saves a safety snapshot before changing the working tree.

- **Compact list and Thinking.** Chats show their provider, model, status, available context usage, elapsed time and Git details. Search CLI, API and local models separately. The Thinking slider supports dragging, touch, arrow keys and reset.

- **Browser demo.** Run `npm run dev:ui` and open [the example workspace](http://localhost:5187/?demo=on) for a separate, simulated chat and workflow preview. The desktop app uses live data by default.

- Fixed startup in development when Electron checks older installation databases with a different SQLite module version than the Node backend.

- **Personal folders in Folder list.** Create folders above your projects, move chats by dragging or from the chat menu, and reorder or rename folders. Your folders and their contents stay saved when you switch layouts.

- **Token usage, API costs and Limits** share a dashboard with daily charts, filters by provider and date, model breakdowns and CSV export. Set local 30-day goals, check the last week's average and see when provider limits reset. Estimates identify incomplete pricing when part of a transcript or a model rate is missing.

### Changed

- **Editor** gives the Repo Map more room and puts workspace tools in a labeled row. Diff shows branch tracking and recent commits for a clean working tree, and file paths, line counts and staging actions when changes are present.

- **Agent overview** puts the working folder and Sub Agents above the run chart. Open a worker chat from its row or expand its earlier tasks. Provider logos, status and duration help distinguish agents at a glance.

- **Git, agent lists and usage charts** now do less work during live updates. Failed automatic chat imports retry on the next scan. Closing the desktop app during startup cancels the pending launch, and mobile reconnects preserve newer replies.

- **Editor opens on Repo Map** when no file is open. Search paths, switch to a file list, filter changes or open a diff with Shift+Enter. A compact activity bar, file tabs and breadcrumbs keep navigation close to the code. Git groups remote actions together, and empty diffs link to the relevant changes or Git view.

- The chat composer shows larger, uncropped image previews with filename, format, original size and pixel dimensions. Open an image before sending to inspect it at a larger size. Other attachments also show their original file size.

- Settings and chat model menus now show CLI providers only. Existing chats, saved credentials and favorites are preserved.

- Usage → Limits now shows each upcoming reset on its own timeline row with a countdown and local date and time. Simultaneous resets stay readable in narrow panes.

- Claude’s Fast mode button explains separate billing on hover and keyboard focus. Confirm before enabling Fast mode or switching to a Claude model. The dialog compares the current and new models, identifies each provider and flags separate billing when Fast is on. Switching Fast off takes effect immediately and overrides the Claude CLI default.

- The Git panel shows the current branch once, keeps changes and history accessible with the arrow keys, and lets you filter long branch lists. Copy the branch name or a full commit hash directly from the panel.

- The diff viewer matches the Git panel’s tabs. Use the arrow keys to switch between unstaged and staged files. The toolbar groups the layout controls and adapts to narrow panes.

- Activity groups events by day and shows timestamps with seconds. The filters stay visible as you scroll and show how many events match each tab.

- Restore checkpoint now sits alongside the other reply actions. A short line between turns shows the previous model and an arrow pointing to the new one.

- The Limits view compares Claude Code usage across periods side by side. It distinguishes missing values from zero and highlights sign-in warnings.

- The compact model picker has a lightning button for Fast mode with details on hover or keyboard focus. Models with three speed choices keep their speed selector.

- Typing `/` or `$` opens suggestions next to the input without moving the conversation. Commands have distinct icons and retain keyboard navigation.

- Context handoffs show the providers, models and a readable conversation when a summary is unavailable. Expand individual tool calls or inspect the original record.

- **Files** keeps the project folder and its actions visible while scrolling. Hover or focus the folder name for its full path and the number of files and folders loaded so far. Shift+Tab moves back through the controls without changing the chat mode.

- **Tool calls** in the chat and Activity panel start collapsed. Expand the summary to see each tool’s name, status and duration, then open a card to inspect and copy its arguments and result separately. Streaming updates keep your selection.

- **Agents** groups chat activity by working folder. Saved definitions and skills stay out of this view. Search by status, branch or path and open related chats directly from **Overview**. Earlier provider errors no longer mark finished or idle chats as needing action.

- **Folder list**, **Task cards**, **Compact list** and **Fleet** share provider, model, time, context and Git details. Different checkouts with the same folder name stay separate. New chat shows the selected project and worktree. Keep your draft when choosing a folder. Switching between chats in the same pane also keeps unsent files and sketches until you close the pane. Deletion prompts flag hidden or running chats and explain whether you can undo the action.

- **Add** now opens a panel as wide as the chat composer. Choose a project or delegate, set a goal, toggle plan mode or attach a sketch. The nearby approval menu explains each choice. During dictation, watch the input level and accept or cancel the recording in the chat where you started it.

- **Older chats** now appear in search, Agents and sidebar folders even when you have more than 100 chats. The desktop loads the remaining summaries without opening each conversation.

- Right-click a sidebar folder or press **Shift+F10** to keep its chats or delete them together. The confirmation includes hidden chats, and one **Undo** restores the folder and its chats. Deleting chats on desktop leaves project files, Git worktrees and uncommitted changes on disk.

- Tool steps in chat and Activity stay collapsed until you open them. Live updates preserve your choice. The model picker now lists providers without connection headings.

- Chat answers identify their provider and distinguish quoted speakers with names and logos. Claude CLI commands keep their own mark when grouped. The transcript and composer in ongoing chats share a wider layout, and the thinking selector spells out **Extra High**.

- **Files and folders** use Material Icon Theme across the tree, editor tabs, breadcrumbs, search, attachments and reviews. Expanded folders and light themes get dedicated variants where available.

- **Review changes** uses consistent line highlighting, signed counts and file controls in the workspace, chat, tool output, Git and pull requests. The expanded view offers side-by-side comparison. Marking files reviewed leaves the working tree and index untouched.

- **Integrations** syncs connected apps with the selected Codex or Claude Code account. Search the Codex app directory or browse selected Claude Marketplace entries. Grant access with the provider and return to refresh. Cached reports and local servers stay separate from confirmed connections. Skills remain temporarily hidden.

- **Chat progress and goals.** Follow search sources and work steps as they arrive. Expand an earlier response to see the same timeline. The goal above the composer puts its title and controls together. The model picker uses shorter rows and leaves the CLI label inside the menu.

- The chat composer keeps model and reasoning controls next to the prompt. Switch projects from **Add** in a conversation or **Work in a folder** in a new chat. Menus, settings, agents, workflows and workspace panels use the same keyboard and theme conventions.

- **Compact list and Task cards show tasks across every project.** Running tasks and requests for your input come first after pins. Older chats, chats in closed folders and chats with merged pull requests stay visible. Search by title, repository, branch or worktree. Task cards show the status above the title, with model and context usage underneath.

## [0.1.0-beta.10] - 2026-12-12

### Changed

- Maintenance changes merged into main.

## [0.1.0-beta.9] - 2026-12-12

### Fixed

- **Agents and providers.**
  - The next message after Stop tells the provider that the previous turn was interrupted and includes available partial context. This also works when the next message changes the task or switches provider.
  - Claude API, OpenAI, OpenRouter, Grok API and LM Studio accept an approval or Stop as soon as a tool prompt appears. The legacy Claude SDK path releases pending approvals before waiting for the SDK to stop. Direct API dispatches report timeouts at the deadline and hold the workspace lease until the adapter has stopped.
  - Stop on BetterC0de compatibility prevents a prompt that has yet to be sent and waits for a submitted prompt before aborting it on the server. A remote session stays tracked if its active turn could not be aborted.
  - Late provider approvals and Codex completion events stay with their original turn. Chat sends reach a healthy instance when the first instance is quarantined, and Stop works on live sessions without reopening saved ones.
  - Worktree reset and removal require confirmed provider cleanup. Approval replies stay with the session that asked, and Cursor and Grok become available again after a delayed stop is confirmed. Sending in one chat reads session bindings for that chat only.
  - Slow Codex startup has its own deadline and closes the agent process if startup times out. A slow session configuration check no longer blocks other providers, and concurrent retries of a chat message share the same hook run.
  - On the Claude API and OpenAI-compatible providers, a Write or Edit cut off by the output limit is never run, so it can no longer empty a file. Tool turns get a larger output allowance.
  - Active agent turns are no longer cut off after 30 minutes (10 minutes for direct API turns); only a stretch without any activity ends a turn, and waiting for your approval or answer doesn't count. Approvals and questions no longer resolve or deny on their own after 5 minutes for Claude Code, API, Cursor or Grok agents. `BETTERC0DE_PROVIDER_TURN_TIMEOUT_MS`, `BETTERC0DE_PROVIDER_TURN_MAX_DURATION_MS` and `BETTERC0DE_PROVIDER_MAX_IDLE_SESSIONS` tune the limits.
  - A single 429 or 529 from an API key is retried with backoff before the turn fails. A rate-limited key is set aside for at most 5 minutes, and **Retry now** in the key settings clears the wait.
  - Claude Code installed through npm on Windows works again: turns no longer fail with `EINVAL` while the provider status looks healthy.
  - Image attachments reach Claude Code and Grok or Cursor agents that accept images; other attachments show a notice instead of being dropped silently.
  - **Stop** works reliably on Grok and Cursor and right after sending on Codex, and one very large protocol message no longer ends a Codex, Grok or Cursor session.
  - Agent CLIs keep your non-secret environment (SSH agent, locale, proxy and Windows system variables) while credentials of other tools are removed. On Windows the agent's Bash tool uses Git Bash when it is installed and rejects multi-line commands under `cmd.exe` instead of running only the first line. Stop and timeouts end the whole process tree.
  - On macOS, apps launched from Finder or the Dock find tools installed with Homebrew, nvm or volta.
  - Claude Terminal finds its transcript on Windows and for project paths with special characters, and trims history so the command line stays within OS limits.
  - Idle agent processes are released after 10 minutes, with at most 4 kept warm per provider instance. The provider status warns about an outdated Codex CLI.

- On Windows, agent CLIs, shell commands and dev servers left running by a crashed backend are ended at the next start even while the computer is busy. The check that confirms they are still the same processes gave up after 5 seconds, and starting PowerShell can take longer than that while the app starts. It now waits up to 15 seconds in the background.

- **The Usage page opens at once.** It shows the last reports right away, also after a restart, and reads newer ones in the background while the header says Updating…. **Refresh** no longer waits for `claude /usage`: the Claude limits follow a few seconds later, and that check no longer starts your MCP servers. Claude Code transcripts are read about twice as fast, and later visits read only what was added since.

- **Usage figures are right.** Claude Code writes one row per part of a reply (thinking, text, every tool call), and each row repeats the reply's usage. The Usage page counted every row, and so does Claude Code's own `stats-cache.json`, which supplies the totals for days whose transcripts Claude has deleted, so Claude tokens and cost read about 2.2× too high. A reply now counts once, and the older totals are scaled by the factor measured on the transcripts still on disk, per model and token type, after checking that the stats cache really counts rows. Codex now compresses finished session logs to `.jsonl.zst` and moves archived ones, so Codex showed no token split, no cost and no limits; those logs are read again (decompressed once, in the background, then cached), and a Codex limit window that has reset since Codex last reported it is no longer shown with its old share. Models show their names (Claude Opus 4.5, GPT-5.6 Sol) instead of ids, a dated id counts with its model, and Claude Fable 5.2, Claude Sonnet 5.5, Claude Opus 4.5, Claude Sonnet 4.5 and GPT-6.1 Sol are priced at their published rates. The first visit after updating reads all transcripts and Codex logs again, which can take a minute on a large history.

- **Sidebar chat folders persist across reloads and drag-and-drop.** Settings now initialize on startup with a generation guard so concurrent folder edits cannot be overwritten by a late initial fetch, and creating a folder with initial chats writes atomically in a single update.

- **Claude SDK turn errors no longer emit duplicate failure events.** When a Claude SDK stream throws, the turn is marked terminal immediately instead of also emitting an unexpected-exit error during turn cleanup.

### Added

- **Google Antigravity CLI (`agy`) provider.** Antigravity CLI is auto-detected alongside Claude Code, Codex, Cursor and Grok CLI, runs over ACP (`agy acp`), discovers account-backed models, appears in provider settings with its own logo, and supports BetterC0de tools and image generation.

- **Cross-Chat Agent Bridge.** Agents can list, search, read and message other BetterC0de chats through the built-in Chat Bridge MCP server, with live cross-chat delivery and dedicated cross-chat cards in the timeline.

- **Working & reasoning timers and inline chat image galleries.** Active and completed turns show live and persisted working duration and thinking/reasoning time, and images created or inspected by tool calls render inline with lightbox previews.

### Changed

- **Replies are easier to scan.** Running text sits a step below full contrast, so bold words and headings stand out. Bullets are round accent dots and numbered steps sit in small tiles, with lists packed tighter, and a short line that introduces a list ("Status:") becomes its bold title. Figures such as 3.6s, 85 % or a date stand out in a heavier weight. Section headings (`##`) have an accent bar, quotes read as a callout, inline code is a crisp chip, and links underline lightly. Plans and pull request descriptions use the same formatting. Agents that take BetterC0de's instructions (Claude and the API providers) are now told how to use this: headings for answers with several parts, short paragraphs, list items led by a bold term, tables for comparisons, ✓ and ✗ for check results, and warnings as quotes.

- **Bigger chat text, a wider chat, your messages on the right.** Chat messages are 18px instead of 13px by default, with a little more space between words; a setting still on the old default moves up once, and Settings → Chat → Message Text Size still sets it. The chat and the message box are 1080px wide instead of 900px. Your own messages sit on the right without a grey box, under your GitHub picture and name (from your Git identity) instead of the model's; the model shows as the tooltip.

- **Faster cold start, CLI detection, chat switching, and Git/folder discovery.** Startup defers non-critical probes, caches CLI versions and executable paths, pre-warms provider runtimes, uses fast paths for Git branch/status/folder detection, and eliminates redundant re-renders and fetches when switching chats.

- **Forked chats open as standalone duplicates.** Forking a chat creates a standalone top-level duplicate in the sidebar instead of nesting it under the original chat, while orchestration workers remain nested under their lead chat.

- **Chat folders in Compact list and Task cards.** Sidebar chat folders are available in both Compact list and Task cards, stay visible under project filters, and expand automatically when dropping a chat onto a collapsed folder.

- Packaging size budgets rose to 685 MB installed (from 650 MB) and 130 MB for `app.asar` (from 100 MB) to include the 25.6 MB offline ONNX Runtime WASM binary for local speech-to-text without CDN downloads.

## [0.1.0-beta.8] - 2026-10-24

### Fixed

- Claude Code turns in Agent mode, and the implementation after you approve a plan, no longer stop after 50 steps with "Reached maximum number of turns (50)" and no final answer. Like the Claude Code CLI, they run until the work is done, you press Stop, or nothing happens for 30 minutes. Asking and planning keep their limits, and agent loops BetterC0de runs itself with an API key stop after 200 steps instead of 50. A failed turn's error now shows once instead of twice.

## [0.1.0-beta.7] - 2026-10-21

### Security

- **Opening a repository no longer runs its code.** On Windows, git, shells and helper tools are resolved to absolute paths and never searched in the workspace folder, so a `git.exe`, `powershell.exe` or `codex.bat` committed to a repository is not executed; the backend also sets `NoDefaultCurrentDirectoryInExePath`. CLI sync no longer copies a repository's MCP servers, skills or agents into your global lists, and project MCP servers (local or remote), formatters and Claude project hooks run only in a workspace you trusted explicitly. Project servers can't replace one of your own.

- **Workspace trust is opt-in for new installs.** Opening a folder no longer trusts it automatically. An Agent turn refused in an untrusted folder offers **Trust this workspace**, which asks for confirmation and resends the message; **Trust project** in Settings → Permissions does the same. Existing installs keep a saved choice, and folderless chats still work. Review your MCP list once: servers imported from projects before this release carry no origin and still run in every workspace.

- **MCP secrets stay out of view.** Environment values and headers in `mcp-servers.json` are encrypted on disk and shown as `••••••••`; leaving the placeholder keeps the stored value. The system prompt names MCP servers only, never their commands, URLs or credentials.

- **Paired devices have tighter limits.** Plain-HTTP LAN pairing gives a one-hour read-only session, also for the WebSocket; full sessions need HTTPS, Tailscale or this computer. A device without the terminal grant can't run Bypass turns or save permanent permission rules. Idle sessions end after 7 days, pairing links last at most one hour, and turning remote access off revokes sessions and unused links. Settings → Remote Access lists unused links with **Revoke** and **Revoke all** and labels read-only devices. On the phone, Bypass shows as unavailable until the desktop allows terminal access from remote devices, and approvals offer **Allow for this session** instead of lasting rules the desktop doesn't save from a phone.

- **Saved commands need a native confirmation.** Adding or changing a hook command, saving or importing an MCP server with a new or changed command, and installing a Claude Code or Codex plugin show a native dialog with the exact command; approved hooks then run automatically. Existing hooks run only right after a click or key press until they are saved again; Settings → Hooks shows which commands are approved, and cancelling the approval keeps the form open with “Not saved: the command wasn't approved.” An unreadable `hooks.json` now stops the send with an error instead of silently skipping blocking hooks. Blocking message hooks now run in the backend for every client, including the remote web UI and every `/goal` command that starts work, and no longer run twice when a provider plugin fails and the message falls back to a built-in provider, and a message is refused while `hooks.json` is unreadable or a hook's command isn't approved.

- **Electron hardening.** Packaged builds set Electron fuses (`NODE_OPTIONS`, `NODE_EXTRA_CA_CERTS` and `--inspect` are ignored, cookies are encrypted, only `app.asar` loads, with integrity checks), drop the macOS DYLD entitlement, keep DevTools closed unless started with `BETTERC0DE_ENABLE_DEVTOOLS=1`, and no longer allow `unsafe-eval` or inline scripts in the renderer; the page served to remote browsers uses a per-response nonce. Preview pages can't open popups, navigate to `file:` or browser-internal pages, forward typed keys, or add selected elements to a chat without a user action.

- **Privacy by default.** Automatic crash reports and the usage ping are off unless turned on in Settings → Privacy & Diagnostics. When enabled, uploads and logs are redacted, the ping is sent once per start, and the installation ID is deleted while the ping is off.

- `full` and `full-access` permission levels now mean allow-edits for every provider; only an explicit Bypass grants bypass, and a session without a stored mode no longer falls back to bypass. Image generation asks for approval except at Bypass and runs without network or shared temporary-folder access.

- The unused **Sign in with ChatGPT** option was removed, and leftover ChatGPT tokens (`auth.json`) are deleted at startup.

### Fixed

- **Agents and providers.**
  - On the Claude API and OpenAI-compatible providers, a Write or Edit cut off by the output limit is never run, so it can no longer empty a file. Tool turns get a larger output allowance.
  - Active agent turns are no longer cut off after 30 minutes (10 minutes for direct API turns); only a stretch without any activity ends a turn, and waiting for your approval or answer doesn't count. Approvals and questions no longer resolve or deny on their own after 5 minutes for Claude Code, API, Cursor or Grok agents. `BETTERC0DE_PROVIDER_TURN_TIMEOUT_MS`, `BETTERC0DE_PROVIDER_TURN_MAX_DURATION_MS` and `BETTERC0DE_PROVIDER_MAX_IDLE_SESSIONS` tune the limits.
  - A single 429 or 529 from an API key is retried with backoff before the turn fails. A rate-limited key is set aside for at most 5 minutes, and **Retry now** in the key settings clears the wait.
  - Claude Code installed through npm on Windows works again: turns no longer fail with `EINVAL` while the provider status looks healthy.
  - Image attachments reach Claude Code and Grok or Cursor agents that accept images; other attachments show a notice instead of being dropped silently.
  - **Stop** works reliably on Grok and Cursor and right after sending on Codex, and one very large protocol message no longer ends a Codex, Grok or Cursor session.
  - Agent CLIs keep your non-secret environment (SSH agent, locale, proxy and Windows system variables) while credentials of other tools are removed. On Windows the agent's Bash tool uses Git Bash when it is installed and rejects multi-line commands under `cmd.exe` instead of running only the first line. Stop and timeouts end the whole process tree.
  - On macOS, apps launched from Finder or the Dock find tools installed with Homebrew, nvm or volta.
  - Claude Terminal finds its transcript on Windows and for project paths with special characters, and trims history so the command line stays within OS limits.
  - Idle agent processes are released after 10 minutes, with at most 4 kept warm per provider instance. The provider status warns about an outdated Codex CLI.

- **App lifecycle.**
  - The backend restarts itself after a crash; after repeated crashes a banner offers **Restart backend**. A crashed window reloads, and a hung window offers **Wait** or **Reload** instead of a blocking error box.
  - Closing the window while the app starts no longer shows a failure dialog, and launching again while the app shuts down relaunches it.
  - Terminals and dev servers a window started end when that window crashes, reloads or closes, and windows reconnect to the backend right after the computer wakes from sleep.
  - The first window appears sooner: plugin loading, the settings key and CLI scans no longer block it, and the CLI scanner no longer reads files synchronously on the main thread.
  - Plugins load after the window appears. A plugin that throws from a timer or listener is disabled instead of quitting the app, and plugin calls time out after 120 seconds.
  - In development (`npm run dev`), a rebuilt shared schema package restarts the backend too, so a new setting is no longer rejected as invalid until the whole app is restarted.

- **Chats, memory and performance.**
  - Opening a chat no longer downloads every diff and inline attachment; diffs load when expanded and attachments when shown. Very large tool output keeps its first and last part with the original size, and **Show full output** loads the rest while the backend still keeps it.
  - Long chats offer **Show earlier messages** and load older history while you scroll up, so messages before the last turns can be read again and chats over 1,000 messages show their full history. Opening a chat reads the newest 100 messages.
  - A message sent during a reconnect refresh no longer disappears.
  - **Autonomous Work runs in the backend.** A run keeps going after a window reload or with no window open, comes back paused after a backend restart, and its controls and state are shared across windows and paired devices with full access. Resume sends the next turn as soon as the chat is idle. A run needs conversation auto-save and a provider BetterC0de runs itself, and it can't start while a goal is active in the same chat (or the other way round). Follow-up turns use the model chosen at start or resume.
  - A chat's permission level, model selection and orchestration are stored with the chat in the backend, so they survive restarts, appear on other devices and update other open windows right away. The remote web UI's turns now include your skills, MCP servers, subagents and rules, prepared by the backend exactly like desktop turns.
  - Phone plan approvals show the plan text, also when it arrives after the card opened.
  - Desktop and phone derive open approvals and questions from one shared rule. A question or plan approval closed by a resolution of another kind (for example a question the provider cancelled) no longer stays open on the desktop, a question request without questions offers a free-text answer on both, and the phone lists requests in the desktop's order.
  - Memory stays bounded: the least recently used chats free their messages and activity, checkpoints, closed editor tabs, terminal output and canvas logs are capped, closed tabs release their Monaco models, off-screen canvas previews pause, and the right-panel browser releases its page after 5 minutes hidden.
  - Streaming no longer re-renders the composer, sidebars, title bar or right panel, and providers are polled once per window instead of once per pane.
  - `/undo` no longer downloads every diff of the thread, and Git status no longer blocks the backend with synchronous `git config` calls.
  - Rules, skills, MCP servers and hooks are kept in one place owned by the backend, with locked, atomic saves; older values from `settings.json` are moved there automatically without losing anything. A custom data folder no longer loses hooks, skills or rules, the prompt names exactly the MCP servers a turn attaches, and Settings → Hooks shows the last run of message hooks again. A paired browser on a full session shows your global rules read-only in Settings → Rules; read-only sessions are told why they're hidden.
  - Settings → Skills → **Sync from CLI** no longer erases your MCP servers or imported Claude plugins, and no longer counts project skills it doesn't import; onboarding import adds to the existing list.
  - **Reject** in the review bar now restores a file to its state before the turn, using the turn's Git checkpoint; it appears once the turn has finished. Before, it wrote the edited content back and reported success. Outside Git repositories Reject is no longer offered.
  - Typing a `/` command or `@` mention, console output and opening dialogs no longer re-render the whole window.
  - The copy, retry and revert actions under an answer are always visible instead of appearing only on hover, and they and the turn duration use the full muted text contrast.

- Codex context usage reaches the app. The app-server reports usage as `total`, `last` and `modelContextWindow`, which BetterC0de read as empty, so Codex chats showed no context fill and BetterC0de could compact them on top of Codex's own automatic compaction.

- Claude is greyed out with a lock in the model menu when Claude Code is not installed or not signed in. Without a `claude` of its own the desktop app falls back to the Agent SDK's bundled binary, which starts but has no login, and BetterC0de took that as a ready provider. The hover hint now says to install Claude Code or run `claude auth login`.

- Grok CLI models now work as orchestration workers. The worker catalog missed the runtime's `grok-cli` driver spelling, so every orchestrated turn with Grok selected failed with “No available Grok worker models” even though Grok worked as the main model.

- Orchestration workers no longer offer or run Ultracode. It starts Claude Code's own multi-agent run, which conflicts with a worker's assignment; a saved Ultracode selection now falls back to Auto. The main chat keeps Ultracode.

- **Orchestration controls.** A dedicated icon beside permissions brightens when orchestration is on and opens a 300px menu in the model picker's dark chrome with the chat thinking slider. The menu has a switch-style toggle and a live summary of the lead and its delegates, and lays the team out as a tree: connector lines run from the main agent to each provider and on to its models, lighting up for selected ones. Providers expand in place with checkbox rows and per-model thinking chips instead of nested flyouts, with selected/available counts; the footer note shows the selection or any state that needs attention. Provider rows preview selected models; each model's thinking submenu preserves supported effort IDs and can reset to Auto. Centred above the composer footer, an Orchestration heading with the model count sits over a row of the selected models, each showing its provider logo beside its colored thinking-level icon; from the sixth model the rest collapse into a **+N** count. Hover or keyboard focus reveals each model's name and colored thinking level, including account-specific names and saved selections, and a click opens that model's thinking slider directly from the row. Selection counts, pending changes, and unavailable states remain visible, with keyboard navigation and focus restored when dismissed.

- Claude Code keeps the Ultracode prompt mode when SDK model discovery refreshes its native effort levels, including Opus 5.5. The mode remains separate from the SDK effort value.

- **Reasoning selection stability.** The slider keeps its selected value while preferences catch up, retains keyboard focus, and discards stale previews when switching models or threads. Offered effort levels survive preference reconciliation and use the provider's actual option ID and value in requests, including Cursor reasoning, Grok efforts, and Claude Extra High. Models with a boolean Thinking capability expose On/Off; Claude Haiku now honours that toggle in SDK settings.

- Cursor shows its cube logo in the model menu, the model chip and everywhere else a provider logo appears, instead of a generic terminal icon.

- Models in Cursor's and OpenRouter's model menus show their maker's logo (Claude, OpenAI, Grok, Gemini and others) instead of repeating the provider's; Auto and Composer keep the Cursor cube.

- The composer's **Model** menu row shows the active provider's logo, matching the selected model chip and respecting the current theme. **Reasoning** uses a larger ascending level icon, which the compact composer's model chip also shows before the level name (and keeps when a narrow column hides the name), and a compact picker with the selected level and model centred above a rounded slider with snap points and a prominent thumb. High uses orange, Extra High red, Max blue, and Ultra/UltraThink/Ultracode purple across the level name, icon, and slider fill, with light/dark contrast variants. Reset stays in the header; click, drag, and keyboard selection remain available. While Fast mode is on, the model chip leads with a filled purple bolt.

- **Large project file trees.** The Explorer loads the workspace root and opened folders directly instead of stopping at a recursive search limit. Very large folders offer **Load more files**, expanded folders keep their contents when refreshed, and revealing a file loads its ancestors and any required continuation pages. The header count identifies loaded entries rather than claiming a project-wide total.

- OpenRouter models read like the others: "Gemini 4 Argon" instead of "google/gemini-4-argon" in the model picker, the composer chip, the message header and the model-switch line, with the maker's logo (the exact id stays under the name in the picker). Their thinking shows in the chat: BetterC0de now asks OpenRouter for reasoning through its own `reasoning` setting, at the level chosen in the composer.

- MCP servers saved without arguments or environment variables (an HTTP server, or a command with no options) are no longer left out of turns the backend prepares or of agents it starts directly, and the prompt lists them again.

- Switching a chat to another provider no longer fails when the previous one can't run (for example a Grok CLI that quits on start because one of its MCP servers needs a sign-in). Instead of blocking with "The previous provider could not prepare the handoff summary", the most recent part of the stored conversation is passed on as recorded, and the handoff says so.

- Sending to OpenRouter and the other API-key providers no longer crashes the local backend ("Error: chat send failed" and an automatic restart). The model picker sends an instance with the model, which the durable send record kept while the accepted turn was bound without one; the two now agree.

- In Editor mode, Settings and Usage sit in the same rounded card as in Agent and Canvas mode instead of running edge to edge against the sidebar.

- The Usage activity calendar steps by calendar days. It added fixed 24-hour steps from midnight, so across a daylight-saving change two cells landed on the same date (React warned about the duplicate key `2025-10-26`) and a day went missing.

- The Usage tab loads in well under a second once its cache exists. Claude transcripts that grew since the last visit are read on from where the last scan stopped instead of from the start, which for an active chat's 100 MB transcript took several seconds on every visit; a transcript that was rewritten is still read in full.

- **Every setting does what it says.** Each settings row has an icon and a description of what it changes; settings without an effect are gone.
  - **Chat → Text:** Message Text Size now sizes the messages themselves; before, it only changed the space around them, so its 14px default never showed. The default stays at the 13px messages had, and a size you picked carries over. Compact Messages, moved here from Layout, now tightens the space between messages. Reasoning Summaries is disabled while Thinking Blocks is off.
  - **Layout:** Workspace Sidebar, Terminal, Chat UI Style, Chat Width and Chat Scale are removed; none of them changed anything. Sidebar Width now sets the real sidebar width, the same one dragging its edge changes. Files View and Review / Diff follow the mode: the right panel in Agent, the left sidebar in Editor and Canvas. In Agent mode, Review / Diff opens the right panel's Diff view and shows whether it is open; before, it switched an inline panel that never appeared.
  - **Appearance:** Theme Mode Lock (no effect) and Save (changes save on their own) are removed, and Export, Import and Reset sit in a Backup group. An imported theme keeps its own accent color instead of losing it whenever another appearance setting changed, Hue also tints at red, and Reduce Transparency's solid borders now apply in dark themes. Import checks the JSON, applies the theme it contains and says when the text isn't an export; Reset also restores the default theme and mode. Terminal Titles sits next to the terminal font, and the default UI font is named Figtree.
  - **Notifications & Sound:** system notifications work in the desktop app; the app refused their permission, so they never appeared. The permission row explains its state, and a new In the app group has Error Toasts and Attention Badges, which were saved settings without a switch.
  - **General:** Confirm Archive and Confirm Delete are honoured. Archiving a chat from a menu asks first (it never did), deleting a chat skips the question when Confirm Delete is off, and deleting all chats of a project always asks.
  - **Permissions:** Claude Code's rule files show the Claude logo and say when rules are saved, lists show "Loading rules…" instead of "No rules" while they load, and the copy is plainer. **Remote Access:** the Reachability text is one sentence and the "Test the recommended link" link is gone.
  - **Rules:** if your rules file can't be read, the editor stays read-only with a Retry button so saving can't overwrite it; save errors are shown; "Use starter rules" asks before replacing your rules. The prompt preview is labelled as approximate, and rule files show which tool reads them (Claude Code, Codex, Cursor). Rules and Compatibility use the chat's worktree when it has one, matching what the agent sees.
  - **Docs:** "API Reference" (a dead link) is now "Product guide"; Getting Started points to Settings → Providers and corrects its slash command and Diff panel steps.
  - **Hooks:** event descriptions say exactly when each hook runs, deleting a hook asks first, paired browsers say hooks are managed on the desktop, and an unreadable hooks file shows an error instead of an empty list.
  - **Compatibility:** one failed request no longer blanks the page; developer reference tables are removed, and instruction, skill and provider rows show tool logos.
  - **Experimental:** clearer Orchestration and Jev code search descriptions with the providers they apply to, and plainer save errors.
  - **Skills, MCP and Plugins:** MCP servers, skills and subagents imported from Claude Code or Codex stay removed or hidden; only "Sync from CLI" brings them back. HTTP and SSE MCP servers can be edited without losing their URL or headers, imported servers show where they came from, and "Sync from CLI" lists what it imported and skipped. "Sync from CLI" also imports Claude Code agents and reports failures instead of saving empty copies; skills managed by Claude Code or Codex can be opened or hidden. Plugin config fields no longer drop characters while typing, and install, toggle and remove failures show the reason. All three confirm deletions, warn before replacing an item with the same name, and say in a paired browser that they're managed in the desktop app.

### Added

- **Pull requests in the app.** The Git panel and the chat header can create a pull request for the current branch, or commit, push and create one in a single step: the title and description are written from the branch's commits and diff, and you can edit them, pick the base branch (the repository's default first) and make it a draft. The branch is published or pushed first when needed. If you are on the default branch, the dialog suggests a new branch name to create; if the branch already has a pull request, it shows that one. The new pull request appears on the chat and in the sidebar right away. A new **Pull Requests** page (sidebar, or **Pull Requests** in the command palette) lists the open pull requests of your projects with Mine, Review requested and All open filters, search, checks and review state. Opening one shows its description, checks, changed files and conversation, and lets you comment, approve or request changes, merge with a method the repository allows (optionally deleting the branch), close or reopen it, open it on GitHub, **Work on this PR** in a new chat on a worktree of its branch, or **Ask the agent to review** it in a read-only chat. A pull request from a fork opens in an untrusted folder, so its hooks and tools run only after you have read it and trusted the folder. Everything goes through your GitHub CLI login (`gh`); without it, or signed out, the app says what to install or run.

- **Wake a chat on CI failures and reviews.** Turn on **Wake on CI failure or review** from a chat's pull request in its header. When a check fails on the latest commit, a collaborator on the repository (or a review bot) reviews or comments, or the branch stops merging cleanly, the chat gets a message with the details (for a failed GitHub Actions job, the end of its log) and starts working; if it is busy, the message waits in its queue. Your own comments never wake it, a chat is woken at most once every ten minutes and twelve times a day, and watching stops when the pull request is merged or closed. Wake-ups are turned on from the desktop app.

- **Automations.** **Scheduled** in the Agent sidebar (or Ctrl+Shift+A) now opens an Automations page instead of the hooks settings. An automation runs a prompt in a trusted project with the provider, model, reasoning level and permission preset you choose, in the project folder or in a new Git worktree for each run: once, every few minutes or hours (at least every 5 minutes), daily at a time on the weekdays you pick, on a cron expression, or whenever its webhook URL is called. Each run starts its own chat named after the automation and the date, which says it came from the automation; the page shows the next run, the last 50 runs with a link to each chat, and lets you run now, pause, resume, edit and delete. A run missed while the app was closed runs once at the next start, and a run that comes while the previous one is still going is skipped and listed. Webhook URLs carry a random token (**Rotate URL** replaces it), accept JSON, form or text bodies up to 256 KB, can check GitHub's `X-Hub-Signature-256`, are rate limited, keep a log of the last 50 deliveries, and put request values such as `{{body.pull_request.title}}` into the prompt as clearly marked untrusted data. The page lists the URL for each address Remote Access offers, or says that only this computer can reach it while Remote Access is off. See [Automations](docs/automations.md).

- **Bring your Claude Code and Codex conversations.** Setup has a new step after the CLI check, and Settings → General → Chats & History has **Import from Claude Code and Codex**: both list the conversations those CLIs keep on this computer (the newest 200 of each), grouped by project, so you can pick whole projects or single chats and import them with a progress bar. Each becomes a chat in the project of the folder it ran in, or a chat without a folder when that folder is gone, with its prompts, replies, the reasoning the CLI showed and its tool calls in short form; system prompts and hidden reasoning stay out. A note at the top says where it came from. Continuing an imported chat resumes the original Claude Code or Codex session when it uses the same CLI home and folder; otherwise the earlier messages go along as context. A conversation can be imported only once, and sessions that BetterC0de's own chats ran aren't offered. Import is available in the desktop app only.

- **A real terminal on the desktop.** The terminal panel now runs your shell interactively instead of one command at a time, so `npm run dev`, vim, ssh, Ctrl+C and anything else a terminal does work. Each chat has its own terminals, started in its folder or worktree, in the bottom panel or a pane's Terminal tab: `+` opens another tab and its chevron picks the shell (cmd, PowerShell, Git Bash, WSL, bash or zsh), a double-click renames a tab, and Ctrl+D or Ctrl+Shift+D splits the focused terminal right or down, up to four per tab, with dividers you can drag. Terminals keep running while the panel is hidden or you switch chats, tabs or panes; closing one ends it, and asks first while something still runs. After a window reload they show as ended, with **Restart**. Selecting text copies it, Ctrl+Shift+C and Ctrl+Shift+V copy and paste (Ctrl+V too on Windows), right-click pastes (or copies a selection), Ctrl+click (Cmd+click on macOS) opens web addresses, and the colors follow your theme, including an imported theme's terminal colors. Shift+Tab and Alt with the arrow keys go to the shell while it has focus, and Ctrl+D splits instead of ending the shell, so type `exit` for that. On macOS the splits are Cmd+D and Cmd+Shift+D, and Ctrl chords such as Ctrl+D, Ctrl+R and Ctrl+W stay with the shell. Ctrl+` and Ctrl+J still show and hide the panel, and programs that ask the terminal for its cursor position or colours get their answer even while you aren't typing. The desktop can now run 12 terminals at once instead of 4, and typing no longer counts against the limit for running commands.

- **Visual replies.** Agents can answer with a live page, such as a chart, table, diagram or UI mockup, and the chat shows it right in the conversation once the agent has finished writing it. The page follows your light, dark or imported theme and grows with its content up to a scrollable height; its toolbar switches between the page and its code and offers **Copy HTML**, **Save as file** and **Full screen** (Escape closes it). Ordinary HTML code blocks get a **Preview** toggle next to Copy. Pages run in a sandbox without access to the app or your data and can load scripts, styles and fonts only from a few public CDNs. Turn it off in Settings → Chat → **Visual Replies**; agents then aren't told about it and such pages show as code.

- **Find in chat.** Press Ctrl+F (Cmd+F on macOS) in a chat, or choose **Find in Chat** in the command palette, to search the open chat. A small bar at the top right of the conversation shows "3 of 12", with previous and next, **Match case** and close; Enter and Shift+Enter (or F3 and Shift+F3) move between matches and Escape closes it. Matches are highlighted in your messages, the replies and recorded plans, with the current one in a stronger colour, and the chat scrolls to it. It searches the whole chat, including older messages that aren't loaded yet: going to one of those loads that part of the history. Results update as new messages arrive, and past 1,000 matches the count reads "1000+". Ctrl+F in the code editor and the browser preview still opens their own find, in a terminal it stays with the shell, and Ctrl+Shift+F still searches across chats.

- **Compare models.** In a new chat, Shift-click or Ctrl-click (⌘-click on macOS) models in the model menu to send one prompt to up to four models at once, each with its own reasoning level. The model chip shows "3 models" with their logos, and a click without a modifier goes back to one model. Sending opens one chat per model with the same prompt, attachments and permission level, titled after the model ("Fix login · GPT-5"). In a Git repository each chat gets its own new worktree; in a folder without Git you're asked first, because the chats would edit the same files. The first chat stays open while the others run in the background, and a **Compare** switcher in the chat header (with a marker in the sidebar) jumps between them and shows how each one is doing.

- **Edit a message, fork from an answer, merge a fork back.** Hover one of your messages and choose **Edit and resend** (also in its `…` menu) to change it in place: Enter sends, Escape cancels, and its attachments go along unless you remove them. The chat goes back to just before that message, the agent forgets the later turns, and the edited text goes out as a new turn. When the agent changed files after that point you choose **Keep file changes** or **Revert files too**, which restores the folder from its checkpoint and says why it is unavailable outside Git or without a checkpoint; a running turn is stopped first, after you confirm. **Fork from here** under an answer starts a new chat with the history up to that answer, folded under its parent like `/fork`, which now also takes a message number as `/messages` lists them. A forked chat shows which chat it came from, and **Merge back** (or `/merge-back`) sends the parent the fork's last answer and the files it changed as a new message, queued if the parent is busy, and opens the parent. Forks work in the same folder or worktree as their parent.

- **Steer a running turn, and edit the queue.** While the agent works, a message can go into the running turn right away so the agent changes course, instead of waiting for the turn to end. Settings → Chat → **While the agent works, Enter…** chooses whether Enter queues the message (the default) or steers, and Ctrl+Enter (⌘Enter on macOS) does the other one; the send button and its tooltip show which. Codex takes the message in the middle of its turn. Other agents can't, so for them steering stops the current step and sends the message as the next turn, and the tooltip says so. A steered message shows in the chat as yours, at the moment you sent it. Queued messages get **Steer now** and a menu to edit them in place (text, attachments and tagged elements; Enter saves, Escape cancels), move them up or down, or remove them. Drag a queued message to reorder the queue, and press Alt+↑ in an empty composer to edit the last one. The queue is still saved on this computer and pauses after a restart, and a message you are editing waits until you're done.

- **Chats resume by themselves after a usage limit or a restart.** When a turn stops because the usage or rate limit of Claude Code, Codex or an API key was reached, the sidebar shows the chat as **Limited · resets 14:30** and a card above the composer offers **Resume at 14:30**, **Don't resume** and **Resume now**. With Settings → Chat → **Resume chats stopped by a usage limit** on (the default), BetterC0de sends "Continue." shortly after the reset, or your first queued message instead when this window has one; without a reset time it tries after 30 minutes, 1 hour and 2 hours. Limited again, it waits for the new reset, and it stops after three tries in a row. Sending a message yourself, pressing Stop or choosing **Don't resume** cancels it, and a scheduled resume survives a restart. **Continue running chats after a restart** (also on by default) picks up a chat whose turn was running when the app or its backend quit or crashed: at the next start it gets "The app restarted while you were working. Continue where you left off." once, if its agent can resume the session. A chat that was waiting for your approval waits for you instead. Messages BetterC0de sends on its own show as a note in the chat.

- **Chat status and pull requests in the sidebar.** Task feed cards show their branch's pull request next to the branch (`#number` in the colour of its state: open, draft, merged or closed). In the project list each chat shows its state on the project's guide line: working, waiting for you, its pull request, or idle. Hovering a chat in either layout opens a card with its branch, pull request (opens on GitHub), worktree and model. Pull requests are read through your GitHub CLI login (`gh`), once per repository every two minutes; without `gh` the sidebar looks as before.

- **Settings is a page.** It opens in the main area like Usage, with a back arrow to the chat and the sections on the left, instead of a large dialog over the app; Escape also returns to the chat. **Reset settings** under General works again: its confirmation only appeared when the Docs tab was open. The section list has a search field and groups (App, Agents, Access & Privacy, More), and Compatibility no longer shares the Plugins icon. The page grows with the window, so it stays readable on large displays. Settings are sorted by topic instead of one long General tab: General keeps updates, chat history and reset; Appearance has the Dark / Light / **System** mode (System is new and follows the OS) next to the themes, colors, typography and motion; Layout has the panels and the sidebar width; Chat has the message text and splits the former Behavior list into responses, reasoning, tool output, diffs and context; Notifications & Sound and Privacy & Diagnostics (with the backend logs) have their own tabs. `/settings layout`, `chat`, `notifications`, `privacy` and `permissions` open them, and the sidebar's provider update link now opens Providers instead of General.

- **Providers settings are clearer and work as shown.** Providers are grouped into CLI accounts, API keys and Local models, each with its logo (Claude Code vs. Anthropic API, Grok CLI vs. xAI API), a CLI / API key / Local chip and a live status. Fixes along the way:
  - **Recheck** really re-detects a CLI instead of returning a 30-second-old result, and Cursor now shows its real sign-in state instead of always "not signed in".
  - CLI cards no longer show "Installed v" without a version or "Signed in (cli)", and they show the signed-in account when the CLI reports one; install and login commands render as code, and Cursor's login hint is `cursor-agent login`.
  - The DeepSeek card is gone: there is no DeepSeek backend, so its key was saved and never used (DeepSeek models remain available through OpenRouter).
  - LM Studio shows whether its local server is running and how many models are loaded, instead of a Server URL field the backend ignored, and its no-op Custom/Visible Models rows are gone; OpenRouter's no-op Visible Models row too.
  - OpenRouter's key dot resets on Clear, and a rate limit or network error reads "couldn't verify" instead of "key invalid".
  - "Open provider console" also works in a paired browser, a failed provider list shows Retry instead of "Loading providers…" forever, and failed instance refreshes or updates show a message.
  - Model Visibility uses the same closed cards: each provider shows its logo, how many of its models the picker offers and its own switch, and opens to its models with Show all / Hide all; duplicate context and tier labels are gone.
  - Every provider is a card that starts closed: logo, name, CLI / API key / Local chip, status and a one-line summary (the CLI's sign-in and version, or LM Studio's server) at a glance, and a click opens its settings. API providers have their enable switch on the card itself.
  - **CLI instances** are compact cards instead of a column of unlabeled fields: logo, name, status, version and what each setup discovered at a glance, with update, switch and refresh on the row. A click opens a labelled form (name, accent color, binary, home paths, extra models as chips, environment variables with a secret toggle); **Add instance** is a menu, a new instance opens ready to fill in, and removing or resetting an instance asks first.

- **Mode switch in the sidebar footer.** Agent, Editor and Canvas sit in a small sunken bar, one click each, instead of a dropdown; the active mode sits on a raised chip with its icon in the mode's colour (violet Agent, blue Editor, rose Canvas) and shows its name when the sidebar is wide enough. Agent has an AI sparkle icon and Canvas an artboard instead of the robot and the palette. Arrow keys switch modes and right-click still opens a mode in a new window. On a narrow sidebar the footer no longer overlaps or cuts off its buttons: it hides the mode's name, then the account name, then the avatar.

- The sidebar's project list is tighter and clearer: chat titles start under the project name instead of 22px further in, a guide line ties them to their project with a mark at the open chat, an open project shows an open folder and its chat count, the row menus appear on hover or focus, and "Show N more" says how many chats are folded.

- The Edit, File, View, Window and Help menus sit in the centre of the title bar as toolbar-sized rounded buttons, and the project name moved to its right side. Switching to Editor from the View menu now opens the file tree and, without a project folder, the folder picker, as the sidebar footer already did.

- Editor mode uses the same frame as Agent mode: code and chat are dark cards on the shell with even 8px gaps, the empty state without a folder no longer runs into the sidebar, and the code editor background matches its card. In Editor and Canvas the left sidebar now runs on from the title bar on the shell surface like Agent mode's, instead of sitting in its own card, and all three modes share one sidebar width (the same range and the same 15% widening above 1080px) that no longer jumps when you switch modes. The footer is the same size in every mode, so the mode switch stays under the pointer. The Files, Search, Git, Diff and Code Map tabs sit in a slightly raised bar whose flat active fill slides to the selected view, instead of a sunken pill on a grey track. Clicking a file in the file tree or in Recent Files opens it in its own tab next to the open ones, instead of an italic preview tab that the next click replaced.

- The compact composer has a context ring between the model chip and the microphone. Hovering, focusing or clicking it shows how full the context window is as a large percentage with “35K of 950K tokens”, a segmented meter, the remaining and total processed tokens, and who compacts the context: the provider when it does so itself, otherwise BetterC0de. A status reads Plenty of room, Filling up (amber, from 80%) or Almost full (red, from 95%), and the ring and meter take the same color, and the numbers come back after a reload.

- The composer shows Markdown as you type or paste it: bold, italic, strikethrough, inline and fenced code, headings, quotes, lists and links are styled while the syntax stays visible and dimmed, so the caret and selection still line up. Sent messages keep these styles with the styling syntax hidden; link targets, fences and backslashes remain visible.

- **Pin, snooze and select chats in the sidebar.** Every chat menu (also on a right click) has **Pin** and **Snooze**. Pinned chats stay at the top of all three chat lists in the order you drag them into, and `/pin`, `/pins` and `/quick-switch` now use the same list, which is saved with your settings. Snooze a chat for 1 hour, 3 hours, until tomorrow 9:00, until next Monday 9:00 or until a time you choose: it leaves the list until then and comes back at the top marked **Back**, or sooner when it gets a new message, needs your approval or finishes a turn. Snoozed chats wait in a **Snoozed** section at the bottom, where you can wake them early. Ctrl/Cmd+click and Shift+click select several chats for a bar with Pin, Snooze, Move to folder, Archive and Delete, and dragging a selection into a folder moves them all.

- **Undo in the chat list.** Archiving, deleting, pinning, snoozing, moving chats in and out of folders and removing a folder show a toast with **Undo**, and Ctrl/Cmd+Z undoes the last of these changes while you are not typing. A deleted chat disappears at once but is removed only after a few seconds, so Undo really brings it back.

- **Archived chats.** Settings → General → Chats & History and the Chat list menu at the top of the sidebar open your archived chats, with a search and a project filter. Read a chat there without restoring it, restore it, or delete it.

- **Drafts and quick jumps in the chat list.** A chat with an unsent message shows **Draft**, and a new chat you have started typing in appears in the list. Ctrl/Cmd+1…9 opens the first nine chats of the sidebar, pinned ones first; hold Ctrl/Cmd to see the numbers. With split panes, Ctrl+1…8 still switch panes.

- **Merged pull requests settle.** In Task cards and Compact list, a chat whose pull request was merged or closed moves to **Inactive** right away instead of after a day.

- **Chat folders in the compact list.** Create your own folders with the folder button at the top of the compact chat list, or with a chat's **Move to folder** menu. Folders stay pinned above the other chats, and their chats stay where you put them instead of moving by date or going inactive. Drag a chat onto a folder to file it, between two chats to place it, or back onto the list to take it out; drag folders up and down to reorder them. Each folder folds away, and its menu renames, moves or removes it (its chats stay). Folders are saved with your settings.

- **Compact chat list and inactive chats.** The list icon at the top of the Agent sidebar now opens a menu with three layouts: Folder list, Task cards and the new **Compact list**, where every chat takes two lines: its state and title, then repo, branch, pull request and model. It keeps the project filter, the newest-first order and the hover card of the task cards. In Task cards and Compact list, chats untouched for a day move to an **Inactive** section at the bottom: dimmed, with the project's initials, the title and the age, and beneath them the same repo, branch, pull request and model as in the compact list, scrolling on its own past 300px with a slim scrollbar, and it folds away with one click. A chat that is working or waiting for you stays on top.

- **Tailscale HTTPS for Remote Access.** Settings → Remote Access has a Tailscale card: whether Tailscale runs on this computer (with this machine's name and tailnet address, or what is missing: not installed, not signed in, disconnected, the service not running), **Check again**, and **Tailscale HTTPS** as the recommended switch. Turning it on publishes the desktop as `https://<machine>.<tailnet>.ts.net` and waits until the name answers as this desktop while Tailscale issues the certificate; the address then sits under the switch, ready to copy, and becomes the recommended pairing link. MagicDNS or HTTPS certificates being off, and a tailnet that has to allow Serve first, each come with a button to the page that fixes it. A new **Local network** switch lets Remote Access run on Tailscale HTTPS alone: the backend stays on `127.0.0.1`, so nothing listens on the Wi-Fi and the firewall is never asked. The mapping is removed when the app quits and re-applied at the next start.

- Picked page elements read at a glance in the composer and in sent messages: each chip shows an icon for what the element is (heading, image, link, button, text…), its mention and label, and an image without a label shows its size ("@Img 1200 × 630") instead of repeating "img". The "Details" text gave way to a small chevron; clicking a chip still opens the details.

- **A real browser in the workspace panel, also without a folder.** It has tabs in the panel header, a start page with a search field and your recent pages, favorites (the star in the address bar) and a history panel with search, grouped by day. Typing words instead of an address searches the web. Tablet and Mobile now show the page at the device's real viewport (768×1024 and 375×812), scaled down to fit the panel with the zoom shown above it, and with a tablet or phone user agent, so breakpoints and mobile site versions appear as on the device; before, they only narrowed the page and did nothing once the panel was narrower than the device. The navigation bar is one quiet row in the panel and in the editor preview, with the element inspector, console, device sizes and DevTools as buttons right next to Select/Browse; a new tab starts on the start page instead of localhost:3000.

- **Usage, redesigned, with Cost, Tokens and Limits.** One page shows Claude Code and Codex together instead of one provider per dropdown. **Cost** and **Tokens** open with a large chart of the chosen range (7 days, 30 days, 90 days or all time, built with EvilCharts on Recharts): its total, the change against the previous period, provider chips that show or hide each series, and a figure that follows the day under the pointer with each provider's part; a strip sums sessions, active days, the daily average and the peak day. Provider cards show each share as a ring with a sparkline, top model and cache hit rate. **Where the tokens go** breaks the tokens into cached input, cache writes, uncached input and output next to what the cache saved; **Top models** ranks every model, **Weekly rhythm** shows the busiest weekday and **Streaks** the current and longest run of active days, followed by the activity calendar, highlights and where the numbers come from. **Limits** opens with one sentence on the tightest window and when it is back to full, next to a countdown to the next reset; each provider's windows are concentric rings beside their numbers, **Resets ahead** places every coming reset on a timeline, and **Pace** warns when the rate so far would use a window up before it resets. The sidebar's gauge button opens it, and it updates itself every 30 seconds while open. The backend now prices each day (Claude Code from its transcripts, Codex per session) and reports cache savings, and model lists show up to 20 models per provider.

### Changed

- The image-generation model and the Codex and Claude commit-message models are settings, with the previous models as defaults.

- Unsigned Windows and macOS builds and Linux deb, rpm and pacman packages check for updates and offer a download link instead of failing silently; Settings → General → Updates shows the version and update status. AppImage keeps automatic updates.

- The app keeps a rotating log in the data directory's `logs` folder, available through **Open logs folder** in Settings. Backend server errors are logged with message, stack and request id, with secrets redacted.

- `npm run package` and the `build:*` scripts build for the current machine through the same release-check pipeline as CI, including the packaged-app smoke test.

- The app is about 12 MB smaller: code highlighting in chat answers no longer ships a second copy of every language grammar. The build's budget for the startup script is 2.25 MB, up from 1.75 MB, to fit this release's new features.

## [0.1.0-beta.6] - 2026-10-01

### Added

- Anthropic, OpenAI, and Grok API providers support ordered encrypted backup keys, per-key checks and recovery status, and automatic recovery before a response starts. Provider settings group API access, CLI accounts, and local models and expose account-backed model visibility.

## [0.1.0-beta.5] - 2026-09-30

### Fixed

- Windows provider cleanup allows busy process-tree termination to finish and retries a partial Codex tree traversal once while its root is still alive, avoiding unnecessary cleanup quarantine under load.

### Added

- Linux AppImages include AppStream metadata with the BetterC0de website image, so the AppImage catalog can show the project overview instead of the first-run onboarding capture.

## [0.1.0-beta.4] - 2026-09-26

### Fixed

- **Cursor CLI detection and models.** Native Windows installs are found without adding the CLI to `PATH`. Cursor's available models and options come from its signed-in ACP session, with account-specific cached results; provider refresh rechecks them. Model selection uses the exact ACP value, and stable CLI channels are no longer rejected by a fixed gate.

- **Slow Cursor ACP starts no longer immediately disable the provider.** Cursor and Grok ACP session starts and stops use longer bounded deadlines, and stopping a provider cancels a session that is still starting before it can leave a late process behind.

### Added

- Successful merges to `main` now prepare and tag the next shared version after CI passes, then run the full Release workflow before publishing. The `Unreleased` section becomes that version's release notes.

- Agent mode can open the existing Browser Preview in the right workspace panel, with navigation, element selection, inspector, console, and visual changes routed to the focused chat.

- **Account-backed model catalogs.** Claude, Codex, and Grok CLI models come from each logged-in CLI; Claude API, OpenAI, and xAI models come from the configured API account. Catalogs refresh every 15 minutes, can be refreshed manually, and keep the last successful account-specific list. Claude API is available again as a separate picker provider, and Claude Opus 5.5 supports its 1M context and adaptive thinking with medium default effort. Existing chats keep a withdrawn model ID visible until another model is chosen, and favorites remain saved while a model is unavailable.

## [0.1.0-beta.3] - 2026-09-25

### Distribution and known issues

- Desktop installers remain unsigned. Windows and macOS users install updates manually; see [code signing](docs/development/code-signing.md) for first-launch steps.
- BetterC0de Remote is built and tested in CI, but its APK and TestFlight build are not published until mobile release credentials and distribution are enabled.
- `npm audit --omit=dev` reports 14 moderate findings in the Expo and Expo Router dependency tree, with no high or critical findings. The locked mobile dependencies remain in this beta; address the findings with a separate mobile dependency update.

### Fixed

- **macOS CLI discovery.** Finder-launched builds can resolve installed Claude, Codex, and Grok command-line tools when the app receives a minimal `PATH`, including normal turns and provider handoffs.
- **macOS Apple Silicon downloads contain an Apple Silicon build.** In 0.1.0-beta.2, `BetterC0de-0.1.0-beta.2-arm64-mac.zip` and `BetterC0de-0.1.0-beta.2-arm64.dmg` contain the Intel (x86_64) app. The target configuration overrode the build's architecture flag, so each Mac build job packaged its one app under both architectures' names, and the Intel job's files are the ones that were published.
- **macOS update metadata lists both architectures.** `latest-mac.yml` was taken from whichever Mac job uploaded last; it is now merged from both, and every entry is checked against the published file's sha512 before release.
- **Start-up failures explain themselves.** When the background service cannot start, the dialog shows the lines the service printed and what to do (reinstall the matching build, rebuild native modules, free disk space, fix folder permissions), instead of only "Failed to start backend: Node backend exited (code=1 signal=none)".
- **Building from a symlinked directory.** `npm run build:backend` refused a checkout reached through a symlink, such as one under macOS `/tmp` or a linked home directory. Symlinks inside the workspace are still refused.
- **Phone app dependencies.** Two versions of `react-native-gesture-handler` (2.31 and 3.1) were installed side by side, so the app linked one native version and could bundle the JavaScript of the other. The monorepo now resolves a single 2.31.x.
- **Remote access documentation.** It described a separate switch for file access, which does not exist: a full session can read and change files, and only the terminal needs **Allow terminal from remote devices**. `.env.example` listed the BetterC0de provider's server login under remote access.
- **Windows installer checksum.** The installer is named `BetterC0de-Setup-<version>.exe` locally, in the release and in the checksum file. The checksum file used to list a name with spaces that did not exist in the release.
- **Phone app: all chats.** The chat list stopped at the newest 100 chats; it now loads older ones on request. Long chats load 200 messages at a time, with earlier messages on request.
- **Phone app: screens no longer jump back every minute.** The periodic session check replaced the pairing whenever the desktop updated the device's last-seen time, which sent the file browser back to the project root and reloaded the open chat.
- **Phone app: Stop stops the agent that is running.** It used to target the model chosen in the picker, or OpenAI, instead of the provider running the turn.
- **Phone app: Remote Access turned off on the desktop.** The app deleted its pairing and called it expired. It now says that Remote Access is off, keeps the pairing, and asks to pair again only when the desktop reports that it signed the phone out.
- **Phone app: read-only sessions.** A session that may only watch offered to send and approve, then failed with HTTP 403. It now shows chats and pending approvals without the controls, and says why.
- **Phone app: errors are shown.** A chat that failed to load read "Ready for first prompt", Projects showed an empty list, and the file viewer spun forever; each now shows the error and a retry. Binary files are no longer shown as text.
- **Phone app: signing out.** When the desktop could not be reached, signing out forgot the pairing on the phone and left the session active on the desktop. The app now keeps the pairing and offers to forget it on the phone only.
- **Phone app: a message sent again arrived twice.** After a send timed out, sending the text again made a second message with a new id. Retry now resends the same message, which the desktop recognises. The app also waits as long as the desktop does (up to 210 s) for a message whose chat is first compacted, instead of giving up after 20 s.
- **A chat's worktree mode is recorded where the worktree is made.** Creating, resetting or removing a chat's worktree left its env mode as the client that asked had last written it; a chat given a worktree by another client could read as local. The desktop's backend now sets it together with the worktree's path and branch.
- **Phone app: messages went out without the desktop's preparation.** The desktop runs its **on message send** hooks before each of its messages and gives the turn a system instruction (the mode and permission preset, the project, your skills, MCP servers and subagents, and the project's permission rules); messages from the phone got neither, only your rules and the project's rule files. The desktop now prepares them the same way: a hook that fails stops the message, and the phone says which hook and what it printed.
- **A commit of nothing says so.** With nothing staged, `POST /api/v1/git/commit` answered HTTP 500 "git commit failed": git exits with an error then, which ended the request before the desktop's own check. It now answers 400 `git_nothing_to_commit`, "Nothing to commit — stage changes first or modify a tracked file.", which the desktop's git panel shows too.
- **Phone app: long diffs.** A chat's changes showed at most 500 lines of a diff. Each turn's and checkpoint's diff now lists its files, and a file opens in full.
- **Windows: ending a terminal no longer puts the backend into an emergency drain.** When two teardowns of the same terminal overlapped (the app quitting while a paired device's terminals ended, for example), the second found the processes already gone, and the backend counted that as a process tree it could not end: it refused new work until it restarted. A shutdown also waited only half a second for Windows to report a force-ended terminal's exit, which it can take more than a second to do, and then kept the database open.
- **Phone app on Android: the keyboard no longer covers the message box.** The app draws edge to edge on Android, where the window no longer shrinks for the keyboard, and only iOS moved the message box and the pairing form above it: on Android the keyboard covered Send and Connect. The menu sheets now make room for the keyboard too, on both platforms: it covered the model search.
- **Phone app: smaller fixes.** File search keeps the desktop's ranking. A reply ends when its own turn ends, not by comparing the phone's clock with the desktop's. After a reconnect the app checks the session at once instead of keeping the composer disabled for up to a minute.

### Added

- Contributor entry points for coding agents, a brand/UI/theme contribution guide, and a fast CI check that keeps desktop light, dark, built-in, and imported theme tokens in sync.
- `npm run release:check`: one command from a clean `npm ci` through lint, type-checks, all test suites, the production build, packaging, a launch of the packaged app, the installers, and an install → launch → uninstall test of the installers on a clean machine.
- `npm run mobile:check`, part of the `release:check` build step: checks the phone app's configuration (identifiers, versions, network policy, Android ABIs), that its native dependencies match the Expo SDK without duplicates, and that the Android, iOS and web bundles build.
- The phone app has its own icons and splash screen, rendered from the desktop logo (`npm run mobile:icons`).
- The desktop describes its protocol to paired devices (version, the oldest phone app it serves, and what it offers the device) in the bootstrap, pairing and WebSocket responses, and asks a phone app that is too old to update instead of failing with "Invalid backend response". **Paired devices** shows which app and version each phone runs.
- Every refusal a paired device can receive names a `code` (see "Phone app and desktop versions" in `docs/remote-access.md`).
- `GET /api/v1/threads/:id` returns one chat with its session state, also to read-only sessions.
- The phone app has a demo mode (**Try the demo** on the pairing screen, or `betterc0de://demo`): sample projects, chats and files, and a reply that streams and asks for approval, without a desktop and without network access.
- The phone app shows **Update BetterC0de Remote** when the desktop needs a newer app, or asks to update the desktop when it is too old for the app, and keeps the pairing for after the update. Its connection badge distinguishes live, connecting, reconnecting, offline, Remote Access off, watch-only and demo.
- **Paired devices** on the desktop shows the phone's model (for example "Pixel 9"), instead of "iPhone" or "Android" for every device.
- Screen tests for the phone app (Jest with Expo's preset and React Native Testing Library), and `npm run test:e2e:remote`, which runs the app's network client against a real desktop backend and checks that the demo answers like a real desktop. Both are part of `release:check`.
- The phone app is built and tested as users get it. `npm run mobile:apk` builds the Android APK and checks it: the signer, version, SDK levels and permissions, native libraries that load on 16 KB page devices, and the size. It then runs device tests on an emulator: the pairing screen and the demo from start to exit, driven by Maestro. `npm run mobile:ios:sim` builds the iOS app for the simulator on a Mac and runs the same tests. `release:check` runs both where their toolchain is installed (`--mobile`), and CI runs both on every push. See `docs/development/mobile.md`.
- Releases can carry the phone app: `BetterC0de-Remote-<version>.apk`, signed with the release key and checked by the release assembly against the pinned certificate, and a TestFlight build that EAS starts once the release is published. It is switched on once the keys and accounts are set up (`docs/release-checklist.md` → The phone app); until then releases carry the desktop only.
- The phone app sets each chat's permission preset (Ask first, Auto-edit, Auto Mode, Read-only, Bypass Permission) and mode (Agent, Plan, Ask / Read-only) like the desktop's composer, with the desktop's warning before Bypass. Every message carries the chat's choice; a change during a reply switches the running turn where the provider can, and otherwise says that it applies to the next message.
- The phone app queues messages written while the agent works and sends them in order when the reply ends, by the desktop's rules: up to 30 per chat, paused after a failure or a restart, with Resume and a remove button per message. The queue stays on the phone until it is sent, and signing out deletes it.
- A message the phone app could not send stays in the chat with the reason and **Retry**, or **Send as new** when the desktop will not take that message again, and **Delete**.
- The phone app shows which chats wait for an answer: in the chat list ("Waiting for you · 1 approval"), as a badge on the **Chats** tab, and as a line in every other chat that opens the waiting one. An approval answered on the desktop disappears from the phone at once, and after a reconnect the app catches up on what it missed.
- The phone app offers **Always allow** on tool approvals, for this session, this project or all projects, like the desktop, and shows the exact rule before the desktop stores it. It is not offered when no narrow rule exists (a chained command, for example) or while the chat's preset is Read-only.
- The phone app shows the agent's tool steps while it works, and a provider handoff as the desktop does ("Context Compacted", with the summary), instead of the internal handoff messages.
- Chats can be renamed from the phone app, and the desktop and every other paired device show the new name at once. `POST /api/v1/threads/:id/title` changes only the title and sends it to all clients as a `thread.metadata` frame; desktops announce it as the `threads.rename` feature, and the app offers Rename only on those. Before, a desktop that wrote its own copy of a chat's metadata back would have undone a rename made elsewhere.
- Chats can be deleted from the phone app. It asks first, like the desktop, and says when the chat's worktree is removed with it, together with any changes there that are not committed; the desktop's own question does not mention this.
- The phone app starts a chat in its own git worktree, on a new branch from the branch you pick (**New worktree chat** under a project), and restores a checkpoint: **Restore checkpoint** under a reply returns the chat and the whole project folder to the end of that turn, after the desktop's warning of what it discards. It is offered where the desktop recorded a checkpoint that is ready.
- Messages from the phone app can carry photos, from the photo library or the camera, like the desktop's attachments; a message may be photos alone. The phone encodes each photo again (JPEG, at most 1568 pixels on the long edge), which leaves out the camera's metadata, location included, and fits several into one request to the desktop. It says when a photo does not fit, and a queued message keeps its photos. Chats show photos as thumbnails that open full screen. Whether the agent sees them depends on the provider, as on the desktop: Claude Code gets only their names.
- The phone app has source control, like the desktop's git panel, for a chat's folder or a project: the branch and its remote with Fetch, Pull and Push (or Publish for a new branch), a commit box whose **Generate** asks the desktop for the message and can be cancelled, the staged, changed and untracked files, a file's diff where each change can be staged, discarded or unstaged, branches to switch to or create, and the latest commits. It asks in the desktop's words before it pushes, pulls, switches branch or discards, and also before it discards a single change, which the desktop does without asking. Read-only sessions get no source control. In the demo, each project is a repository with changes to review.
- The phone app changes a chat's files: **New file** and **New folder** in the folder shown, and **Rename** and **Delete** beside each file and folder, with the desktop Explorer's question before deleting. A new file is never written over an existing one. Its search also finds text in files, with the desktop's options (match case, whole word, regex, the files to search), and opens a match at its line.
- The phone app edits files: **Edit** on a file opens a code editor (CodeMirror 6, with highlighting for JavaScript, TypeScript, JSON, Markdown, CSS, HTML, Python and YAML). **Save** sends the SHA-256 of the file the edits were made on, so the desktop refuses a save when the file changed there meanwhile; the phone then offers **Compare** (the desktop's version against yours), **Take desktop's** or **Overwrite**. A file keeps its line breaks (CRLF stays CRLF). Unsaved edits stay on the phone as a draft, at most a second behind the typing and on every way back, and are offered again. Files over 1 MB, binary files, read-only sessions and desktops that cannot tell a file changed get no editor. The editor's page runs in a WebView that loads nothing: it is bundled into the app (`npm run mobile:pages`), and its Content-Security-Policy allows no requests.
- The phone app has a terminal: **Terminal** in a chat's menu opens the desktop's shell in the chat's folder, when **Allow terminal from remote devices** is on. A row of keys adds what a phone keyboard lacks (Esc, Tab, Ctrl and Alt, arrows, Home/End, Page Up/Down), and VoiceOver and TalkBack read the output. The terminal keeps running on the desktop when the phone loses its connection, and the phone picks up where it left off, without output lost unnoticed or input run twice; after 15 minutes without the phone it ends. It uses the desktop's WebSocket (`terminal.ws`, see "Terminals for paired devices" in `docs/remote-access.md`). The desktop's own terminals are never shown on a phone.
- **Paired devices** on the desktop shows how many terminals each device runs, and **Close terminals** ends them while the device stays paired. The desktop's log records which device opened a terminal where, and when and why it ended, never what was typed or shown.
- `/api/v1/workspace/read` returns the file's SHA-256, size and whether it is valid UTF-8; `/api/v1/workspace/write` accepts `expectedSha256` and refuses to overwrite a file that changed since it was read.
- CI runs `release:check` on Linux x64, Windows x64, macOS arm64 and macOS x64 for every push and pull request, and the source checks on Node 24.
- The Linux `.deb` is installed with apt and started with the Chromium sandbox on in CI; the `.rpm` is installed in a clean Fedora container.
- A pre-push hook runs `release:check` before a release tag is pushed.
- Documentation of the unsigned-release policy and what users see (`docs/development/code-signing.md`), and this changelog.

### Changed

- Releases are published only after every platform passed, from one verified set of files. A failed platform no longer leaves a partial release behind.
- Releases carry a single `SHA256SUMS.txt` instead of one checksum file per platform.
- Releases are unsigned by decision; the Release workflow no longer passes signing secrets.
- Node.js 22.23.2 is the pinned build toolchain (`.nvmrc`). Supported for development: Node 22.15+ and Node 24.
- The phone app (BetterC0de Remote) carries the desktop's version and is released with it. iOS builds are numbered `X.Y.Z`, because the App Store accepts no prerelease suffix; Android builds get a version code that grows with every release, prereleases included.
- The phone app's native projects are generated from `apps/mobile/app.config.ts` with the SDK 56 template pinned (`npm run mobile:prebuild`); `expo` 56.0.16 bundles the next SDK's template. Android release builds must be signed with a key from the environment and fail without one, instead of falling back to the template's debug key.
- The iOS app's network policy names what it needs, local networking and Tailscale `ts.net` host names, instead of allowing arbitrary plain-HTTP loads, a setting iOS ignores when local networking is also allowed. Its permission prompts are in English.
- A local `npm run build:mac` builds only for the architecture of the Mac it runs on, like the CI jobs. It used to also emit the other architecture's file names from the same app.
- The phone app's interface is in English throughout; it mixed in German labels and German date formats. Dates and file sizes follow the device's locale.
- The desktop's permission presets, Bypass warning, chat modes and message queue come from `@betterc0de/schema`, which the phone app uses too; the desktop behaves as before.
- So do the desktop's "Always allow" rules, its tool steps built from activities, its provider-handoff presentation and its provider names; again the desktop behaves as before. The "Always allow" rules gained tests of their own: which commands and paths may be remembered, and that a provider's unscoped suggestion is never stored.
- The desktop's system instruction, the helpers that gather its skills, MCP servers and subagents, and its hooks' environment come from `@betterc0de/schema`, where the desktop's backend uses them for messages from the phone; the desktop behaves as before.
- The desktop's diff parser and what a generated commit message is based on come from `@betterc0de/schema` (`git-diff`, `git-commit-message`), which the phone app's source control uses too; the desktop behaves as before.
- The Android app asks only for the camera (to scan the pairing QR code, and to take a photo for a message), network access and vibration. The storage, "display over other apps" and biometric permissions that the React Native template and a library declared are removed; the app uses none of them.

## [0.1.0-beta.2] - 2026-09-22

### Known issues

- The macOS **arm64** downloads contain the Intel build (see 0.1.0-beta.3 → Fixed). Apple Silicon Macs run it through Rosetta 2; macOS offers to install Rosetta on first launch if it is missing.
- `SHA256SUMS-macOS-arm64.txt` does not match the published arm64 files, and `SHA256SUMS-Windows-x64.txt` lists the installer as `BetterC0de Setup 0.1.0-beta.2.exe` while the download is named `BetterC0de-Setup-0.1.0-beta.2.exe`.
- No `.deb`, `.rpm`, `latest-linux.yml` or Linux checksum file was published, because the Linux release job failed. The AppImage and `.tar.gz` are available.
- All builds are unsigned. See [code signing](docs/development/code-signing.md) for what users see and how to get past it.
