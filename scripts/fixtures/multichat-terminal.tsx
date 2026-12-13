import { createRoot } from "react-dom/client"
import type { TerminalPtySnapshot } from "@betterc0de/schema/http-contracts"
import { ConfirmProvider } from "@/components/dialogs/confirm-provider"
import { closeTerminal, useTerminalStore } from "@/lib/terminal-sessions"
import { TerminalPanel } from "@/components/terminal-panel"
import { useChatStore } from "@/lib/chat-store"
import { dispatchTerminalNewSession } from "@/lib/terminal-events"

function assert(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message)
}
function until(read: () => boolean, label: string): Promise<void> {
  return new Promise((resolve, reject) => {
    let frame = 0
    const timeout = setTimeout(() => {
      cancelAnimationFrame(frame)
      reject(new Error(label))
    }, 5000)
    const check = () => {
      if (read()) {
        clearTimeout(timeout)
        resolve()
        return
      }
      frame = requestAnimationFrame(check)
    }
    check()
  })
}

type Capability = Parameters<
  NonNullable<typeof window.electronAPI>["requestShellCapability"]
>[0]
type FixturePty = TerminalPtySnapshot & { input: string }

// Only the PTY transport is simulated. Real terminal tabs, xterm, polling
// and capability requests must all agree on the owning session.
function echo(session: FixturePty, data: string) {
  session.events.push({
    type: "data",
    seq: ++session.nextCursor,
    data,
    at: Date.now(),
  })
}

