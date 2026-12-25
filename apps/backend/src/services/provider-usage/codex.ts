import Database from "better-sqlite3"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import zlib from "node:zlib"
import {
  detectCodexCliAsync,
  isCodexCliAuthenticatedAsync,
} from "../../cli/detect"
import { scanAppendOnlyWithCache, type AppendScan } from "./cache"
import {
  OPENAI_LONG_CONTEXT_TOKENS,
  PriceBook,
  normalizeModelId,
  openAiPriceTier,
  priceKey,
  priceKeyModel,
  priceModels,
  tokenTotal,
  type PriceTier,
  type PricedTokens,
} from "./pricing"
import {
  forEachLineMatchingAny,
  numberValue,
  parseJson,
  record,
  stringValue,
} from "./jsonl"
import {
  addDay,
  addDayModel,
  addPricedTokens,
  addTokens,
  countMax,
  localDay,
  modelLabel,
  percent,
  summarize,
  topEntries,
  variantsDetail,
  type DayBucket,
} from "./shared"
import {
  emptyTokenBreakdown,
  type ProviderUsageReport,
  type UsageInsight,
  type UsageLimit,
  type UsageList,
  type UsageTokenBreakdown,
} from "./types"

/**
 * Codex has no usage command, but it keeps an authoritative index.
 *
 * `~/.codex/state_<n>.sqlite` stores one row per thread with `tokens_used`,
 * which matches the final `total_token_usage.total_tokens` of that thread's
 * rollout exactly. The split into input, cache and output, and the rate
 * limits, are only in the rollouts (gigabytes, single files past 7 GB).
 *
 * Codex compresses a finished rollout to `<name>.jsonl.zst` (one zstd frame,
 * so it can only be read from the start) and moves archived ones to
 * `archived_sessions`, while the index keeps the original `.jsonl` path.
 */

/** Bytes read at a time from a plain rollout. */
const ROLLOUT_CHUNK_BYTES = 4 * 1024 * 1024
/** Decompressed bytes handed over at a time when reading a `.zst` rollout. */
const ZSTD_CHUNK_BYTES = 1024 * 1024
/**
 * Cap compressed `.jsonl.zst` archive size scanned inline. Multi-gigabyte
 * compressed rollouts (e.g. >128 MB compressed = tens of GB uncompressed)
 * would saturate CPU and stall the backend for ~90s; `state_<n>.sqlite` still
 * provides exact `tokens_used` for those threads.
 */
const MAX_ZSTD_ROLLOUT_BYTES = 128 * 1024 * 1024
/**
 * The rollout cache's format. 1: compressed and archived rollouts are read,
 * and each entry keeps its rollout's last rate limits. 2: rollouts are read
 * whole, split by the model, service tier and context size of each request,
 * and a live one is read on from where the last scan stopped.
 */
const ROLLOUT_CACHE_REVISION = 2
/** Node 22.15+ decompresses zstd; an older runtime skips those rollouts. */
const CAN_READ_ZSTD = typeof zlib.createZstdDecompress === "function"
const WINDOWS_LONG_PATH_PREFIX = `\\\\?\\`

interface CodexThreadRow {
  id: string
  rollout_path: string | null
  created_at: number | null
  updated_at: number | null
  tokens_used: number | null
  model: string | null
  reasoning_effort: string | null
  cli_version: string | null
  cwd: string | null
}

/** Codex versions its local databases (`state_5.sqlite`); use the newest. */
function newestDatabase(home: string, prefix: string): string | null {
  let entries: string[]
  try {
    entries = fs.readdirSync(home)
  } catch {
    return null
  }
  const pattern = new RegExp(`^${prefix}_(\\d+)\\.sqlite$`)
  const newest = entries
    .map((name) => pattern.exec(name))
    .filter((match): match is RegExpExecArray => match !== null)
    .map((match) => ({ name: match[0], version: Number(match[1]) }))
    .sort((a, b) => b.version - a.version)
    .at(0)
  return newest ? path.join(home, newest.name) : null
}

/**
 * Summed turn durations per thread — the time Codex actually worked, as
 * opposed to the span between a thread's first and last message, which counts
 * every night a thread sat open.
 */
