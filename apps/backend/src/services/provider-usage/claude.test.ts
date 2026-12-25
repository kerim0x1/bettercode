import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  collectClaudeUsage,
  measureStatsScale,
  scanClaudeTranscript,
} from "./claude"
import { localDay } from "./shared"

vi.mock("../../cli/detect", () => ({
  detectCliAsync: async () => ({
    installed: false,
    authenticated: false,
    version: null,
  }),
  isClaudeCliAuthenticatedAsync: async () => false,
}))

const STAMP = "2026-11-16T10:00:00.000Z"
const MODEL = "claude-opus-5-5"

/** One transcript row of a reply, as Claude Code writes per content block. */
function reply(
  id: string | null,
  output: number,
  extra: { thinking?: number; requestId?: string } = {}
): string {
  return JSON.stringify({
    type: "assistant",
    sessionId: "session-1",
    requestId: extra.requestId ?? `req-${id}`,
    timestamp: STAMP,
    message: {
      ...(id ? { id } : {}),
      model: MODEL,
      content: [{ type: "text", text: "…" }],
      usage: {
        input_tokens: 10,
        output_tokens: output,
        cache_read_input_tokens: 100,
        cache_creation_input_tokens: 0,
        ...(extra.thinking !== undefined
          ? { output_tokens_details: { thinking_tokens: extra.thinking } }
          : {}),
      },
    },
  })
}

const toolResult = JSON.stringify({
  type: "user",
  sessionId: "session-1",
  timestamp: STAMP,
  message: { role: "user", content: [{ type: "tool_result", content: "ok" }] },
})

describe("scanClaudeTranscript", () => {
  let dir = ""
  let file = ""
  const day = localDay(Date.parse(STAMP))

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "usage-claude-"))
    file = path.join(dir, "chat.jsonl")
  })

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it("counts a reply written as several rows once, with its final output", async () => {
    fs.writeFileSync(
      file,
      [
        reply("msg-1", 5, { thinking: 2 }),
        reply("msg-1", 40, { thinking: 9 }),
        reply("msg-1", 40, { thinking: 9 }),
        toolResult,
        reply("msg-2", 7),
      ].join("\n") + "\n"
    )
    const scan = await scanClaudeTranscript(file, null)
    const aggregate = scan!.value
    expect(aggregate.messages).toBe(2)
    // [tokens, messages, input, output, reasoning, cacheRead, cacheWrite]
    expect(aggregate.days[day]).toEqual([
      10 + 40 + 100 + (10 + 7 + 100),
      2,
      20,
      47,
      9,
      200,
      0,
    ])
    expect(aggregate.dayModels[day]?.[MODEL]).toEqual([20, 47, 200, 0, 0])
    expect(aggregate.sessions["session-1"]?.[2]).toBe(2)
    // Every row, as Claude's own stats cache counts them.
    expect(aggregate.rowModels?.[MODEL]).toEqual([40, 92, 400, 0])
    expect(aggregate.rowDays?.[day]).toBe(115 + 150 + 150 + 117)
  })

  it("recognises a reply's further rows after resuming", async () => {
    fs.writeFileSync(file, `${reply("msg-1", 5)}\n`)
    const first = await scanClaudeTranscript(file, null)
    fs.appendFileSync(file, `${reply("msg-1", 30)}\n${reply("msg-2", 3)}\n`)
    const resumed = await scanClaudeTranscript(file, {
      value: structuredClone(first!.value),
      offset: first!.offset,
    })
    expect(resumed!.value.messages).toBe(2)
    expect(resumed!.value.days[day]?.[3]).toBe(33)
    expect(resumed!.value.dayModels[day]?.[MODEL]?.[1]).toBe(33)
  })

  it("keeps rows of different requests and rows without an id apart", async () => {
    fs.writeFileSync(
      file,
      [
        reply("msg-1", 5, { requestId: "req-a" }),
        reply("msg-1", 5, { requestId: "req-b" }),
        reply(null, 4),
        reply(null, 4),
      ].join("\n") + "\n"
    )
    const scan = await scanClaudeTranscript(file, null)
    expect(scan!.value.messages).toBe(4)
    expect(scan!.value.days[day]?.[3]).toBe(18)
  })

  it("keys each reply by what its rate depends on", async () => {
    const row = (id: string, model: string, usage: Record<string, unknown>) =>
      JSON.stringify({
        type: "assistant",
        sessionId: "session-1",
        requestId: `req-${id}`,
        timestamp: STAMP,
        message: {
          id,
          model,
          content: [],
          usage: {
            input_tokens: 10,
            output_tokens: 5,
            cache_read_input_tokens: 0,
            cache_creation_input_tokens: 0,
            ...usage,
          },
        },
      })
    fs.writeFileSync(
      file,
      [
        row("msg-1", MODEL, { speed: "fast", inference_geo: "global" }),
        row("msg-2", MODEL, { speed: "standard", inference_geo: "us" }),
        row("msg-3", MODEL, { speed: "standard" }),
        // Haiku 5.5 bills by prompt size, cache reads included.
        row("msg-4", "claude-haiku-5-5", { cache_read_input_tokens: 99_990 }),
        row("msg-5", "claude-haiku-5-5", { cache_read_input_tokens: 99_991 }),
      ].join("\n") + "\n"
    )
    const scan = await scanClaudeTranscript(file, null)
    expect(Object.keys(scan!.value.dayModels[day] ?? {}).sort()).toEqual([
      "claude-haiku-5-5|long",
      "claude-haiku-5-5|short",
      MODEL,
      `${MODEL}|fast`,
      `${MODEL}|us`,
    ])
  })
})

