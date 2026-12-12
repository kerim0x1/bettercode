import { describe, expect, it } from "vitest"
import { buildChatTree, chatTreeDescendants } from "./chat-tree"

function chat(
  id: string,
  parentThreadId: string | null,
  createdAt: string,
  updatedAt = createdAt
) {
  return { id, parentThreadId, createdAt, updatedAt }
}

describe("buildChatTree", () => {
  // Newest first, as the chat list sorts them.
  const lead = chat(
    "lead",
    null,
    "2026-12-01T10:00:00Z",
    "2026-12-01T11:00:00Z"
  )
  const reviewer = chat(
    "reviewer",
    "lead",
    "2026-12-01T10:05:00Z",
    "2026-12-02T09:00:00Z"
  )
  const builder = chat("builder", "lead", "2026-12-01T10:01:00Z")
  const forkOfBuilder = chat("fork", "builder", "2026-12-01T10:30:00Z")
  const other = chat("other", null, "2026-11-30T08:00:00Z")

  it("hangs chats under their listed parent, oldest child first", () => {
    const tree = buildChatTree([reviewer, forkOfBuilder, lead, builder, other])
    expect(tree.roots.map((thread) => thread.id)).toEqual(["lead", "other"])
    expect(tree.childrenOf.get("lead")?.map((thread) => thread.id)).toEqual([
      "builder",
      "reviewer",
    ])
    expect(tree.childrenOf.get("builder")?.map((thread) => thread.id)).toEqual([
      "fork",
    ])
    expect(tree.rootOf.get("fork")).toBe("lead")
    // The branch is as new as its newest chat.
    expect(tree.latestUpdate.get("lead")).toBe("2026-12-02T09:00:00Z")
    expect(tree.latestUpdate.get("other")).toBe(other.updatedAt)
  })

  it("keeps a chat at the top when its parent isn't listed or it was placed", () => {
    const tree = buildChatTree(
      [reviewer, builder, forkOfBuilder],
      (thread) => thread.id === "builder"
    )
    // "lead" is not listed; "builder" was pinned or filed by the user.
    expect(tree.roots.map((thread) => thread.id)).toEqual([
      "reviewer",
      "builder",
    ])
    expect(tree.childrenOf.get("builder")?.map((thread) => thread.id)).toEqual([
      "fork",
    ])
  })

  it("never drops chats whose stored parents form a cycle", () => {
    const a = chat("a", "b", "2026-12-01T10:00:00Z")
    const b = chat("b", "a", "2026-12-01T10:01:00Z")
    const self = chat("self", "self", "2026-12-01T10:02:00Z")
    const tree = buildChatTree([a, b, self])
    const listed = [...tree.roots, ...[...tree.childrenOf.values()].flat()].map(
      (thread) => thread.id
    )
    expect(listed.sort()).toEqual(["a", "b", "self"])
    expect(tree.roots.map((thread) => thread.id)).toContain("self")
    expect(tree.roots.length).toBeGreaterThanOrEqual(2)
  })

  it("lists a branch's open chats in display order", () => {
    const tree = buildChatTree([lead, builder, reviewer, forkOfBuilder])
    expect(
      chatTreeDescendants(tree, "lead").map((thread) => thread.id)
    ).toEqual(["builder", "fork", "reviewer"])
    expect(
      chatTreeDescendants(tree, "lead", (id) => id !== "builder").map(
        (thread) => thread.id
      )
    ).toEqual(["builder", "reviewer"])
    expect(chatTreeDescendants(tree, "lead", () => false)).toEqual([])
  })
})
