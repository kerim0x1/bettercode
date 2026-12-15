import fs from "node:fs"
import path from "node:path"
import type { UsagePricing } from "./types"

/**
 * List prices per million tokens.
 *
 * Only models with a published rate are listed. Anything else stays unpriced
 * and is reported as such rather than estimated — a made-up rate on billions
 * of tokens is worse than an honest gap. Add rates for other providers in
 * `model-prices.json` next to the database; see `readOverrides`.
 *
 * Anthropic rates from platform.claude.com/docs/en/about-claude/pricing,
 * read 2026-12-15. Cache reads are 0.1x the input rate except where noted;
 * cache writes are 1.25x for the 5-minute TTL and 2x for the 1-hour TTL.
 * Claude Haiku 5.5 bills a request by its prompt size, so it is priced only
 * where a transcript records that size (see `PROMPT_SIZE_RATES`).
 *
 * The rate a request pays also depends on how it ran: a processing tier
 * (OpenAI Fast, Ultrafast and Flex, Claude fast mode), a prompt past the
 * provider's long-context threshold, or US-only inference on Claude. Those
 * are recorded per request, so the scanners key their tallies with
 * `priceKey` and `PriceBook` applies the published multipliers.
 */

export interface ModelRate {
  /** USD per 1M tokens. */
  input: number
  output: number
  cacheRead: number
  cacheWrite5m: number
  cacheWrite1h: number
}

export interface PricedTokens {
  input: number
  output: number
  cacheRead: number
  cacheWrite5m: number
  cacheWrite1h: number
}

export interface CostBreakdown {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
}

function rate(
  input: number,
  output: number,
  cacheRead = input * 0.1
): ModelRate {
  return {
    input,
    output,
    cacheRead,
    cacheWrite5m: input * 1.25,
    cacheWrite1h: input * 2,
  }
}

const BUILT_IN: Readonly<Record<string, ModelRate>> = {
  // Anthropic — platform.claude.com pricing, read 2026-12-15.
  "claude-fable-5-2": rate(8, 40, 0.2),
  "claude-mythos-5-2": rate(8, 40, 0.2),
  "claude-fable-5-1": rate(10, 50, 0.25),
  "claude-mythos-5-1": rate(10, 50, 0.25),
  "claude-fable-5": rate(10, 50),
  "claude-mythos-5": rate(10, 50),
  "claude-opus-5-5": rate(4, 20, 0.2),
  "claude-opus-5": rate(5, 25),
  "claude-opus-4-8": rate(5, 25),
  "claude-opus-4-7": rate(5, 25),
  "claude-opus-4-6": rate(5, 25),
  "claude-opus-4-5": rate(5, 25),
  "claude-opus-4-1": rate(15, 75),
  "claude-opus-4": rate(15, 75),
  "claude-sonnet-5-5": rate(2, 10, 0.1),
  "claude-sonnet-5": rate(2, 10),
  "claude-sonnet-4-6": rate(3, 15),
  "claude-sonnet-4-5": rate(3, 15),
  "claude-sonnet-4": rate(3, 15),
  // Prompts up to 100,000 tokens; see `PROMPT_SIZE_RATES`.
  "claude-haiku-5-5": rate(0.1, 0.5, 0.01),
  "claude-haiku-4-5": rate(1, 5),

  // OpenAI — developers.openai.com/api/docs/pricing.md, Standard tier,
  // short context, read 2026-12-15. Cached input is 0.1x except where
  // given; the 30-minute cache write is 1.25x, like Anthropic's 5-minute one.
  "gpt-6.3-astra": rate(8, 40, 0.4),
  "gpt-6.2-astra": rate(8, 40, 0.4),
  "gpt-6.2-sol": rate(2, 10, 0.1),
  "gpt-6.1-terra": rate(1, 5, 0.05),
  "gpt-6.1-sol": rate(2, 10, 0.1),
  "gpt-6-astra": rate(10, 50),
  "gpt-6-sol": rate(2, 10),
  "gpt-6-luna": rate(0.1, 0.5),
  "gpt-6-cyber": rate(20, 100),
  "gpt-5.6-cyber": rate(12.5, 75),
  "gpt-5.6-sol": rate(5, 30),
  "gpt-5.6-terra": rate(2, 12),
  "gpt-5.6-luna": rate(0.2, 1.2),
  "gpt-5.5-pro": rate(30, 180),
  "gpt-5.5-cyber-preview": rate(12.5, 75),
  "gpt-5.5-cyber": rate(12.5, 75),
  "gpt-5.5": rate(5, 30),
  "gpt-5.4-pro": rate(30, 180),
  "gpt-5.4-mini": rate(0.75, 4.5),
  "gpt-5.4-nano": rate(0.2, 1.25),
  "gpt-5.4": rate(2.5, 15),
  "gpt-5.3-codex": rate(1.75, 14),
  "gpt-5.2-pro": rate(21, 168),
  "gpt-5.2-codex": rate(1.75, 14),
  "gpt-5.2": rate(1.75, 14),
  "gpt-5.1": rate(1.25, 10),

  // xAI — docs.x.ai pricing, read 2026-09-22. Cached input is 0.25x of
  // input here (0.15x on Grok 4.5), so those rates are given explicitly.
  "grok-4.7-build-fast": rate(4, 12, 1),
  "grok-4.7": rate(2, 6, 0.5),
  "grok-4.6": rate(2, 6, 0.5),
  "grok-4.5": rate(2, 6, 0.3),
  "grok-build-0.1": rate(1, 2, 0.2),
}