describe("Claude history coverage", () => {
  let home = ""
  const day = localDay(Date.parse(STAMP))
  const yesterday = localDay(Date.parse(STAMP) - 86_400_000)

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "usage-history-"))
    vi.spyOn(os, "homedir").mockReturnValue(home)
    vi.stubEnv("CLAUDE_CONFIG_DIR", "")
    fs.mkdirSync(path.join(home, ".claude", "projects"), { recursive: true })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    fs.rmSync(home, { recursive: true, force: true })
  })

  const collect = (rows: string[], stats?: object) => {
    fs.writeFileSync(
      path.join(home, ".claude", "projects", "chat.jsonl"),
      rows.join("\n") + "\n"
    )
    if (stats)
      fs.writeFileSync(
        path.join(home, ".claude", "stats-cache.json"),
        JSON.stringify(stats)
      )
    return collectClaudeUsage({ dataDir: null, refresh: false })
  }

  it("reads the folder CLAUDE_CONFIG_DIR names", async () => {
    const moved = path.join(home, "moved")
    fs.mkdirSync(path.join(moved, "projects"), { recursive: true })
    fs.writeFileSync(
      path.join(moved, "projects", "chat.jsonl"),
      `${reply("moved", 7)}\n`
    )
    vi.stubEnv("CLAUDE_CONFIG_DIR", moved)
    const result = await collect([reply("default", 5)])
    expect(result.summary.totalTokens).toBe(117)
    expect(JSON.stringify(result)).not.toContain(path.basename(home))
  })

  describe("a forked chat, which starts with a copy of the transcript", () => {
    const projects = () => path.join(home, ".claude", "projects")
    const write = (name: string, session: string, rows: string[]) =>
      fs.writeFileSync(
        path.join(projects(), `${name}.jsonl`),
        `${rows.join("\n").replaceAll("session-1", session)}\n`
      )
    const shared = [reply("a", 5), reply("b", 3), reply("b", 7)]
    const collectAgain = () =>
      collectClaudeUsage({ dataDir: path.join(home, "data"), refresh: true })

    it("counts the copied replies once", async () => {
      write("1-original", "original", [...shared, reply("c", 1)])
      write("2-fork", "fork", [...shared, reply("d", 2)])
      const result = await collectAgain()
      // Four replies of 110 tokens, plus their output.
      expect(result.summary.totalTokens).toBe(4 * 110 + 5 + 7 + 1 + 2)
      expect(result.summary.messages).toBe(4)
      expect(result.summary.sessions).toBe(2)
      expect(result.models).toMatchObject([{ id: MODEL, value: 455 }])
      expect((await collectAgain()).summary).toEqual(result.summary)
    })

    it("follows the fork as it grows and when the original is pruned", async () => {
      write("1-original", "original", shared)
      write("2-fork", "fork", shared)
      expect((await collectAgain()).summary.totalTokens).toBe(232)
      // Further rows of a copied reply add nothing, a new reply does.
      fs.appendFileSync(
        path.join(projects(), "2-fork.jsonl"),
        `${reply("b", 7)}\n${reply("e", 9)}\n`
      )
      expect((await collectAgain()).summary.totalTokens).toBe(351)
      fs.rmSync(path.join(projects(), "1-original.jsonl"))
      const alone = await collectAgain()
      expect(alone.summary.totalTokens).toBe(351)
      expect(alone.summary.messages).toBe(3)
    })

    it("keeps different replies that share an id", async () => {
      // Some proxies number the replies of each session from one.
      write("1-one", "one", [reply("1", 5)])
      write("2-two", "two", [reply("1", 6)])
      expect((await collectAgain()).summary.totalTokens).toBe(231)
    })
  })

  it("counts a missing model ID without assigning a price", async () => {
    const unknown = JSON.parse(reply("unknown", 5))
    delete unknown.message.model
    const result = await collect([reply("known", 5), JSON.stringify(unknown)])
    expect(result.summary.totalTokens).toBe(230)
    expect(result.daily[0]?.tokens).toBe(230)
    expect(result.pricing?.pricedTokens).toBe(115)
    expect(result.models).toMatchObject([{ id: MODEL, value: 115 }])
  })

  it("keeps unpriced daily totals and retained transcript usage when the cache lacks a lifetime count", async () => {
    const result = await collect([reply("a", 5), reply("b", 7)], {
      lastComputedDate: day,
      dailyModelTokens: [
        { date: yesterday, tokensByModel: { [MODEL]: 100 } },
        { date: day, tokensByModel: { [MODEL]: 232 } },
      ],
    })
    expect(result.summary.totalTokens).toBe(332)
    expect(result.daily.map((d) => d.tokens)).toEqual([100, 232])
    expect(result.pricing?.pricedTokens).toBe(232)
    expect(result.models).toMatchObject([{ id: MODEL, value: 332 }])
    expect(result.daily[0]?.cost).toBeUndefined()
    expect(result.daily[1]?.cost).toBeCloseTo(result.pricing!.total, 9)
  })

  it("merges a missing model while counting a cached alias only once", async () => {
    const second = reply("b", 7).replace(MODEL, "claude-haiku-4-5")
    const result = await collect([reply("a", 5), second], {
      lastComputedDate: day,
      modelUsage: {
        [MODEL + "-20261116"]: {
          inputTokens: 10,
          outputTokens: 5,
          cacheReadInputTokens: 100,
        },
      },
    })
    expect(result.summary.totalTokens).toBe(232)
    expect(result.pricing?.pricedTokens).toBe(232)
    expect(result.models.map((m) => m.value)).toEqual([117, 115])
  })

  it("uses the last known cache day when a stats cache omits its cutoff", async () => {
    const result = await collect([reply("a", 5)], {
      modelUsage: {
        [MODEL]: {
          inputTokens: 10,
          outputTokens: 5,
          cacheReadInputTokens: 100,
        },
      },
      dailyModelTokens: [{ date: day, tokensByModel: { [MODEL]: 115 } }],
    })
    expect(result.summary.totalTokens).toBe(115)
    expect(result.pricing?.pricedTokens).toBe(115)
  })

  it("counts odd lifetime cache-write totals once when splitting between rates", async () => {
    const row = JSON.parse(reply("a", 5))
    row.message.usage.cache_creation_input_tokens = 2
    row.message.usage.cache_creation = {
      ephemeral_1h_input_tokens: 1,
      ephemeral_5m_input_tokens: 1,
    }
    const result = await collect([JSON.stringify(row)], {
      lastComputedDate: day,
      modelUsage: {
        [MODEL]: {
          inputTokens: 10,
          outputTokens: 5,
          cacheReadInputTokens: 100,
          cacheCreationInputTokens: 3,
        },
      },
    })
    expect(result.summary.tokens.cacheWrite).toBe(3)
    expect(result.summary.totalTokens).toBe(118)
    expect(result.pricing?.pricedTokens).toBe(118)
  })
})

