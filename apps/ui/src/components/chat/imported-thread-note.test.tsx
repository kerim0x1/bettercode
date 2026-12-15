import { renderToStaticMarkup } from "react-dom/server"
import { expect, it, vi } from "vitest"
import { ImportedThreadNote } from "./imported-thread-note"

vi.mock("@/lib/chat-store", () => ({
  useChatStore: (select: (state: unknown) => unknown) =>
    select({
      threads: [
        {
          id: "copy",
          importedFrom: {
            provider: "codex",
            source: "t3code",
            importedAt: "2026-03-10T12:00:00Z",
            omittedMessages: 2,
          },
        },
        {
          id: "native",
          importedFrom: {
            provider: "claude",
            resumable: true,
            importedAt: "2026-03-10T12:00:00Z",
          },
        },
      ],
    }),
}))

it("identifies T3 as the source and explains that a reply uses copied context", () => {
  const html = renderToStaticMarkup(<ImportedThreadNote threadId="copy" />)
  expect(html).toContain("Imported from T3 Code (Codex)")
  expect(html).toContain("new session with this conversation as context")
  expect(html).toContain("2 older messages were left out")
})

it("keeps the existing native-session label and leaves ordinary chats alone", () => {
  const native = renderToStaticMarkup(<ImportedThreadNote threadId="native" />)
  expect(native).toContain("Imported from Claude Code")
  expect(native).toContain("continue the original session")
  expect(renderToStaticMarkup(<ImportedThreadNote threadId="ordinary" />)).toBe(
    ""
  )
})