function readActiveDurations(home: string): Map<string, number> {
  const durations = new Map<string, number>()
  const databasePath = newestDatabase(home, "thread_history")
  if (!databasePath) return durations
  let db: Database.Database
  try {
    db = new Database(databasePath, { readonly: true, fileMustExist: true })
  } catch {
    return durations
  }
  try {
    const rows = db
      .prepare(
        `SELECT thread_id, SUM(duration_ms) AS ms
         FROM thread_turns WHERE duration_ms IS NOT NULL
         GROUP BY thread_id`
      )
      .all() as Array<{ thread_id: string; ms: number | null }>
    for (const row of rows) durations.set(row.thread_id, numberValue(row.ms))
  } catch {
    return durations
  } finally {
    db.close()
  }
  return durations
}

function readThreads(databasePath: string): CodexThreadRow[] {
  let db: Database.Database
  try {
    db = new Database(databasePath, { readonly: true, fileMustExist: true })
  } catch {
    return []
  }
  try {
    return db
      .prepare(
        `SELECT id, rollout_path, created_at, updated_at, tokens_used,
                model, reasoning_effort, cli_version, cwd
         FROM threads`
      )
      .all() as CodexThreadRow[]
  } catch {
    return []
  } finally {
    db.close()
  }
}

function localPath(value: string): string {
  return value.startsWith(WINDOWS_LONG_PATH_PREFIX)
    ? value.slice(WINDOWS_LONG_PATH_PREFIX.length)
    : value
}

function windowLabel(minutes: number, fallback: string): string {
  if (minutes === 10_080) return "Weekly limit"
  if (minutes === 300) return "5-hour limit"
  if (minutes > 0 && minutes % 60 === 0) return `${minutes / 60}-hour limit`
  return fallback
}

/**
 * The usage limits in a `rate_limits` block, and the plan it names. A window
 * whose reset has passed since Codex wrote the block is left out: its new
 * share is unknown until Codex reports again with its next turn.
 */
export function rateLimitsOf(
  block: Record<string, unknown>,
  now = Date.now()
): {
  limits: UsageLimit[]
  plan: string | null
} {
  const limits: UsageLimit[] = []
  for (const key of ["primary", "secondary"] as const) {
    const window = record(block[key])
    if (!window) continue
    const usedPercent = window.used_percent
    if (typeof usedPercent !== "number" || !Number.isFinite(usedPercent)) {
      continue
    }
    const resetsAtSeconds = numberValue(window.resets_at)
    if (resetsAtSeconds > 0 && resetsAtSeconds * 1000 <= now) continue
    const resetsAt =
      resetsAtSeconds > 0
        ? new Date(resetsAtSeconds * 1000).toISOString()
        : null
    limits.push({
      id: key,
      label: windowLabel(
        numberValue(window.window_minutes),
        key === "primary" ? "Primary limit" : "Secondary limit"
      ),
      usedPercent,
      resetsAt,
      resetLabel: null,
    })
  }
  return { limits, plan: stringValue(block.plan_type) }
}

/**
 * Where a thread's rollout is now: as recorded while it is in use, with
 * `.zst` once Codex compressed it, or in `archived_sessions`.
 */
export async function findRollout(
  home: string,
  recorded: string
): Promise<string | null> {
  const plain = localPath(recorded)
  const archived = path.join(home, "archived_sessions", path.basename(plain))
  for (const candidate of [
    plain,
    `${plain}.zst`,
    archived,
    `${archived}.zst`,
  ]) {
    try {
      if ((await fs.promises.stat(candidate)).isFile()) return candidate
    } catch {
      // Try the next place.
    }
  }
  return null
}

/** `[input, output, cacheRead, cacheWrite]` of one `rolloutPartKey`. */
type RolloutPartTokens = [number, number, number, number]

/**
 * The last `total_token_usage`: input (cached included), cached input,
 * output (reasoning included), reasoning, cache writes, total.
 */
type RolloutTotals = [number, number, number, number, number, number]

/** Where a scan of a rollout stands, so a live one is read on from there. */
interface RolloutScanState {
  model: string | null
  /** The service tier in force; `null` until the rollout names one. */
  tier: string | null
  last: RolloutTotals | null
}

