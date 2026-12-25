import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import zlib from "node:zlib"
import Database from "better-sqlite3"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("../../cli/detect", () => ({
  detectCodexCliAsync: vi.fn(async () => ({
    installed: true,
    authenticated: true,
    version: "0.1.0",
  })),
  isCodexCliAuthenticatedAsync: vi.fn(),
}))

import {
  collectCodexUsage,
  findRollout,
  rateLimitsOf,
  rolloutPriceTallies,
  scanRolloutAppend,
  scanRolloutUsage,
} from "./codex"

const canZstd = typeof zlib.zstdCompressSync === "function"
const FUTURE = Math.floor(Date.parse("2099-01-01T00:00:00Z") / 1000)

function tokenCount(
  at: string,
  total: Record<string, number> | null,
  limits: Record<string, unknown> | null
): string {
  return JSON.stringify({
    timestamp: at,
    type: "event_msg",
    payload: {
      type: "token_count",
      info: total ? { total_token_usage: total } : null,
      ...(limits ? { rate_limits: limits } : {}),
    },
  })
}

const rollout = [
  JSON.stringify({ type: "session_meta", payload: { id: "thread-1" } }),
  tokenCount(
    "2026-11-01T10:00:00.000Z",
    {
      input_tokens: 100,
      cached_input_tokens: 60,
      output_tokens: 10,
      reasoning_output_tokens: 4,
      total_tokens: 110,
    },
    { primary: { used_percent: 10, window_minutes: 300, resets_at: FUTURE } }
  ),
  JSON.stringify({
    type: "response_item",
    payload: { text: "x".repeat(5000) },
  }),
  tokenCount(
    "2026-11-01T10:04:00.000Z",
    {
      input_tokens: 1000,
      cached_input_tokens: 700,
      output_tokens: 50,
      reasoning_output_tokens: 20,
      total_tokens: 1050,
    },
    null
  ),
  // A rate-limit update without a usage total, as Codex writes them.
  tokenCount("2026-11-01T10:05:00.000Z", null, {
    primary: { used_percent: 30, window_minutes: 300, resets_at: FUTURE },
  }),
].join("\n")

describe("Codex rollouts", () => {
  let home = ""

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "usage-codex-"))
  })

  afterEach(() => {
    fs.rmSync(home, { recursive: true, force: true })
  })

  function place(relative: string, body: string | Buffer): string {
    const file = path.join(home, relative)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, body)
    return file
  }

  const expected = {
    input: 300,
    cacheRead: 700,
    output: 50,
    reasoning: 20,
    total: 1050,
    rateLimitsAt: Date.parse("2026-11-01T10:05:00.000Z"),
  }

  it("reads the token split and the last limits from a live rollout", async () => {
    const file = place("sessions/2026/11/01/rollout-a.jsonl", `${rollout}\n`)
    const usage = await scanRolloutUsage(file)
    expect(usage).toMatchObject({ ...expected, file })
    expect(usage?.rateLimits).toMatchObject({ primary: { used_percent: 30 } })
  })

  it.skipIf(!canZstd)(
    "reads the same from a rollout Codex compressed",
    async () => {
      const file = place(
        "sessions/2026/11/01/rollout-a.jsonl.zst",
        zlib.zstdCompressSync(Buffer.from(`${rollout}\n`))
      )
      const usage = await scanRolloutUsage(file)
      expect(usage).toMatchObject({ ...expected, file })
      expect(usage?.rateLimits).toMatchObject({
        primary: { used_percent: 30 },
      })
    }
  )

  it.skipIf(!canZstd)(
    "reads a damaged compressed rollout as one without a tally",
    async () => {
      const file = place(
        "sessions/2026/11/01/rollout-a.jsonl.zst",
        Buffer.from("not zstd at all")
      )
      expect(await scanRolloutUsage(file)).toMatchObject({
        total: 0,
        rateLimits: null,
      })
    }
  )

  it("finds a rollout where Codex compressed or archived it", async () => {
    const live = place("sessions/2026/11/01/rollout-live.jsonl", "{}\n")
    const compressed = place(
      "sessions/2026/11/01/rollout-done.jsonl.zst",
      "zst"
    )
    const archived = place("archived_sessions/rollout-old.jsonl.zst", "zst")
    const recorded = (name: string) =>
      path.join(home, "sessions", "2026", "11", "01", name)

    expect(await findRollout(home, live)).toBe(live)
    expect(await findRollout(home, `\\\\?\\${live}`)).toBe(live)
    expect(await findRollout(home, recorded("rollout-done.jsonl"))).toBe(
      compressed
    )
    expect(await findRollout(home, recorded("rollout-old.jsonl"))).toBe(
      archived
    )
    expect(await findRollout(home, recorded("rollout-gone.jsonl"))).toBeNull()
  })
})

