import { afterEach, describe, expect, it, vi } from "vitest"
import "@betterc0de/schema/http-contracts"
import { invokeContract } from "./contracts"
import { listProviderApps, listProviderConnectors } from "./providersApi"
import {
  loadMessage,
  loadThreadRestorePoint,
  messagePageQuery,
  restoreThreadCheckpointFiles,
  searchThreadMessages,
  upsertThreadMeta,
} from "./coreApi"
import { invoke } from "./runtime"

vi.mock("./runtime", () => ({ invoke: vi.fn() }))
afterEach(() => vi.clearAllMocks())

describe("renderer HTTP contracts", () => {
  it("keeps the transcript and its attachments out of metadata updates", async () => {
    const meta = {
      id: "chat/1",
      title: "Screenshots",
      projectName: "project",
      projectPath: "/project",
      branch: "main",
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-02T00:00:00Z",
    }
    const messages = [
      {
        id: "m1",
        role: "user" as const,
        content: "Compare these",
        createdAt: meta.createdAt,
        attachments: [
          { type: "file", url: "data:image/png;base64,AAAA" },
          { type: "file", url: "data:image/png;base64,BBBB" },
        ],
      },
    ]
    const thread = Object.freeze({ ...meta, messages })
    vi.mocked(invoke).mockResolvedValueOnce(undefined)
    await upsertThreadMeta(thread)
    expect(invoke).toHaveBeenCalledWith(
      "/threads/chat%2F1",
      expect.objectContaining({ method: "PATCH", body: meta })
    )
    expect(thread.messages).toBe(messages)
  })

  it("searches only the current app directory and rejects untrusted install links", async () => {
    const app = { name: "Canva", id: "connector_canva", slug: "canva" }
    const page = { items: [app], total: 1 }
    vi.mocked(invoke).mockResolvedValueOnce(page)
    await expect(
      listProviderApps("codex/work", "Canva & Design", 24, "/project")
    ).resolves.toEqual(page)
    expect(invoke).toHaveBeenLastCalledWith(
      "/providers/instances/codex%2Fwork/app-directory?cwd=%2Fproject&q=Canva+%26+Design&offset=24",
      expect.objectContaining({ method: "GET", body: undefined })
    )
    for (const bad of [
      { slug: "../other" },
      { id: "app%2Funknown" },
      { url: "https://example.com" },
    ]) {
      vi.mocked(invoke).mockResolvedValueOnce({
        ...page,
        items: [{ ...app, ...bad }],
      })
      await expect(listProviderApps("codex", "", 0)).rejects.toThrow(
        "Invalid backend response"
      )
    }
  })
  it("uses the chosen instance, project and sync mode without triggering a probe for a local read", async () => {
    const controller = new AbortController()
    const snapshot = { items: [], partial: false }
    vi.mocked(invoke).mockResolvedValue(snapshot)
    for (const refresh of [undefined, "auto", "force"] as const) {
      await expect(
        listProviderConnectors(
          "claude/team",
          "/client A",
          controller.signal,
          refresh
        )
      ).resolves.toEqual(snapshot)
      expect(invoke).toHaveBeenLastCalledWith(
        "/providers/instances/claude%2Fteam/connectors?cwd=%2Fclient+A" +
          (refresh ? "&refresh=" + refresh : ""),
        expect.objectContaining({
          method: "GET",
          body: undefined,
          signal: controller.signal,
          timeoutMs: refresh ? 90_000 : undefined,
        })
      )
    }
  })
  it("validates actual transport responses before exposing them", async () => {
    vi.mocked(invoke).mockResolvedValue({ status: "approved" })
    await expect(
      invokeContract("chatApproval", {
        body: {
          threadId: "t",
          providerKind: "codex",
          requestId: "r",
          decision: "approve",
        },
      })
    ).rejects.toThrow("Invalid backend response")
    expect(invoke).toHaveBeenCalledTimes(1)
  })
  it("does not send legacy GET args as a request body", async () => {
    vi.mocked(invoke).mockResolvedValue([])
    await expect(
      invokeContract("listActivities", { id: "a/b", args: { threadId: "a/b" } })
    ).resolves.toEqual([])
    expect(invoke).toHaveBeenCalledWith(
      "/threads/a%2Fb/activities",
      expect.objectContaining({ method: "GET", body: undefined })
    )
  })
  it("fills path parameters besides the thread id", async () => {
    const message = {
      id: "m/1",
      role: "assistant",
      content: "done",
      createdAt: "2026-01-01T00:00:00.000Z",
    }
    vi.mocked(invoke).mockResolvedValue(message)
    await expect(loadMessage("t 1", "m/1")).resolves.toEqual(message)
    expect(invoke).toHaveBeenCalledWith(
      "/threads/t%201/messages/m%2F1",
      expect.objectContaining({ method: "GET" })
    )
    await expect(invokeContract("getMessage", { id: "t" })).rejects.toThrow(
      "Missing path parameter messageId"
    )
  })
  it("uses a separate files-only endpoint and never falls back to chat truncation on an older host", async () => {
    const point = {
      turnCount: 2,
      checkpointRef: "refs/betterc0de/checkpoints/dA/turn/3",
    }
    vi.mocked(invoke)
      .mockResolvedValueOnce(point)
      .mockRejectedValueOnce(new Error("HTTP 404"))
    await expect(loadThreadRestorePoint("t", "answer/2")).resolves.toEqual(
      point
    )
    await expect(
      restoreThreadCheckpointFiles("t", 2, point.checkpointRef, "answer/2")
    ).rejects.toThrow("HTTP 404")
    expect(invoke).toHaveBeenCalledTimes(2)
    expect(invoke).toHaveBeenNthCalledWith(
      1,
      "/threads/t/messages/answer%2F2/restore-point",
      expect.objectContaining({ method: "GET", body: undefined })
    )
    expect(invoke).toHaveBeenNthCalledWith(
      2,
      "/threads/t/checkpoint/restore-files",
      expect.objectContaining({
        method: "POST",
        body: { ...point, messageId: "answer/2" },
      })
    )
  })
  it("searches the older messages of a chat through its contract", async () => {
    const answer = {
      hits: [
        {
          messageId: "m-1",
          role: "user",
          sequence: 3,
          createdAt: "2026-01-01T00:00:00.000Z",
          matchCount: 2,
          snippet: "a&b c and a&b c",
        },
      ],
      totalMatches: 2,
      truncated: false,
    }
    vi.mocked(invoke).mockResolvedValue(answer)
    await expect(
      searchThreadMessages("t 1", {
        query: "a&b c",
        caseSensitive: true,
        beforeSequence: 40,
      })
    ).resolves.toEqual(answer)
    expect(invoke).toHaveBeenCalledWith(
      "/threads/t%201/messages/search?q=a%26b+c&caseSensitive=1&beforeSequence=40",
      expect.objectContaining({ method: "GET", body: undefined })
    )
  })
  it("asks for light transcript pages only when told to", () => {
    expect(messagePageQuery({ limit: 100, light: true })).toBe(
      "?limit=100&light=1"
    )
    expect(messagePageQuery({ limit: 100, beforeSequence: 7 })).toBe(
      "?limit=100&beforeSequence=7"
    )
    expect(messagePageQuery({ light: false })).toBe("")
    expect(messagePageQuery(undefined)).toBe("")
  })
})
