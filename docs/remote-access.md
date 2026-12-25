# Remote Access

Remote Access lets a phone, tablet, or another browser operate the BetterC0de
instance running on your desktop. The desktop remains the host: it owns the
database, chats, projects, files, terminals, provider processes, and API/CLI
credentials. The remote device is another authenticated view of that same live
environment.

## Quick start

1. Keep the BetterC0de desktop app running.
2. Open **Settings → Remote Access** and turn on **Remote Access**, or run
   `/remote` in a chat.
3. With Tailscale on this computer and the phone, turn on **Tailscale HTTPS**
   (see [Tailscale](#tailscale)). Otherwise allow the operating-system
   firewall prompt for private networks if one appears.
4. Create a one-time link. Scan its QR code or share/copy the recommended URL
   to the trusted device.
5. Before its 10-minute expiry, either open the link in a browser or scan it
   from **BetterC0de Remote**. The paired browser or phone becomes a separately
   revocable session.

For a full session, pair over an encrypted connection: Tailscale HTTPS (see
[Tailscale](#tailscale)) or another HTTPS URL. Pairing over plain HTTP on your
Wi-Fi works, but the device can only watch, for one hour; see
[Choosing an endpoint](#choosing-an-endpoint).

`/remote` enables the listener when necessary and creates a fresh pairing link.
The related commands are:

```text
/remote                 Enable when needed and create a one-time link
/remote status          Show listener, endpoint, and paired-session status
/remote link            Create another one-time link
/remote off             Return the backend to loopback-only listening
/remote tailscale on    Publish the host over Tailscale HTTPS (recommended)
/remote tailscale off   Remove the Tailscale Serve mapping
/remote settings        Open the Remote Access settings tab
```

Only the desktop app can enable/disable hosting, create pairing links, or
manage other devices. A remote browser can use the IDE and sign out its own
session, but it cannot turn itself into an access administrator.

The desktop prepares a paired browser's messages as it prepares its own:
your message hooks run first, and the turn gets your skills, MCP servers,
subagents and rules. A chat's permission level, model selection and
orchestration are stored with the chat on the desktop, so the browser shows
the same settings. Settings → Rules is read-only there: global instructions
(`rules.md`) are edited in the desktop app.

## Native mobile app

`apps/mobile` is a real Expo/React Native application rather than a WebView. It
provides touch-native screens for:

- searching, opening, creating, and continuing desktop-hosted chats;
- live assistant and reasoning streams with reconnect replay;
- model selection, the desktop's permission presets and chat modes per chat
  (Bypass only while the desktop allows paired devices a terminal; see
  [Managing devices](#managing-devices)), stop controls, tool/plan approvals,
  and provider questions;
- a queue for messages written while the agent works, and **Retry** for a
  message that did not arrive, which the desktop recognises, so a retried
  message never runs twice;
- which chats wait for an answer (in the chat list, on the **Chats** tab and
  in every other chat), kept current as approvals are answered on the
  desktop, and the agent's tool steps while it works;
- renaming a chat, which the desktop and every other paired device take over
  at once (`POST /api/v1/threads/:id/title`, announced as the
  `threads.rename` feature and sent to clients as a `thread.metadata`
  frame), and deleting one, which also removes its worktree on the desktop,
  with any changes there that are not committed;
- starting a chat in its own git worktree, on a new branch from a branch the
  phone lists, and restoring a checkpoint: the chat and the whole project
  folder return to the end of an earlier turn, after the desktop's warning
  of what that discards;
- photos in a message, from the photo library or the camera. Like the
  desktop's attachments they travel inside the message, to the paired desktop
  only. The phone encodes each photo again as a JPEG of at most 1568 pixels
  on its long edge, which leaves out the camera's metadata, location
  included, and keeps a message within the desktop's request limit (2 MB).
  Whether the agent sees them depends on the provider, as on the desktop:
  Claude Code gets only their names, for now;
- source control for a chat's folder or a project, like the desktop's git
  panel: status, staging and unstaging files or single changes, discarding,
  commits with a message the desktop generates, fetch, pull, push and
  publishing a branch, switching and creating branches, and the latest
  commits. A read-only session gets none: the desktop refuses every git
  request from it;
- project browsing plus chat-scoped files, text previews, diffs (in full,
  file by file), and checkpoints; new files and folders, renaming and
  deleting (a new file is never written over an existing one), and a search
  of the files' text with the desktop's options;
- editing files up to 1 MB in a code editor. A save names the version it was
  made on (`expectedSha256`), so the desktop refuses it when the file changed
  meanwhile, and the phone offers to compare, take the desktop's version or
  overwrite it. The editor runs in a WebView that loads nothing from the
  network;
- a terminal in a chat's folder, when the desktop allows paired devices one
  (see [Terminals for paired devices](#terminals-for-paired-devices)): the
  desktop's shell for that folder, with a row of the keys a phone keyboard
  lacks (Esc, Tab, Ctrl and Alt, arrows, Home/End, Page Up/Down). It keeps
  running when the phone loses its connection, and the phone picks up where
  it left off;
- host health, session identity, expiry, and self-revocation.

The desktop prepares a message from the phone as it prepares its own (the
phone asks for it with `prepareTurn`, and desktops that do announce
`chat.preparedTurns`):

- Your **on message send** hooks run first, in order. One that fails stops
  the message, and the phone shows the hook and what it printed
  (`message_hook_failed`). The message is also refused while `hooks.json`
  cannot be read, or while an enabled hook's command has not been approved
  on the desktop; save it again in Settings → Hooks there to approve it. A
  `/goal` command runs them once, not for each of the goal's turns. Each
  run is recorded where the desktop's hook settings show it, whichever
  device sent the message.
- The turn gets the system instruction the desktop builds: the mode and
  permission preset, the project, your skills, MCP servers and subagents
  and the project's own, the project's permission rules, and your rules and
  the project's rule files.

Build and start a development build from the repository root (see
[apps/mobile/README.md](../apps/mobile/README.md)).
Use **Scan QR** inside the app; the existing desktop QR works for both the
browser and native client. **Enter manually** also accepts the LAN host and
short code separately.

The native client exchanges the one-time code at the dedicated mobile pairing
endpoint. The returned opaque bearer is stored with iOS Keychain/Android
Keystore via Expo SecureStore and sent only to the paired host. It authenticates
both HTTP requests and the in-band WebSocket handshake. Browser pairing remains
cookie-only and never exposes its session token to page JavaScript.

### Plain HTTP on the phone

Direct connections on a private network or tailnet use plain HTTP (see
[Choosing an endpoint](#choosing-an-endpoint)), so the app has to allow it:

| Platform | What the app allows | Why |
| --- | --- | --- |
| iOS | Plain HTTP to IP addresses, `.local` and single-label host names (`NSAllowsLocalNetworking`), and to Tailscale MagicDNS names under `ts.net`. HTTPS everywhere. | iOS App Transport Security does not apply to IP addresses, and the local-networking key covers local names. Other plain-HTTP host names, such as `desktop.fritz.box`, are refused by iOS; use the desktop's IP address or HTTPS instead. |
| Android | Plain HTTP to any address (`usesCleartextTraffic`). | Android's network security configuration can allow host names but not address ranges, and the desktop's LAN or Tailscale IP is not known when the app is built. |

The app itself only ever connects to the desktop it was paired with, using the
addresses that desktop advertised.

## Choosing an endpoint

BetterC0de advertises every usable IPv4 interface plus a loopback URL. The
recommended link is a configured `https://` URL when there is one, otherwise
the Tailscale HTTPS name, otherwise the Tailscale address, otherwise the
first network address.

Remote Access has a **Local network** switch, on by default. While it is on,
the backend binds `0.0.0.0` (or `BETTERC0DE_REMOTE_HOST` if set) and
advertises every private-network IPv4 interface and the plain tailnet
address. Turned off, the backend stays on `127.0.0.1`: nothing listens on the
Wi-Fi and the firewall is never asked, while Tailscale HTTPS and a tunnel to
loopback still reach it. Changing the switch restarts the backend. A full session needs a
connection that encrypts the pairing code and session token: TLS, this
computer, or the tailnet. **Plain `http://192.168.x.y:<port>` pairing from a
private network gives a read-only session that ends after one hour**: a
private address is not encryption, and anyone on the same office, hotel or
café Wi-Fi can read the code and token off the wire and replay them. A full
session used over plain LAN HTTP is downgraded to read-only for that request,
and WebSocket connections follow the same rule. A *public* peer without TLS
is refused: a port forwarded from a router returns 426 unless
`BETTERC0DE_ALLOW_INSECURE_REMOTE_ACCESS` is set, and then gets the same
read-only hour. The settings list marks each read-only address with
"read-only, 1 hour".

- **Private network:** RFC 1918, link-local and IPv6 ULA peers — your Wi-Fi,
  office LAN, or VPN. Over plain HTTP the session is read-only and lasts one
  hour: chats, files and changes are visible, but the device cannot send,
  approve or change anything. Use Tailscale or HTTPS for a full session.
- **This computer:** The `127.0.0.1` link works for testing on the host.
- **Trusted HTTPS endpoint:** Configure a reverse proxy or tunnel that forwards
  HTTPS/WSS to the BetterC0de port, then enter its full `https://` URL in Remote
  Access settings. HTTPS pairing issues a full-access session for 30 days.
  Set `BETTERC0DE_TRUST_PROXY=1` so the backend reads the client from the
  proxy's `X-Forwarded-For` and `X-Forwarded-Proto` headers. Only the
  **rightmost** `X-Forwarded-For` entry counts (the one your proxy appended);
  anything a client prepends, and `X-Real-IP`, is ignored, so a public
  peer cannot claim a LAN address to skip the TLS requirement.
- **Other VPNs:** Prefer a stable `https://` hostname on the mesh. A bare
  HTTP mesh IP that is not a Tailscale address is treated like LAN HTTP:
  read-only for one hour.
- **Tailscale (recommended, at home or away):** With Tailscale running on the
  desktop and the phone, **Tailscale HTTPS** publishes the desktop as
  `https://<machine>.<tailnet>.ts.net`, and the phone pairs with a full 30-day
  session from anywhere. With Local network on, the tailnet address
  `http://100.x.y.z:<port>` works too. See [Tailscale](#tailscale).
- **Opt-in public plaintext:** Set `BETTERC0DE_ALLOW_INSECURE_REMOTE_ACCESS=1`
  before starting the desktop app if you intentionally want plaintext pairing
  from a public address. Those sessions are **read-only and expire after one
  hour**. They cannot send chats, approve tools, write files, or open a
  terminal.

BetterC0de serves its own web bundle at every advertised direct URL. HTTP API,
WebSocket, cookies, and the app therefore remain same-origin. There is no
BetterC0de relay and no chat data is copied to a hosted web service.

Paired devices receive JSON answers of 8 KB and more compressed with brotli or
gzip, whichever they accept (browsers offer brotli only over HTTPS). The
paired session decides this, not the address, because Tailscale HTTPS arrives
from `127.0.0.1` too; the desktop window always gets plain answers. The web
app's own scripts and styles are compressed on first use and kept in memory
(at most 16 MB). Answers that hand out a pairing code, a session or a
terminal capability are never compressed.

Do not forward this port from a router without TLS. The mobile app is a paired
client of the desktop host, not a second full host.

## Tailscale

Tailscale is the simplest way to a full session, on the same Wi-Fi or away
from home; plain HTTP on the Wi-Fi alone gives only a read-only hour (see
*Private network* above). Tailscale gives every device a private address and
encrypts everything between them with WireGuard, after authenticating each
device against your tailnet.

1. Install Tailscale on the desktop and sign in. Install it on the phone and
   sign in to the same tailnet.
2. Turn on Remote Access. The **Tailscale** row in Settings → Remote Access
   shows *Connected* with this machine's name and tailnet address, or what is
   missing (not installed, not signed in, disconnected, the service not
   running) with **Check again** and, where it helps, the page that fixes it.
3. Turn on **Tailscale HTTPS**. BetterC0de publishes the desktop as
   `https://<machine>.<tailnet>.ts.net` and waits until the name answers as
   this desktop: Tailscale issues the certificate on the first request, which
   can take a few seconds. The address then appears under the switch, ready
   to copy, and becomes the recommended pairing link.
4. Create a one-time link and scan the QR in **BetterC0de Remote** from
   anywhere the phone has connectivity — the tailnet does not care whether it
   is the same Wi-Fi. The session is full and lasts 30 days, or until it goes
   unused for 7 days.

Tailscale HTTPS works with **Local network** off: tailscaled accepts the
connection itself and passes it to the backend on `127.0.0.1`, so nothing
listens on the network, no firewall rule is needed and the name survives a
changed tailnet address. That is the recommended setup.

**What Tailscale HTTPS needs.** MagicDNS and HTTPS certificates must be on
for the tailnet (admin console, DNS page). The settings row says when one is
missing and opens that page. The first time a tailnet uses Serve, Tailscale
may ask for it to be allowed: the row then shows **Allow in Tailscale**,
which opens Tailscale's own page for that; turn the switch on again
afterwards.

**The plain tailnet address.** With Local network on, the tailnet address is
also advertised as `http://100.x.y.z:<port>`. BetterC0de treats the tunnel
as transport security: that endpoint needs no TLS certificate, and the phone
app talks HTTP *inside* the encrypted tunnel.

**How the backend recognizes the tunnel.** A request counts as *tailnet
transport* when its TCP peer is a Tailscale address (100.64/10 or
fd7a:115c:a1e0::/48) **and** the local socket address it arrived on is one of
this machine's own addresses from `tailscale status`. Packets on the
Tailscale interface can only come from authenticated peers, and checking the
local side against the real addresses rules out an ISP that happens to use
the same CGNAT range on a physical interface. Such a request is neither
"secure" (no TLS, so browser cookies are not marked `Secure`) nor "insecure"
(no read-only downgrade): it is private. The same rule applies to WebSocket
upgrades. Behind a trusted proxy the direct peer is the proxy, so the rule
never applies to forwarded requests.

**How Tailscale HTTPS works.** Turning on **Tailscale HTTPS** (or
`/remote tailscale on`) runs
`tailscale serve --bg --https=443 http://127.0.0.1:<backend port>`, then
probes `https://<machine>.<tailnet>.ts.net/api/v1/remote/bootstrap` (dialing
this machine's tailnet address, so it does not depend on MagicDNS resolving
here) until it answers with this desktop's environment id, five tries a
second apart. A bad-gateway answer counts as not yet; another server behind
the name is reported as such. Turning the switch off runs
`tailscale serve --https=443 off`, which removes whatever Tailscale served on
that port. Disabling Remote Access removes the mapping too and remembers the
switch. The mapping is re-applied to the bound port at every start, because
the port can change between launches, and removed again when the app quits,
so a paired device sees the desktop offline rather than a proxy error.

Serve terminates TLS on the desktop and proxies to `127.0.0.1`, so the backend
sees a loopback TCP peer with `X-Forwarded-Proto: https` and
`X-Forwarded-For: 100.x.y.z`. While the serve setting is on those headers are
trusted **only from loopback peers** (`ServerConfig.trustLoopbackProxyHeaders`),
which makes such a request a remote HTTPS client rather than "the desktop":
full session on pairing, never the owner's rights, and a remote TCP peer
sending the same headers is still refused with 426. The general
`BETTERC0DE_TRUST_PROXY` flag for an external reverse proxy is unchanged.

## Pairing and sessions

The flow follows BetterC0de's owner/client model:

1. The desktop owner creates a random one-time pairing code.
2. The server stores only its SHA-256 digest and gives the owner a link whose
   URL fragment contains the secret.
3. The new browser or native app exchanges the code once. Used or expired
   codes cannot be replayed. A link expires after 10 minutes by default and
   never lasts more than an hour. Until it is used it appears under
   **Unused links** in Remote Access settings, where the owner can revoke it
   or all of them.
4. The server creates a session. **HTTPS / loopback / tailnet pairing:**
   30 days, `accessLevel: "full"`. **Plain HTTP from a private network, or
   opt-in public plaintext:** 1 hour, `accessLevel: "read_only"`. A session
   nobody uses for 7 days ends before its expiry; any authenticated request,
   connected WebSocket, running remote turn or terminal counts as use.
   Browsers receive the secret as an `HttpOnly`,
   `SameSite=Strict` cookie; the native app receives it only in the no-store
   pairing response and moves it directly into secure device storage. SQLite
   stores only a digest in both cases.
5. Browser requests use the cookie. Native HTTP requests use `Authorization:
Bearer`, while the native WebSocket uses the authenticated in-band handshake.
   Revoking one device invalidates both transports without rotating the
   Electron process bearer or disconnecting other devices.
6. Direct terminal input receives a short-lived, one-shot capability bound to
   that exact command or PTY operation. Only the desktop IPC bridge or a valid
   paired session can mint one.

The original Electron bearer remains private to the main process. It is
injected only onto trusted loopback requests and is not reused for remote web
sessions.

## Managing devices

The **Paired devices** list shows each browser label and last activity, and
how many terminals a device runs, with **Close terminals** to end them while
the device stays paired. Use the trash action to revoke one device, or
**Revoke all** to invalidate all remote sessions. Disabling Remote Access
revokes every paired device and every unused pairing link at once and closes
network listening after the backend restart; re-enabling it later means
pairing each device again with a new link. The same revocation runs at
startup when Remote Access was turned off while the app was not running. A
terminal for paired devices is a separate switch, **Allow terminal from remote
devices**, which is off by default. A
paired device can change neither that switch nor any setting that makes the
desktop run something (MCP servers, hooks, skills, pipelines, rules,
guardrails, provider credentials, workspace auto-trust, backend logging):
those return 403 to a remote session.

A **full** session (HTTPS, loopback, tailnet) can operate the chats and
workspaces the host exposes, including reading and changing files, and a
terminal when the switch above is on. There is no separate switch for file
access. It can choose the desktop's permission presets for a chat; the preset
travels with each message the device sends. **Bypass Permission**, under which
the agent runs commands and edits files without asking, hands the agent an
unattended shell, so it follows the terminal switch: only with **Allow
terminal from remote devices** on can a full session use it, and the phone app
shows the desktop's warning before it switches. Without the switch, a Bypass
message runs as Ask first, switching a running chat to Bypass is refused with
`remote_bypass_disabled`, and the phone app shows Bypass as unavailable.

A paired device never stores a permanent permission rule. When it answers a
tool approval with **Always allow**, the call is approved and a rule for this
session is kept; rules for this project or for all projects are saved only
from the desktop, which drops them from a paired device's answer. A
**read-only** session (plain HTTP) cannot do any of this; it is
monitoring-only. Pair only devices you control, revoke lost devices promptly,
and do not post pairing links in shared channels.

## Terminals for paired devices

A paired device gets a terminal only:

- while **Allow terminal from remote devices** is on (off by default);
- with a full session (a read-only session gets none);
- in a folder the desktop knows as a workspace: a project's folder or a
  worktree.

The terminal runs the desktop's shell for that folder. The desktop's own
terminals are never shown on a device: what was typed in them, passwords
included, would be readable there.

A terminal ends when:

- the device closes it;
- no device was attached to it for 15 minutes;
- the switch is turned off (every device's terminals end, and the phone says
  why);
- the device is revoked or signs out;
- someone chooses **Close terminals** for the device in **Paired devices**.

The desktop's log records which device opened a terminal in which folder,
and when and why it ended, never what was typed or shown.

How it works, for developers (`packages/schema/src/remote-terminal.ts`,
announced as the `terminal.ws` feature):

- The phone app talks to the terminal over its WebSocket (`/ws`), with calls
  (`terminal.open`, `attach`, `write`, `resize`, `ack`, `close`, `list`) and
  frames from the desktop (`terminal.output`, `exit`, `gap`, `closed`). The
  authenticated connection is the authorization: every call is checked
  against the device's session, its access level and the switch.
- Output is numbered. The desktop sends at most 256 KB ahead of what the
  device acknowledged and keeps the rest in the terminal's buffer. Output the
  buffer had to drop is announced as a gap, never skipped silently. After a
  lost connection the device attaches again after the last output it has.
- Input is numbered too, and each number is applied once and in order, so a
  write sent again after a lost connection does not run twice.
- The shell routes (`/api/v1/shell/*`) remain, for the desktop's renderer
  and paired browsers: there, each input needs the one-shot capability
  described under [Pairing and sessions](#pairing-and-sessions). The same
  switch governs both ways, and **Close terminals** ends both.

## Phone app and desktop versions

The phone app and the desktop update separately, so a paired phone can run an
older or newer release than the desktop. They check that they understand each
other on every connection:

- `/api/v1/remote/bootstrap`, the pairing response and the WebSocket `auth_ok`
  frame carry a `protocol` block: the desktop's protocol version
  (`apiVersion`), the oldest phone app it serves (`minClientVersion`) and, for
  a paired device, what this desktop offers it (`capabilities`: access level,
  whether a terminal is allowed, the largest request, and additive
  `features`). The desktop sends the block again (`protocol_update`) when the
  terminal switch changes.
- The phone app names itself on every request with
  `X-BetterC0de-Client: betterc0de-remote/<version> (<platform>)`, and in the
  WebSocket `auth` frame. **Paired devices** shows each phone's app and
  version.
- An app below the minimum gets `426` with `code: "client_update_required"`
  (HTTP) or close code `4426` (WebSocket). Its pairing stays valid; the app
  asks for an update instead of pairing again. Signing out still works.

Every refusal a paired device can receive carries a `code`:

| Status | `code` | Meaning |
| --- | --- | --- |
| 401 | `unauthorized` | The session is unknown, expired or revoked; pair again. |
| 401 | `pairing_code_invalid` | The one-time code was already used or has expired. |
| 403 | `remote_access_disabled` | Remote access is turned off on the desktop. |
| 403 | `remote_read_only` | A read-only session tried to change something. |
| 403 | `desktop_only` | Only the desktop itself may use this endpoint. |
| 403 | `remote_terminal_disabled` | The terminal is not allowed for paired devices. |
| 403 | `remote_bypass_disabled` | Bypass needs the terminal to be allowed for paired devices. |
| 413 | `request_too_large` | The request is larger than `capabilities.maxRequestBytes`. |
| 426 | `secure_transport_required` | Plain HTTP from a public address. |
| 426 | `client_update_required` | The phone app is older than `minClientVersion`. |
| 429 | `rate_limited` | Too many requests; wait for `Retry-After`. |

Source control answers with the desktop's own words and these codes:
`git_nothing_to_commit` (400, nothing staged and nothing to stage),
`git_hunk_conflict` (409, the change is no longer in the diff),
`git_remote_error` (400 to 409, push, pull or fetch refused: no remote, no
upstream, authentication, the remote is ahead, local changes in the way) and
`commit_generation_unavailable` (422, no Codex or Claude CLI could write the
message).

Developers: `packages/schema/src/remote-protocol.ts` defines the block. Raise
`REMOTE_API_VERSION` only for a change an installed app cannot handle (a
removed or renamed field, a new value in a response enum, different auth or
semantics) and announce additive changes in `capabilities.features`. A
snapshot test (`apps/backend/src/http/remote-contract-snapshot.test.ts`) fails
on every change to a response contract the phone app compiles in.

## Troubleshooting

- **The phone cannot open the LAN link:** Confirm both devices are on the same
  network, the desktop is awake, BetterC0de is still running, and the firewall
  permits the app on private networks. Guest Wi-Fi commonly isolates clients.
- **The link says the code is invalid or expired:** Create a new link. Pairing
  codes are deliberately one-use and expire after 10 minutes.
- **The phone can only watch:** It paired over plain HTTP, which gives a
  read-only session for one hour. Pair it again over Tailscale or an HTTPS
  URL for a full session.
- **The phone was signed out after a week away:** Sessions unused for 7 days
  end. Pair again.
- **The custom URL opens but cannot connect:** Confirm the proxy forwards both
  ordinary HTTP and WebSocket upgrades and preserves the request `Host`.
- **HTTPS page to HTTP backend fails:** Browsers block mixed content. Expose
  the backend itself through HTTPS/WSS. The direct HTTP page on a private
  network also loads, but only for a read-only hour.
- **Remote Access is on but no network address appears:** Retry after the
  backend restart and verify the machine has an active IPv4 network interface.