/**
 * Processing tiers with their own published rates. Standard needs no flag.
 * Codex records OpenAI's tier as `service_tier` (`priority` is Fast, renamed
 * on 2026-07-30); Claude Code records fast mode as `usage.speed`.
 */
export type PriceTier = "fast" | "ultrafast" | "flex"

/** How a request ran, where that changes its rate. */
export interface PriceVariant {
  tier?: PriceTier | null
  /**
   * The prompt crossed the model's long-context threshold. `false` states it
   * did not, which only matters for a model priced by prompt size.
   */
  longContext?: boolean | null
  /** Claude `inference_geo: "us"`: 1.1x on every token type. */
  usOnly?: boolean
}

/** A request whose prompt passes this many tokens pays OpenAI's Long rates. */
export const OPENAI_LONG_CONTEXT_TOKENS = 272_000
/** Claude Haiku 5.5 bills a prompt past this many tokens at higher rates. */
export const CLAUDE_PROMPT_TIER_TOKENS = 100_000

/**
 * OpenAI Fast and Claude fast mode, as a multiple of the Standard rate for
 * every token type. A model without a published fast rate is priced at
 * Standard rather than at a guessed premium.
 */
const FAST_MULTIPLIER: Readonly<Record<string, number>> = {
  "gpt-6.3-astra": 2,
  "gpt-6.2-astra": 2,
  "gpt-6.2-sol": 2,
  "gpt-6.1-terra": 2,
  "gpt-6.1-sol": 2,
  "gpt-6-astra": 2,
  "gpt-6-sol": 2,
  "gpt-6-luna": 2,
  "gpt-5.6-sol": 2,
  "gpt-5.6-terra": 2,
  "gpt-5.6-luna": 2,
  "gpt-5.5": 2.5,
  "gpt-5.4-mini": 2,
  "gpt-5.4": 2,
  "gpt-5.3-codex": 2,
  "gpt-5.2": 2,
  "gpt-5.1": 2,
  "claude-fable-5-2": 2,
  "claude-mythos-5-2": 2,
  "claude-opus-5-5": 2,
  "claude-opus-5": 2,
}

/**
 * OpenAI Ultrafast. The GPT-6.2 rates are promotional until 2027-02-28 and
 * become 6x afterwards.
 */
const ULTRAFAST_MULTIPLIER: Readonly<Record<string, number>> = {
  "gpt-6.2-astra": 3,
  "gpt-6.2-sol": 3,
  "gpt-6-astra": 6,
  "gpt-6.1-sol": 6,
}

/** OpenAI Flex, half of Standard. GPT-6.3 Astra and GPT-6.2 have no Flex. */
const FLEX_MODELS: ReadonlySet<string> = new Set([
  "gpt-6.1-terra",
  "gpt-6.1-sol",
  "gpt-6-astra",
  "gpt-6-sol",
  "gpt-6-luna",
  "gpt-5.6-sol",
  "gpt-5.6-terra",
  "gpt-5.6-luna",
  "gpt-5.5-pro",
  "gpt-5.5",
  "gpt-5.4-pro",
  "gpt-5.4-mini",
  "gpt-5.4-nano",
  "gpt-5.4",
  "gpt-5.2",
  "gpt-5.1",
])

/**
 * OpenAI models with Long rates: twice the input and cached input, 1.5x the
 * output, for a request past `OPENAI_LONG_CONTEXT_TOKENS`. Claude 4.6 and
 * later keep their standard rate across the full 1M context.
 */
const LONG_CONTEXT_MODELS: ReadonlySet<string> = new Set([
  "gpt-6.3-astra",
  "gpt-6.2-astra",
  "gpt-6.2-sol",
  "gpt-6.1-terra",
  "gpt-6.1-sol",
  "gpt-6-astra",
  "gpt-6-sol",
  "gpt-6-luna",
  "gpt-6-cyber",
  "gpt-5.6-sol",
  "gpt-5.6-terra",
  "gpt-5.6-luna",
  "gpt-5.5-pro",
  "gpt-5.5",
  "gpt-5.4-pro",
  "gpt-5.4",
])