export interface RolloutUsage extends UsageTokenBreakdown {
  total: number
  /** Carried so a cached entry can still be mapped back to its thread. */
  file: string
  rateLimits: Record<string, unknown> | null
  rateLimitsAt: number | null
  /**
   * Tokens by `rolloutPartKey`: the model, service tier and context size
   * that were in force for each request. `?` stands for a model or tier the
   * rollout had not named yet; `rolloutPriceTallies` resolves it.
   */
  parts: Record<string, RolloutPartTokens>
  /** The first model and service tier the rollout names. */
  firstModel: string | null
  firstTier: string | null
  state: RolloutScanState
}

const UNNAMED = "?"
/** Lines that carry usage, or change the model or service tier after them. */
const ROLLOUT_MARKERS = [
  '"token_count"',
  '"turn_context"',
  '"thread_settings_applied"',
] as const

function rolloutPartKey(
  model: string | null,
  tier: string | null,
  long: boolean
): string {
  return `${model ?? UNNAMED}|${tier ?? UNNAMED}|${long ? "long" : "short"}`
}

function emptyRolloutUsage(file: string): RolloutUsage {
  return {
    ...emptyTokenBreakdown(),
    total: 0,
    file,
    rateLimits: null,
    rateLimitsAt: null,
    parts: {},
    firstModel: null,
    firstTier: null,
    state: { model: null, tier: null, last: null },
  }
}

function setRolloutModel(usage: RolloutUsage, value: unknown): void {
  const model = stringValue(value)
  if (!model) return
  usage.state.model = normalizeModelId(model)
  usage.firstModel ??= usage.state.model
}

function setRolloutTier(usage: RolloutUsage, value: unknown): void {
  // An explicit null is Codex's default, Standard processing.
  const tier = stringValue(value)?.trim().toLowerCase() || "default"
  usage.state.tier = tier
  usage.firstTier ??= tier
}

/**
 * Adds the usage a `token_count` reports since the previous one. Codex
 * counts `cached_input_tokens` inside `input_tokens` and
 * `reasoning_output_tokens` inside `output_tokens`, so the cached share is
 * subtracted out to match how every other provider reports.
 */
function addRolloutTotals(
  usage: RolloutUsage,
  totals: Record<string, unknown>,
  request: Record<string, unknown> | null
): void {
  const now: RolloutTotals = [
    numberValue(totals.input_tokens),
    numberValue(totals.cached_input_tokens),
    numberValue(totals.output_tokens),
    numberValue(totals.reasoning_output_tokens),
    numberValue(totals.cache_write_input_tokens),
    numberValue(totals.total_tokens),
  ]
  const before = usage.state.last
  // A counter that went back means Codex started counting from zero again.
  const restarted =
    before === null || now.some((value, index) => value < before[index]!)
  const delta = now.map((value, index) =>
    before === null || restarted ? value : value - before[index]!
  ) as RolloutTotals
  usage.state.last = now
  const cacheRead = Math.min(delta[1], delta[0])
  const input = delta[0] - cacheRead
  usage.input += input
  usage.cacheRead += cacheRead
  usage.output += delta[2]
  usage.reasoning += delta[3]
  usage.cacheWrite += delta[4]
  usage.total += delta[5]
  if (input + cacheRead + delta[2] + delta[4] === 0) return
  // `last_token_usage` is the request itself; its prompt decides the rate.
  const long = numberValue(request?.input_tokens) > OPENAI_LONG_CONTEXT_TOKENS
  const key = rolloutPartKey(usage.state.model, usage.state.tier, long)
  const part = (usage.parts[key] ??= [0, 0, 0, 0])
  part[0] += input
  part[1] += delta[2]
  part[2] += cacheRead
  part[3] += delta[4]
}

function applyRolloutLine(usage: RolloutUsage, line: string): void {
  const row = parseJson(line)
  const payload = record(row?.payload)
  if (!row || !payload) return
  if (row.type === "turn_context") {
    setRolloutModel(usage, payload.model)
    if ("service_tier" in payload) setRolloutTier(usage, payload.service_tier)
    return
  }
  if (payload.type === "thread_settings_applied") {
    const settings = record(payload.thread_settings)
    if (!settings) return
    setRolloutModel(usage, settings.model)
    if ("service_tier" in settings) setRolloutTier(usage, settings.service_tier)
    return
  }
  if (payload.type !== "token_count") return
  const info = record(payload.info)
  const totals = record(info?.total_token_usage)
  if (totals) addRolloutTotals(usage, totals, record(info?.last_token_usage))
  const limits = record(payload.rate_limits)
  if (limits) {
    usage.rateLimits = limits
    const at = Date.parse(stringValue(row.timestamp) ?? "")
    usage.rateLimitsAt = Number.isFinite(at) ? at : null
  }
}

