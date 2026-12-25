import { beforeEach, describe, expect, it } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { useChatStore } from "@/lib/chat-store"
import { CrossChatToolPreview } from "./cross-chat-tool-preview"
import { ToolCallItem } from "./tool-call-item"

describe("CrossChatToolPreview inside ToolCallItem", () => {
  beforeEach(() => {
    useChatStore.setState({
      threads: [
        {
          id: "a9195c96-582d-4432-9ccb-2faa3f38017b",
          title: "Northshore",
          projectName: "Realisticgame",
          projectPath: "D:/Realisticgame",
          envMode: "local",
          branch: "main",
          worktreePath: null,
          baseBranch: null,
          worktreeState: "none",
          parentThreadId: null,
          codexThreadId: null,
          messages: [],
          createdAt: "2026-12-11T00:00:00.000Z",
          updatedAt: "2026-12-11T00:00:00.000Z",
        },
      ],
    })
  })

  it("renders target chat title, AI model, status, message quote and reply instead of raw UUID JSON", () => {
    const html = renderToStaticMarkup(
      <ToolCallItem
        defaultOpen
        tc={{
          id: "tc-bridge-1",
          name: "mcp__betterc0de_chats__send_to_chat",
          state: "output-available",
          input: {
            targetThreadId: "a9195c96-582d-4432-9ccb-2faa3f38017b",
            message: "Hallo!",
          },
          output: JSON.stringify({
            noteId: "n1",
            targetThreadId: "a9195c96-582d-4432-9ccb-2faa3f38017b",
            targetTitle: "Northshore",
            targetProviderKind: "claude",
            targetProviderLabel: "Claude CLI",
            targetModelId: "claude-opus-5-5",
            delivery: "replied",
            messageId: "m1",
            hopCount: 1,
            reply: "Hallo zurück! Northshore läuft sauber.",
            detail: "Replied.",
          }),
        }}
      />
    )

    expect(html).toContain('data-slot="cross-chat-tool-preview"')
    expect(html).toContain("Northshore")
    expect(html).toContain("Claude CLI")
    expect(html).toContain("Hallo!")
    expect(html).toContain("Hallo zurück! Northshore läuft sauber.")
    expect(html).toContain("Replied")
    expect(html).not.toContain("targetThreadId")
    expect(html).not.toContain("a9195c96-582d-4432-9ccb-2faa3f38017b")
  })

  it.each(["read_chat", "chat_inbox", "list_chats"])(
    "does not call the result of %s empty before it is known",
    (name) => {
      const show = (props: object) =>
        renderToStaticMarkup(
          <CrossChatToolPreview
            toolName={`mcp__betterc0de_chats__${name}`}
            input={{}}
            output={undefined}
            {...props}
          />
        )
      const running = show({ streaming: true })
      const cut = show({ isDone: true, output: '{"messages":[{"text":"Hel' })
      expect(running).toContain("Reading…")
      expect(cut).toContain("The result is not available.")
      expect(running + cut).not.toMatch(/0 messages|No unread|No matching/)
      expect(show({ isDone: true, output: "{}" })).toMatch(
        /0 messages|No unread|No matching/
      )
    }
  )
})