/**
 * Models whose whole rate depends on the request's prompt size, with the
 * rate past `CLAUDE_PROMPT_TIER_TOKENS`. Their tallies need an explicit
 * `longContext`; without one the size is unknown and the tokens stay
 * unpriced.
 */
const PROMPT_SIZE_RATES: Readonly<Record<string, ModelRate>> = {
  "claude-haiku-5-5": rate(0.5, 2.5, 0.05),
}

/**
 * The key a tally is priced under: the model ID, then the variant flags.
 * A Standard, short-context request keys as the bare model ID, and so does
 * a long prompt on a model whose rate does not depend on it.
 */
export function priceKey(model: string, variant: PriceVariant = {}): string {
  const id = normalizeModelId(model)
  const bySize = id in PROMPT_SIZE_RATES
  const flags: string[] = []
  if (variant.tier) flags.push(variant.tier)
  if (variant.longContext === true && (bySize || LONG_CONTEXT_MODELS.has(id)))
    flags.push("long")
  else if (variant.longContext === false && bySize) flags.push("short")
  if (variant.usOnly) flags.push("us")
  return flags.length > 0 ? `${id}|${flags.join("|")}` : id
}

/** The model a `priceKey` belongs to. */
export function priceKeyModel(key: string): string {
  return normalizeModelId(key.split("|", 1)[0] ?? "")
}

/** OpenAI's `service_tier` as recorded by Codex, or null for Standard. */
export function openAiPriceTier(
  serviceTier: string | null | undefined
): PriceTier | null {
  switch (serviceTier?.trim().toLowerCase()) {
    case "priority":
    case "fast":
      return "fast"
    case "ultrafast":
      return "ultrafast"
    case "flex":
      return "flex"
    default:
      return null
  }
}

function scaleRate(found: ModelRate, input: number, output: number): ModelRate {
  if (input === 1 && output === 1) return found
  return {
    input: found.input * input,
    output: found.output * output,
    cacheRead: found.cacheRead * input,
    cacheWrite5m: found.cacheWrite5m * input,
    cacheWrite1h: found.cacheWrite1h * input,
  }
}

/**
 * xAI bills a whole request at a higher rate once the prompt crosses 200K
 * tokens. Grok's local store records no per-request prompt size, so the
 * table uses the standard rate and the report says so.
 */
export const LONG_CONTEXT_NOTE =
  "Rates are the standard short-context tier. xAI bills a whole request at roughly double once the prompt crosses its long-context threshold, and the local store does not record per-request prompt size, so those requests are under-counted here."

const OVERRIDE_FILE = "model-prices.json"
const PER_MILLION = 1_000_000

/** `claude-haiku-4-5-20251001` and `claude-haiku-4-5` are the same model. */
export function normalizeModelId(model: string): string {
  return model.trim().replace(/-\d{8}$/, "")
}

function readNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : null
}

/**
 * Rates the user added themselves, for providers this file does not ship —
 * `{ "gpt-6-astra": { "input": 1.25, "output": 10 } }`. `cacheRead` and the
 * two cache-write rates fall back to the same multipliers used above.
 */
function readOverrides(dataDir: string | null): Record<string, ModelRate> {
  if (!dataDir) return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(
      fs.readFileSync(path.join(dataDir, OVERRIDE_FILE), "utf8")
    )
  } catch {
    return {}
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {}
  const rates: Record<string, ModelRate> = {}
  for (const [model, value] of Object.entries(
    parsed as Record<string, unknown>
  )) {
    if (!value || typeof value !== "object" || Array.isArray(value)) continue
    const entry = value as Record<string, unknown>
    const input = readNumber(entry.input)
    const output = readNumber(entry.output)
    if (input === null || output === null) continue
    const base = rate(input, output, readNumber(entry.cacheRead) ?? undefined)
    rates[normalizeModelId(model)] = {
      ...base,
      cacheWrite5m: readNumber(entry.cacheWrite5m) ?? base.cacheWrite5m,
      cacheWrite1h: readNumber(entry.cacheWrite1h) ?? base.cacheWrite1h,
    }
  }
  return rates
}

export class PriceBook {
  private readonly overrides: Record<string, ModelRate>
  /** Where a user adds rates this file does not ship. */
  readonly file: string | null

  constructor(dataDir: string | null) {
    this.overrides = readOverrides(dataDir)
    this.file = dataDir ? path.join(dataDir, OVERRIDE_FILE) : null
  }

  get hasOverrides(): boolean {
    return Object.keys(this.overrides).length > 0
  }