/** The decompressed bytes of a `.zst` rollout, in order. */
async function* zstdChunks(file: string): AsyncGenerator<Buffer> {
  const source = fs.createReadStream(file, { highWaterMark: ZSTD_CHUNK_BYTES })
  const decompress = zlib.createZstdDecompress({ chunkSize: ZSTD_CHUNK_BYTES })
  source.on("error", (error) => decompress.destroy(error))
  source.pipe(decompress)
  try {
    for await (const chunk of decompress) yield chunk as Buffer
  } finally {
    source.destroy()
    decompress.destroy()
  }
}

/** The bytes of a plain rollout from `start`, in order. */
async function* fileChunks(
  file: string,
  start: number
): AsyncGenerator<Buffer> {
  const source = fs.createReadStream(file, {
    start,
    highWaterMark: ROLLOUT_CHUNK_BYTES,
  })
  try {
    for await (const chunk of source) yield chunk as Buffer
  } finally {
    source.destroy()
  }
}

/**
 * Reads a rollout's usage, split by the model, service tier and context
 * size of each request. A live rollout that only grew is read on from where
 * the last scan stopped; a compressed one is read whole, once.
 */
export async function scanRolloutAppend(
  file: string,
  from: AppendScan<RolloutUsage> | null
): Promise<AppendScan<RolloutUsage> | null> {
  if (file.endsWith(".zst")) {
    if (!CAN_READ_ZSTD) return null
    const usage = emptyRolloutUsage(file)
    let size = 0
    try {
      size = (await fs.promises.stat(file)).size
      if (size <= MAX_ZSTD_ROLLOUT_BYTES) {
        await forEachLineMatchingAny(
          zstdChunks(file),
          ROLLOUT_MARKERS,
          (line) => applyRolloutLine(usage, line),
          { includePartialLine: true }
        )
      }
    } catch {
      // A damaged archive reads as one without a tally.
      return { value: emptyRolloutUsage(file), offset: size }
    }
    return { value: usage, offset: size }
  }
  const usage = from?.value ?? emptyRolloutUsage(file)
  const start = from?.offset ?? 0
  try {
    await fs.promises.access(file, fs.constants.R_OK)
    const consumed = await forEachLineMatchingAny(
      fileChunks(file, start),
      ROLLOUT_MARKERS,
      (line) => applyRolloutLine(usage, line)
    )
    return { value: usage, offset: start + consumed }
  } catch {
    return null
  }
}

/** A rollout's usage, read from the start. */
export async function scanRolloutUsage(
  file: string
): Promise<RolloutUsage | null> {
  return (await scanRolloutAppend(file, null))?.value ?? null
}

export interface RolloutPriceTallies {
  /** Tokens by `priceKey`. */
  byKey: Map<string, PricedTokens>
  /** Each model's tokens, to split a thread's indexed total. */
  tokensByModel: Map<string, number>
  /** Tokens by the tier they were priced at. */
  byTier: Record<PriceTier | "standard" | "unrecorded", number>
  /** Tokens of requests past the long-context threshold. */
  longContext: number
}

/**
 * A rollout's tallies, keyed for pricing. Usage before the rollout named a
 * model belongs to its first model, or to the one the thread index gives.
 * Usage before it named a tier is priced at the first tier it names: Codex
 * applies a thread's settings when its first turn starts. A rollout that
 * names no tier at all predates the record, and is priced at Standard.
 */