describe("measureStatsScale", () => {
  let dir = ""
  const day = localDay(Date.parse(STAMP))

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "usage-scale-"))
  })

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true })
  })

  // Rows: input 30, output 17, cache reads 300 (347 in all).
  // Replies: input 20, output 12, cache reads 200 (232 in all).
  async function aggregates() {
    const file = path.join(dir, "chat.jsonl")
    fs.writeFileSync(
      file,
      [reply("msg-1", 5), reply("msg-1", 5), reply("msg-2", 7)].join("\n") +
        "\n"
    )
    return [(await scanClaudeTranscript(file, null))!.value]
  }

  const statsWith = (dayTokens: number) => ({
    lastComputedDate: "9999-12-31",
    dailyModelTokens: [{ date: day, tokensByModel: { [MODEL]: dayTokens } }],
  })

  it("scales a stats cache that counts every row down to the replies", async () => {
    const scale = measureStatsScale(await aggregates(), statsWith(347))
    expect(scale).not.toBeNull()
    expect(scale!.forModel(MODEL)).toEqual({
      input: 20 / 30,
      output: 12 / 17,
      cacheRead: 200 / 300,
      // No cache writes measured: left as they are.
      cacheWrite: 1,
    })
    expect(scale!.forDayTotal(MODEL)).toBeCloseTo(232 / 347)
    expect(scale!.rowsPerReply).toBeCloseTo(347 / 232)
  })

  it("leaves a stats cache that counts replies as it is", async () => {
    expect(measureStatsScale(await aggregates(), statsWith(232))).toBeNull()
  })

  it("does not judge the stats cache's last, unfinished day", async () => {
    const stats = { ...statsWith(347), lastComputedDate: day }
    expect(measureStatsScale(await aggregates(), stats)).toBeNull()
  })
})