  /**
   * The rate for a model ID or a `priceKey`. A user's override replaces the
   * Standard rate; tier, long-context and region multipliers still apply.
   */
  rateFor(key: string): ModelRate | null {
    const [, ...flags] = key.split("|")
    const model = priceKeyModel(key)
    const override = this.overrides[model]
    let found = override ?? BUILT_IN[model]
    if (!found) return null
    let input = 1
    let output = 1
    const long = flags.includes("long")
    const bySize = override ? undefined : PROMPT_SIZE_RATES[model]
    if (bySize) {
      if (long) found = bySize
      else if (!flags.includes("short")) return null
    } else if (long && LONG_CONTEXT_MODELS.has(model)) {
      input *= 2
      output *= 1.5
    }
    const tier = flags.includes("fast")
      ? FAST_MULTIPLIER[model]
      : flags.includes("ultrafast")
        ? ULTRAFAST_MULTIPLIER[model]
        : flags.includes("flex") && FLEX_MODELS.has(model)
          ? 0.5
          : undefined
    if (tier !== undefined) {
      input *= tier
      output *= tier
    }
    if (flags.includes("us")) {
      input *= 1.1
      output *= 1.1
    }
    return scaleRate(found, input, output)
  }

  /**
   * What the cache reads saved against paying the input rate for the same
   * tokens; `null` when the model has no rate.
   */
  cacheSavings(model: string, tokens: PricedTokens): number | null {
    const found = this.rateFor(model)
    if (!found) return null
    return (
      (tokens.cacheRead * Math.max(0, found.input - found.cacheRead)) /
      PER_MILLION
    )
  }

  /** `null` when the model has no rate, so the caller can report the gap. */
  cost(model: string, tokens: PricedTokens): CostBreakdown | null {
    const found = this.rateFor(model)
    if (!found) return null
    return {
      input: (tokens.input * found.input) / PER_MILLION,
      output: (tokens.output * found.output) / PER_MILLION,
      cacheRead: (tokens.cacheRead * found.cacheRead) / PER_MILLION,
      cacheWrite:
        (tokens.cacheWrite5m * found.cacheWrite5m +
          tokens.cacheWrite1h * found.cacheWrite1h) /
        PER_MILLION,
    }
  }
}

export function addCost(target: CostBreakdown, source: CostBreakdown): void {
  target.input += source.input
  target.output += source.output
  target.cacheRead += source.cacheRead
  target.cacheWrite += source.cacheWrite
}

export function emptyCost(): CostBreakdown {
  return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
}

export function costTotal(cost: CostBreakdown): number {
  return cost.input + cost.output + cost.cacheRead + cost.cacheWrite
}

/**
 * Price a whole report. Models without a rate are counted, not guessed, so
 * the renderer can say how much of the usage the number actually covers.
 * Tallies are keyed by `priceKey`; costs come back per model.
 */
export function priceModels(
  book: PriceBook,
  byKey: ReadonlyMap<string, PricedTokens>,
  notes: string[] = []
): { pricing: UsagePricing | null; costByModel: Map<string, number> } {
  const breakdown = emptyCost()
  const costByModel = new Map<string, number>()
  const unpricedModels = new Set<string>()
  let pricedTokens = 0
  let unpricedTokens = 0
  let cacheSavings = 0
  for (const [key, tokens] of byKey) {
    // Missing rollouts can have an indexed total and no usable price inputs.
    // A positive tally with an explicit zero rate is still priced.
    const total = tokenTotal(tokens)
    if (!total) continue
    const model = priceKeyModel(key)
    const cost = book.cost(key, tokens)
    if (!cost) {
      unpricedModels.add(model)
      unpricedTokens += total
      continue
    }
    addCost(breakdown, cost)
    pricedTokens += total
    costByModel.set(model, (costByModel.get(model) ?? 0) + costTotal(cost))
    cacheSavings += book.cacheSavings(key, tokens) ?? 0
  }
  if (pricedTokens === 0) return { pricing: null, costByModel }
  return {
    pricing: {
      currency: "USD",
      total: costTotal(breakdown),
      breakdown,
      pricedTokens,
      unpricedTokens,
      unpricedModels: [...unpricedModels].sort(),
      hasOverrides: book.hasOverrides,
      notes,
      cacheSavings,
    },
    costByModel,
  }
}

/**
 * One day's cost from that day's tokens per model; `null` when none of the
 * models has a rate, so the day reads as unpriced rather than free.
 */
export function dayCost(
  book: PriceBook,
  byModel: Iterable<readonly [string, PricedTokens]>
): number | null {
  let total = 0
  let priced = false
  for (const [model, tokens] of byModel) {
    if (!tokenTotal(tokens)) continue
    const cost = book.cost(model, tokens)
    if (!cost) continue
    total += costTotal(cost)
    priced = true
  }
  return priced ? total : null
}

export function tokenTotal(tokens: PricedTokens): number {
  return (
    tokens.input +
    tokens.output +
    tokens.cacheRead +
    tokens.cacheWrite5m +
    tokens.cacheWrite1h
  )
}