export function rolloutPriceTallies(
  usage: RolloutUsage,
  indexModel: string | null
): RolloutPriceTallies {
  const tallies: RolloutPriceTallies = {
    byKey: new Map(),
    tokensByModel: new Map(),
    byTier: { standard: 0, fast: 0, ultrafast: 0, flex: 0, unrecorded: 0 },
    longContext: 0,
  }
  for (const [key, part] of Object.entries(usage.parts ?? {})) {
    const [named = UNNAMED, recorded = UNNAMED, size] = key.split("|")
    const model = named === UNNAMED ? (usage.firstModel ?? indexModel) : named
    if (!model) continue
    const serviceTier = recorded === UNNAMED ? usage.firstTier : recorded
    const tier = openAiPriceTier(serviceTier)
    const long = size === "long"
    const tokens: PricedTokens = {
      input: part[0],
      output: part[1],
      cacheRead: part[2],
      cacheWrite5m: part[3],
      cacheWrite1h: 0,
    }
    const total = tokenTotal(tokens)
    addPricedTokens(
      tallies.byKey,
      priceKey(model, { tier, longContext: long }),
      tokens
    )
    tallies.tokensByModel.set(
      model,
      (tallies.tokensByModel.get(model) ?? 0) + total
    )
    tallies.byTier[
      serviceTier === null ? "unrecorded" : (tier ?? "standard")
    ] += total
    if (long) tallies.longContext += total
  }
  return tallies
}

/**
 * Splits a thread's indexed total over the models its rollout used, in
 * proportion, so the index stays the source of the totals.
 */
function splitByModel(
  tokens: number,
  shares: ReadonlyMap<string, number>
): Array<[string, number]> {
  const sum = [...shares.values()].reduce((total, value) => total + value, 0)
  if (sum <= 0) return []
  const split: Array<[string, number]> = []
  let running = 0
  let assigned = 0
  for (const [model, share] of shares) {
    running += share
    // Rounding the running total keeps the parts adding up to `tokens`.
    const next = Math.round((tokens * running) / sum)
    split.push([model, next - assigned])
    assigned = next
  }
  return split
}

function projectLabel(cwd: string | null): string | null {
  if (!cwd) return null
  const normalized = localPath(cwd).replace(/[\\/]+$/, "")
  const base = normalized.split(/[\\/]/).filter(Boolean).at(-1)
  return base ?? null
}

/** What the Codex cost covers, beyond the Standard short-context rates. */
function codexPriceNotes(
  tiers: RolloutPriceTallies["byTier"],
  longContext: number
): string[] {
  const total =
    tiers.standard +
    tiers.fast +
    tiers.ultrafast +
    tiers.flex +
    tiers.unrecorded
  if (total <= 0) return []
  const notes: string[] = []
  if (tiers.fast > 0) {
    notes.push(
      `${percent(tiers.fast / total)} of these tokens ran in Fast mode (priority processing) and are priced at OpenAI's Fast rates: twice Standard on most models, 2.5x on GPT-5.5.`
    )
  }
  if (tiers.ultrafast > 0) {
    notes.push(
      `${percent(tiers.ultrafast / total)} ran in Ultrafast and are priced at OpenAI's Ultrafast rates.`
    )
  }
  if (tiers.flex > 0) {
    notes.push(
      `${percent(tiers.flex / total)} ran on Flex, at half the Standard rate.`
    )
  }
  if (tiers.unrecorded > 0) {
    notes.push(
      `${percent(tiers.unrecorded / total)} come from sessions logged before Codex recorded the service tier. They are priced at Standard, so any that ran in Fast mode cost more than shown.`
    )
  }
  if (longContext > 0) {
    notes.push(
      `Requests with a prompt over 272K tokens (${percent(longContext / total)} of these tokens) are priced at OpenAI's long-context rates.`
    )
  }
  return notes
}