export async function runTerminalSmoke() {
  console.log("[smoke] Checking terminal event and working directory ownership")
  const root = createRoot(document.getElementById("root")!)
  const originalFetch = window.fetch
  const originalElectron = window.electronAPI
  const capabilities = new Map<string, Capability>()
  const sessions = new Map<string, FixturePty>()
  const commands: { sessionId: string; cwd: string; command: string }[] = []
  const writes: { sessionId: string; data: string }[] = []
  let capabilityId = 0
  window.electronAPI = {
    ...originalElectron,
    requestShellCapability: async (scope) => {
      const id = `fixture-capability-${++capabilityId}`
      capabilities.set(id, scope)
      return id
    },
  } as NonNullable<typeof window.electronAPI>
  window.fetch = async (input, init) => {
    const url = String(input)
    if (!url.includes("/shell/pty/")) return originalFetch(input, init)
    const request = JSON.parse(String(init?.body))
    const { sessionId, cwd, humanCapability, data, cursor } = request
    const grant = capabilities.get(humanCapability)
    capabilities.delete(humanCapability)
    if (url.endsWith("/open")) {
      assert(
        grant?.operation === "pty-open" && grant.cwd === cwd,
        "Starting a terminal requires a capability for the requested working directory"
      )
      const pid = sessions.size + 1
      const session: FixturePty = {
        sessionId: `fixture-pty-${pid}`,
        pid,
        cwd,
        command: "cmd",
        shell: "cmd",
        args: [],
        status: "running",
        events: [],
        nextCursor: 0,
        input: "",
      }
      sessions.set(session.sessionId, session)
      echo(session, `${cwd}>`)
      return Response.json(session)
    }
    const session = sessions.get(sessionId)
    assert(session, "The terminal must target an existing fixture session")
    if (url.endsWith("/read")) {
      return Response.json({
        ...session,
        events: session.events.filter((event) => event.seq > cursor),
      })
    }
    if (url.endsWith("/write")) {
      assert(
        grant?.operation === "pty-write" &&
          grant.sessionId === sessionId &&
          grant.data === data,
        "Input requires a separate capability for this session and the exact keystrokes"
      )
      writes.push({ sessionId, data })
      for (const char of data) {
        if (char === "\r" || char === "\n") {
          commands.push({ sessionId, cwd: session.cwd, command: session.input })
          if (session.input === "cd nested") session.cwd += "/nested"
          session.input = ""
          echo(session, `\r\n${session.cwd}>`)
        } else {
          session.input += char
          echo(session, char)
        }
      }
    }
    return Response.json({ ok: true })
  }
  const scope = (id: string) =>
    document.querySelector<HTMLElement>(`[data-terminal-thread="${id}"]`)!
  const tabs = (id: string) => [
    ...scope(id).querySelectorAll<HTMLButtonElement>('[role="tab"]'),
  ]
  const input = (id: string) =>
    scope(id).querySelector<HTMLTextAreaElement>(
      "textarea.xterm-helper-textarea"
    )!
  const paste = (id: string, text: string) => {
    const clipboardData = new DataTransfer()
    clipboardData.setData("text/plain", text)
    input(id).dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData,
        bubbles: true,
        cancelable: true,
      })
    )
  }
  const enter = (id: string) => {
    for (const event of ["keydown", "keyup"]) {
      input(id).dispatchEvent(
        new KeyboardEvent(event, {
          key: "Enter",
          code: "Enter",
          keyCode: 13,
          bubbles: true,
          cancelable: true,
        })
      )
    }
  }
  try {
    useChatStore.setState({ activeThreadId: "left" })
    root.render(
      <ConfirmProvider>
        <TerminalPanel
          open
          threadId="left"
          cwd="C:/shared"
          onClose={() => {}}
        />
        <TerminalPanel
          open
          threadId="right"
          cwd="C:/shared"
          onClose={() => {}}
        />
      </ConfirmProvider>
    )
    await until(
      () =>
        Boolean(
          scope("left") &&
          scope("right") &&
          input("left") &&
          input("right") &&
          sessions.size === 2
        ),
      "Both terminals must open separate PTYs"
    )
    dispatchTerminalNewSession({
      threadId: "right",
      cwd: "C:/right-worktree",
      initialCommand: "cd nested",
    })
    await until(
      () => tabs("right").length === 2 && writes.length > 0,
      "Right terminal must receive its new session"
    )
    assert(
      tabs("left").length === 1,
      "Shared workspaces must not broadcast terminal sessions"
    )
    const target = sessions.get(writes[0].sessionId)
    assert(
      target &&
        target.cwd === "C:/right-worktree" &&
        target.input === "cd nested",
      "Prefilled command must remain in the right worktree"
    )
    assert(
      commands.length === 0,
      "Prefilled commands must not execute automatically"
    )
    enter("right")
    await until(
      () =>
        Boolean(
          scope("right").textContent?.includes("C:/right-worktree/nested")
        ),
      "cd must update this session's cwd"
    )
    assert(
      commands[0]?.command === "cd nested" &&
        commands[0].sessionId === target.sessionId,
      "Only Enter may execute the prepared command"
    )
    tabs("right")[0].click()
    await until(
      () =>
        tabs("right")[0].getAttribute("aria-selected") === "true" &&
        Boolean(scope("right").textContent?.includes("C:/shared>")),
      "First terminal session must be selected"
    )
    assert(
      !scope("right").textContent?.includes("C:/right-worktree/nested"),
      "The first session must not show the second session's history"
    )
    tabs("right")[1].click()
    await until(
      () =>
        Boolean(
          scope("right").textContent?.includes("C:/right-worktree/nested")
        ),
      "Returning must select the session with its history"
    )
    paste("right", "echo check")
    await until(
      () => target.input === "echo check",
      "Pasted input must reach its PTY"
    )
    assert(
      Number(commands.length) === 1,
      "Paste must wait for manual confirmation"
    )
    enter("right")
    await until(
      () => commands.length === 2,
      "Explicit Enter must execute one command"
    )
    assert(
      commands[1].command === "echo check" &&
        commands[1].cwd === "C:/right-worktree/nested",
      "Tab switching must preserve cd and the explicit worktree"
    )
    assert(
      writes.every((write) => write.sessionId === target.sessionId) &&
        capabilities.size === 0,
      "Manual input must use the matching session capabilities only"
    )
    dispatchTerminalNewSession({
      targetPanelId: scope("left").dataset.terminalPanelId,
      threadId: "right",
    })
    await until(
      () => tabs("left").length === 2 && sessions.size === 4,
      "Explicit keyboard target must take priority"
    )
    assert(
      tabs("right").length === 2,
      "Keyboard targeting must not create a second session elsewhere"
    )
  } catch (error) {
    console.error(
      `Terminal fixture: ${JSON.stringify({ sessions: [...sessions.values()].map(({ sessionId, cwd, input }) => ({ sessionId, cwd, input })), writes, commands, text: document.body.textContent?.slice(0, 500) })}`
    )
    throw error
  } finally {
    root.unmount()
    for (const id of Object.keys(useTerminalStore.getState().terminals))
      closeTerminal(id)
    window.fetch = originalFetch
    window.electronAPI = originalElectron
  }
}