/** A `token_count` with the running total and the request's own prompt. */
function requestCount(
  input: number,
  cached: number,
  output: number,
  prompt: number
): string {
  return JSON.stringify({
    type: "event_msg",
    payload: {
      type: "token_count",
      info: {
        total_token_usage: {
          input_tokens: input,
          cached_input_tokens: cached,
          output_tokens: output,
          total_tokens: input + output,
        },
        last_token_usage: { input_tokens: prompt },
      },
    },
  })
}

function threadSettings(tier: string | null, model = "gpt-6.3-astra") {
  return JSON.stringify({
    type: "event_msg",
    payload: {
      type: "thread_settings_applied",
      thread_settings: { model, service_tier: tier },
    },
  })
}

function turnContext(model: string) {
  return JSON.stringify({ type: "turn_context", payload: { model } })
}

describe("Codex rollout pricing", () => {
  let home = ""

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "usage-codex-price-"))
  })

  afterEach(() => {
    fs.rmSync(home, { recursive: true, force: true })
  })

  const lines = [
    // Before the rollout names a model or tier: its first ones apply.
    requestCount(100, 0, 10, 100),
    threadSettings("priority"),
    requestCount(400, 200, 30, 300),
    // One request past 272K tokens.
    requestCount(300_400, 200, 40, 300_000),
    threadSettings(null),
    turnContext("gpt-5.6-sol"),
    requestCount(300_500, 200, 45, 100),
  ]

  it("splits usage by each request's model, service tier and prompt size", async () => {
    const file = path.join(home, "rollout.jsonl")
    fs.writeFileSync(file, `${lines.join("\n")}\n`)
    const usage = await scanRolloutUsage(file)
    expect(usage).toMatchObject({
      input: 300_300,
      cacheRead: 200,
      output: 45,
      total: 300_545,
    })
    const tallies = rolloutPriceTallies(usage!, "gpt-6-sol")
    expect(Object.fromEntries(tallies.byKey)).toEqual({
      "gpt-6.3-astra|fast": {
        input: 200,
        output: 30,
        cacheRead: 200,
        cacheWrite5m: 0,
        cacheWrite1h: 0,
      },
      "gpt-6.3-astra|fast|long": {
        input: 300_000,
        output: 10,
        cacheRead: 0,
        cacheWrite5m: 0,
        cacheWrite1h: 0,
      },
      "gpt-5.6-sol": {
        input: 100,
        output: 5,
        cacheRead: 0,
        cacheWrite5m: 0,
        cacheWrite1h: 0,
      },
    })
    expect(Object.fromEntries(tallies.tokensByModel)).toEqual({
      "gpt-6.3-astra": 300_440,
      "gpt-5.6-sol": 105,
    })
    expect(tallies.byTier).toEqual({
      standard: 105,
      fast: 300_440,
      ultrafast: 0,
      flex: 0,
      unrecorded: 0,
    })
    expect(tallies.longContext).toBe(300_010)
  })

  it("prices a rollout that names no tier at Standard, as unrecorded", async () => {
    const file = path.join(home, "rollout-old.jsonl")
    fs.writeFileSync(file, `${rollout}\n`)
    const tallies = rolloutPriceTallies(
      (await scanRolloutUsage(file))!,
      "gpt-6-sol"
    )
    expect(Object.fromEntries(tallies.byKey)).toEqual({
      "gpt-6-sol": {
        input: 300,
        output: 50,
        cacheRead: 700,
        cacheWrite5m: 0,
        cacheWrite1h: 0,
      },
    })
    expect(tallies.byTier.unrecorded).toBe(1050)
  })

  it("reads a growing rollout on from where the last scan stopped", async () => {
    const file = path.join(home, "rollout-live.jsonl")
    fs.writeFileSync(file, `${lines.slice(0, 3).join("\n")}\n`)
    const first = await scanRolloutAppend(file, null)
    // A line still being written is left for the next scan.
    fs.appendFileSync(file, lines[3]!.slice(0, 20))
    const partial = await scanRolloutAppend(file, structuredClone(first!))
    expect(partial!.offset).toBe(first!.offset)
    fs.appendFileSync(
      file,
      `${lines[3]!.slice(20)}\n${lines.slice(4).join("\n")}\n`
    )
    const resumed = await scanRolloutAppend(file, structuredClone(partial!))
    const whole = await scanRolloutUsage(file)
    expect(resumed!.offset).toBe(fs.statSync(file).size)
    expect(resumed!.value.parts).toEqual(whole!.parts)
    expect(resumed!.value.total).toBe(whole!.total)
  })
})