export async function collectCodexUsage(options: {
  dataDir: string | null
  refresh: boolean
}): Promise<ProviderUsageReport> {
  const startedAt = Date.now()
  const home = path.join(os.homedir(), ".codex")
  const detected = await detectCodexCliAsync(undefined, {
    isAuthenticated: isCodexCliAuthenticatedAsync,
    authType: "cli",
  })
  const databasePath = newestDatabase(home, "state")
  const threads = databasePath ? readThreads(databasePath) : []
  const activeDurations = readActiveDurations(home)

  // Keyed by the file found on disk, which is what the scan reports.
  const located = await Promise.all(
    threads.map(async (thread) => ({
      thread,
      file: thread.rollout_path
        ? await findRollout(home, thread.rollout_path)
        : null,
    }))
  )
  const rollouts: string[] = []
  let missingRollouts = 0
  for (const { thread, file } of located) {
    if (file) rollouts.push(file)
    else if (thread.rollout_path && numberValue(thread.tokens_used) > 0)
      missingRollouts += 1
  }

  // Reading a compressed rollout takes the whole file, so they are read one
  // at a time: once, behind the page, and cached for good after that. A live
  // rollout is read on from where the last scan stopped.
  const split = await scanAppendOnlyWithCache<RolloutUsage>({
    dataDir: options.dataDir,
    scope: "codex",
    revision: ROLLOUT_CACHE_REVISION,
    concurrency: 1,
    files: rollouts,
    scan: scanRolloutAppend,
  })
  const usageByFile = new Map(
    split.values.map((usage) => [usage.file, usage] as const)
  )

  const priceBook = new PriceBook(options.dataDir)
  const daily = new Map<string, DayBucket>()
  const models = new Map<string, number>()
  const efforts = new Map<string, number>()
  const projects = new Map<string, number>()
  const priceTallies = new Map<string, PricedTokens>()
  const variantsByModel = new Map<string, Map<string, PricedTokens>>()
  const tierTokens: RolloutPriceTallies["byTier"] = {
    standard: 0,
    fast: 0,
    ultrafast: 0,
    flex: 0,
    unrecorded: 0,
  }
  let longContextTokens = 0
  let longestSessionMs = 0
  let totalTokens = 0
  for (const { thread, file } of located) {
    const threadTokens = numberValue(thread.tokens_used)
    const created = numberValue(thread.created_at)
    // A thread's tokens land on the day it started: Codex records one
    // running total per thread, not a per-day series.
    const day = created > 0 ? localDay(created * 1000) : null
    if (day) {
      addDay(daily, day, { tokens: threadTokens, messages: 0, sessions: 1 })
    }
    totalTokens += threadTokens
    const activeMs = activeDurations.get(thread.id)
    if (activeMs !== undefined) {
      longestSessionMs = Math.max(longestSessionMs, activeMs)
    }
    const effort = stringValue(thread.reasoning_effort)
    if (effort) efforts.set(effort, (efforts.get(effort) ?? 0) + 1)
    const project = projectLabel(thread.cwd)
    if (project) {
      projects.set(project, (projects.get(project) ?? 0) + threadTokens)
    }

    const indexed = stringValue(thread.model)
    const indexModel = indexed ? normalizeModelId(indexed) : null
    const usage = file ? usageByFile.get(file) : undefined
    const tallies = usage ? rolloutPriceTallies(usage, indexModel) : null
    // The index names one model per thread; the rollout knows each turn's.
    const shares =
      tallies && tallies.tokensByModel.size > 0
        ? tallies.tokensByModel
        : new Map<string, number>(indexModel ? [[indexModel, 1]] : [])
    for (const [model, value] of splitByModel(threadTokens, shares)) {
      models.set(model, (models.get(model) ?? 0) + value)
      if (day && value > 0) addDayModel(daily, day, model, value)
    }
    if (!tallies) continue
    for (const tier of Object.keys(tierTokens) as Array<
      keyof typeof tierTokens
    >) {
      tierTokens[tier] += tallies.byTier[tier]
    }
    longContextTokens += tallies.longContext
    const threadVariants = new Map<string, Map<string, PricedTokens>>()
    for (const [key, add] of tallies.byKey) {
      const model = priceKeyModel(key)
      addPricedTokens(priceTallies, key, add)
      for (const target of [variantsByModel, threadVariants]) {
        const variants = target.get(model) ?? new Map<string, PricedTokens>()
        addPricedTokens(variants, key, add)
        target.set(model, variants)
      }
    }
    // Each rollout's cost lands on the day its thread started, like its tokens.
    if (!day) continue
    for (const [model, variants] of threadVariants) {
      addDayModel(daily, day, model, 0, variantsDetail(priceBook, variants))
    }
  }

  // The freshest limits Codex reported, from whichever rollout holds them.
  let latestLimits: RolloutUsage | null = null
  for (const usage of split.values) {
    if (
      usage.rateLimits &&
      usage.rateLimitsAt !== null &&
      (latestLimits === null ||
        usage.rateLimitsAt > (latestLimits.rateLimitsAt ?? 0))
    ) {
      latestLimits = usage
    }
  }
  const { limits, plan } = latestLimits?.rateLimits
    ? rateLimitsOf(latestLimits.rateLimits)
    : { limits: [], plan: null }
  const tokens = emptyTokenBreakdown()
  let splitTotal = 0
  for (const usage of split.values) {
    addTokens(tokens, usage)
    splitTotal += usage.total
  }
  const { pricing, costByModel } = priceModels(
    priceBook,
    priceTallies,
    codexPriceNotes(tierTokens, longContextTokens)
  )

  const summary = summarize({
    daily,
    tokens,
    totalTokens,
    sessions: threads.length,
    messages: 0,
    longestSessionMs,
  })

  const insights: UsageInsight[] = []
  const effort = countMax(efforts)
  if (effort) {
    insights.push({
      id: "effort",
      label: "Most used reasoning effort",
      value: `${effort.key} · ${percent(effort.share)}`,
    })
  }
  insights.push({
    id: "chats",
    label: "Chats in total",
    value: threads.length.toLocaleString("en-US"),
  })
  if (threads.length > 0) {
    insights.push({
      id: "average",
      label: "Average tokens per chat",
      value: new Intl.NumberFormat("en-US", {
        notation: "compact",
        maximumFractionDigits: 1,
      }).format(Math.round(totalTokens / threads.length)),
    })
  }
  if (models.size > 0) {
    insights.push({
      id: "models",
      label: "Models used",
      value: models.size.toLocaleString("en-US"),
    })
  }
  const version = detected.version ?? null
  const recordedTier =
    tierTokens.standard +
    tierTokens.fast +
    tierTokens.ultrafast +
    tierTokens.flex
  if (recordedTier > 0) {
    insights.push({
      id: "fast-mode",
      label: "Fast mode",
      value: percent((tierTokens.fast + tierTokens.ultrafast) / recordedTier),
    })
  }
  if (plan) {
    insights.push({ id: "plan", label: "Plan", value: plan })
  }

  const lists: UsageList[] = []
  if (projects.size > 0) {
    lists.push({
      id: "projects",
      title: "Busiest projects",
      unit: "tokens",
      entries: topEntries(projects),
    })
  }

  const notes: string[] = [
    "Token totals come from Codex's own thread index, which records one running total per thread — the day a thread started carries its tokens.",
  ]
  const splitCoverage = totalTokens > 0 ? splitTotal / totalTokens : 1
  if (splitTotal > 0 && splitCoverage < 0.95) {
    notes.push(
      `The token split is read from the end of each session log and covers ${percent(splitCoverage)} of those tokens; the rest belongs to logs whose final tally sits further back than the tail that is read.`
    )
  }
  if (missingRollouts > 0) {
    notes.push(
      `${missingRollouts.toLocaleString("en-US")} session logs named in Codex's index are no longer on disk; their tokens count in the totals, without a split or cost.`
    )
  }
  if (!CAN_READ_ZSTD && rollouts.some((file) => file.endsWith(".zst"))) {
    notes.push(
      "Codex compressed most of its session logs, which this runtime cannot read, so their token split and cost are missing."
    )
  }
  if (!databasePath) {
    notes.push("No Codex thread index was found in ~/.codex.")
  }

  const hasData = threads.length > 0
  return {
    provider: "codex",
    label: "Codex",
    status: hasData ? "ready" : detected.installed ? "partial" : "unavailable",
    installed: detected.installed,
    authenticated: detected.authenticated,
    version,
    plan,
    source: databasePath
      ? `${path.basename(databasePath)} + rollout rate limits`
      : "~/.codex",
    fetchedAt: new Date().toISOString(),
    scannedMs: Date.now() - startedAt,
    summary,
    daily: [...daily.entries()]
      .sort((a, b) => (a[0] < b[0] ? -1 : 1))
      .map(([date, bucket]) => ({ date, ...bucket })),
    pricing,
    pricesFile: priceBook.file,
    models: topEntries(models, 20).map((entry) => ({
      ...entry,
      label: modelLabel(entry.id),
      ...variantsDetail(priceBook, variantsByModel.get(entry.id)),
      ...(costByModel.has(normalizeModelId(entry.id))
        ? { cost: costByModel.get(normalizeModelId(entry.id)) }
        : {}),
    })),
    insights,
    lists,
    limits,
    limitsObservedAt:
      latestLimits?.rateLimitsAt != null
        ? new Date(latestLimits.rateLimitsAt).toISOString()
        : null,
    limitNotes: [],
    notes,
  }
}