describe("rateLimitsOf", () => {
  it("leaves out a window that reset since Codex reported it", () => {
    const now = Date.parse("2026-11-17T00:00:00.000Z")
    const { limits, plan } = rateLimitsOf(
      {
        plan_type: "pro",
        primary: {
          used_percent: 40,
          window_minutes: 10_080,
          resets_at: Math.floor(Date.parse("2026-11-05T19:12:21Z") / 1000),
        },
        secondary: {
          used_percent: 5,
          window_minutes: 300,
          resets_at: Math.floor(Date.parse("2026-11-17T03:00:00Z") / 1000),
        },
      },
      now
    )
    expect(plan).toBe("pro")
    expect(limits).toEqual([
      {
        id: "secondary",
        label: "5-hour limit",
        usedPercent: 5,
        resetsAt: "2026-11-17T03:00:00.000Z",
        resetLabel: null,
      },
    ])
  })

  it("leaves out a window that does not say how much is used", () => {
    const window = { window_minutes: 300, resets_at: FUTURE }
    const { limits } = rateLimitsOf({
      primary: window,
      secondary: { ...window, used_percent: null },
    })
    expect(limits).toEqual([])
    expect(
      rateLimitsOf({ primary: { ...window, used_percent: 0 } }).limits
    ).toMatchObject([{ id: "primary", usedPercent: 0 }])
  })
})

describe("the Codex report", () => {
  let home: string
  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "bc-codex-report-"))
    vi.spyOn(os, "homedir").mockReturnValue(home)
    vi.stubEnv("CODEX_HOME", "")
  })
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    fs.rmSync(home, { recursive: true, force: true })
  })

  /** A Codex folder whose index names a rollout on disk and a deleted one. */
  function writeCodexFolder(folder: string) {
    fs.mkdirSync(folder, { recursive: true })
    const kept = path.join(folder, "rollout-kept.jsonl")
    fs.writeFileSync(kept, `${rollout}\n`)
    const db = new Database(path.join(folder, "state_5.sqlite"))
    db.exec(`CREATE TABLE threads (id TEXT, rollout_path TEXT, created_at INTEGER,
      updated_at INTEGER, tokens_used INTEGER, model TEXT, reasoning_effort TEXT,
      cli_version TEXT, cwd TEXT)`)
    const insert = db.prepare(
      "INSERT INTO threads VALUES (?, ?, 1793000000, 1793000000, 1050, 'gpt-5.4', NULL, NULL, NULL)"
    )
    insert.run("kept", kept)
    insert.run("deleted", path.join(folder, "rollout-deleted.jsonl"))
    db.close()
  }

  it("reads the folder CODEX_HOME names", async () => {
    const moved = path.join(home, "moved")
    writeCodexFolder(moved)
    vi.stubEnv("CODEX_HOME", moved)
    const report = await collectCodexUsage({ dataDir: null, refresh: true })
    expect(report.summary.sessions).toBe(2)
    expect(JSON.stringify(report)).not.toContain(path.basename(home))
  })

  it("says why the token split does not cover every token", async () => {
    writeCodexFolder(path.join(home, ".codex"))
    const report = await collectCodexUsage({ dataDir: null, refresh: true })
    expect(report.summary.totalTokens).toBe(2100)
    const note = report.notes.find((text) => text.includes("token split"))
    expect(note).toContain("covers 50% of those tokens")
    // Session logs are read whole, so no tail is to blame.
    expect(note).toMatch(/missing, unreadable or too large/)
    expect(note).not.toMatch(/tail/)
  })
})
