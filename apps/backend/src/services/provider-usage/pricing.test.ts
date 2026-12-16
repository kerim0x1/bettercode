import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  dayCost,
  openAiPriceTier,
  PriceBook,
  priceKey,
  priceKeyModel,
  priceModels,
  type PricedTokens,
} from "./pricing"
import { modelDetail, variantsDetail } from "./shared"

function tokens(partial: Partial<PricedTokens> = {}): PricedTokens {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite5m: 0,
    cacheWrite1h: 0,
    ...partial,
  }
}

describe("PriceBook", () => {
  const book = new PriceBook(null)

  it("prices a million of each token type at the published rates", () => {
    // Opus 5: $5 in, $25 out, cache read 0.1x, writes 1.25x / 2x.
    const cost = book.cost(
      "claude-opus-5",
      tokens({
        input: 1_000_000,
        output: 1_000_000,
        cacheRead: 1_000_000,
        cacheWrite5m: 1_000_000,
        cacheWrite1h: 1_000_000,
      })
    )
    expect(cost).toEqual({
      input: 5,
      output: 25,
      cacheRead: 0.5,
      cacheWrite: 6.25 + 10,
    })
  })

  it("knows the models added to the published price lists", () => {
    expect(book.rateFor("claude-fable-5-2")).toMatchObject({
      input: 8,
      output: 40,
      cacheRead: 0.2,
      cacheWrite5m: 10,
      cacheWrite1h: 16,
    })
    expect(book.rateFor("claude-sonnet-5-5")).toMatchObject({
      input: 2,
      cacheRead: 0.1,
    })
    expect(book.rateFor("claude-opus-4-5-20251101")?.input).toBe(5)
    expect(book.rateFor("claude-sonnet-4-5-20250929")?.output).toBe(15)
    expect(book.rateFor("gpt-6.1-sol")).toMatchObject({
      input: 2,
      output: 10,
      cacheRead: 0.1,
    })
    // Billed by prompt size: without it, the tokens stay unpriced.
    expect(book.rateFor("claude-haiku-5-5")).toBeNull()
  })

  it.each([
    ["gpt-6.3-astra", 8, 40, 0.4],
    ["gpt-6.2-astra", 8, 40, 0.4],
    ["gpt-6.2-sol", 2, 10, 0.1],
    ["gpt-6.1-terra", 1, 5, 0.05],
  ] as const)(
    "prices retained %s usage in daily and all-time totals",
    (model, input, output, cacheRead) => {
      const usage = tokens({
        input: 1_000_000,
        output: 1_000_000,
        cacheRead: 1_000_000,
      })
      const tally = new Map([[model, usage]])
      expect(modelDetail(book, model, usage)).toMatchObject({
        charges: { input, output, cacheRead, cacheWrite: 0 },
      })
      expect(dayCost(book, tally)).toBeCloseTo(input + output + cacheRead)
      expect(priceModels(book, tally).pricing).toMatchObject({
        total: input + output + cacheRead,
        pricedTokens: 3_000_000,
        unpricedTokens: 0,
      })
    }
  )

  it("uses the cheaper cache read rate where the model has one", () => {
    expect(
      book.cost("claude-fable-5-1", tokens({ cacheRead: 1_000_000 }))
    ).toMatchObject({ cacheRead: 0.25 })
    // Fable 5 keeps the usual 0.1x of its $10 input rate.
    expect(
      book.cost("claude-fable-5", tokens({ cacheRead: 1_000_000 }))
    ).toMatchObject({ cacheRead: 1 })
  })

  it("treats a dated model id as the model it names", () => {
    expect(book.rateFor("claude-haiku-4-5-20251001")).toEqual(
      book.rateFor("claude-haiku-4-5")
    )
  })

  it("prices the other providers from their own published rates", () => {
    // OpenAI and xAI list cached input explicitly; xAI's is 0.25x, not 0.1x.
    expect(book.rateFor("gpt-6-astra")).toMatchObject({
      input: 10,
      output: 50,
      cacheRead: 1,
      cacheWrite5m: 12.5,
    })
    expect(book.rateFor("grok-4.6")).toMatchObject({
      input: 2,
      output: 6,
      cacheRead: 0.5,
    })
  })

  it("returns null rather than guessing an unknown model", () => {
    expect(book.rateFor("some-unreleased-model")).toBeNull()
    expect(
      book.cost("some-unreleased-model", tokens({ input: 1_000_000 }))
    ).toBeNull()
  })
})

describe("published rates", () => {
  const book = new PriceBook(null)

  it.each([
    ["gpt-5.6-sol", 5, 30, 0.5],
    ["gpt-6-cyber", 20, 100, 2],
    ["gpt-5.1", 1.25, 10, 0.125],
    ["gpt-5.5-cyber-preview", 12.5, 75, 1.25],
    ["claude-mythos-5-2", 8, 40, 0.2],
    ["claude-opus-4-1", 15, 75, 1.5],
    ["claude-sonnet-4-20250514", 3, 15, 0.3],
  ] as const)("prices %s at its list rate", (model, input, output, read) => {
    const found = book.rateFor(model)
    expect(found?.input).toBeCloseTo(input, 9)
    expect(found?.output).toBeCloseTo(output, 9)
    expect(found?.cacheRead).toBeCloseTo(read, 9)
  })
})

describe("price variants", () => {
  const book = new PriceBook(null)
  const expectRate = (
    key: string,
    input: number,
    output: number,
    cacheRead: number
  ) => {
    const found = book.rateFor(key)
    expect(found, key).not.toBeNull()
    expect(found!.input).toBeCloseTo(input, 9)
    expect(found!.output).toBeCloseTo(output, 9)
    expect(found!.cacheRead).toBeCloseTo(cacheRead, 9)
  }

  it("prices OpenAI Fast, Ultrafast and Flex at their published rates", () => {
    expectRate("gpt-6.3-astra|fast", 16, 80, 0.8)
    expectRate("gpt-5.6-sol|fast", 10, 60, 1)
    expectRate("gpt-5.5|fast", 12.5, 75, 1.25)
    expectRate("gpt-6.2-sol|ultrafast", 6, 30, 0.3)
    expectRate("gpt-6-astra|ultrafast", 60, 300, 6)
    expectRate("gpt-6-sol|flex", 1, 5, 0.1)
    // No Flex for GPT-6.3 Astra, and no published fast rate for nano.
    expectRate("gpt-6.3-astra|flex", 8, 40, 0.4)
    expectRate("gpt-5.4-nano|fast", 0.2, 1.25, 0.02)
  })

  it("prices an OpenAI request past 272K tokens at the Long rates", () => {
    expectRate("gpt-6.3-astra|long", 16, 60, 0.8)
    expectRate("gpt-6.3-astra|fast|long", 32, 120, 1.6)
    expectRate("gpt-5.4|long", 5, 22.5, 0.5)
  })

  it("prices Claude fast mode and US-only inference", () => {
    // Cache multipliers stack on the fast rate: 0.05x of $8 for Opus 5.5.
    expectRate("claude-opus-5-5|fast", 8, 40, 0.4)
    expectRate("claude-fable-5-2|fast", 16, 80, 0.4)
    expectRate("claude-opus-5-5|us", 4.4, 22, 0.22)
    expect(book.rateFor("claude-opus-5-5|fast")?.cacheWrite5m).toBeCloseTo(10)
  })

  it("prices Claude Haiku 5.5 by the prompt size of each request", () => {
    expectRate("claude-haiku-5-5|short", 0.1, 0.5, 0.01)
    expectRate("claude-haiku-5-5|long", 0.5, 2.5, 0.05)
    expect(book.rateFor("claude-haiku-5-5|long")).toMatchObject({
      cacheWrite5m: 0.625,
      cacheWrite1h: 1,
    })
    expect(book.rateFor("claude-haiku-5-5|fast")).toBeNull()
  })

  it("keys a request only by what changes its rate", () => {
    expect(priceKey("gpt-6.3-astra")).toBe("gpt-6.3-astra")
    expect(priceKey("gpt-6.3-astra", { tier: "fast", longContext: true })).toBe(
      "gpt-6.3-astra|fast|long"
    )
    // Claude 4.6 and later keep one rate across the full context.
    expect(priceKey("claude-opus-5-5", { longContext: true })).toBe(
      "claude-opus-5-5"
    )
    expect(priceKey("claude-haiku-5-5", { longContext: false })).toBe(
      "claude-haiku-5-5|short"
    )
    expect(priceKey("claude-opus-4-5-20251101", { usOnly: true })).toBe(
      "claude-opus-4-5|us"
    )
    expect(priceKeyModel("gpt-6.3-astra|fast|long")).toBe("gpt-6.3-astra")
  })

  it("reads the service tier Codex records", () => {
    expect(openAiPriceTier("priority")).toBe("fast")
    expect(openAiPriceTier("ultrafast")).toBe("ultrafast")
    expect(openAiPriceTier("flex")).toBe("flex")
    expect(openAiPriceTier("default")).toBeNull()
    expect(openAiPriceTier(null)).toBeNull()
  })

  it("adds a model's variants into one cost and one breakdown", () => {
    const million = tokens({ input: 1_000_000 })
    const { pricing, costByModel } = priceModels(
      book,
      new Map([
        ["gpt-6.3-astra", million],
        ["gpt-6.3-astra|fast", million],
        ["claude-haiku-5-5", million],
      ])
    )
    expect(costByModel.get("gpt-6.3-astra")).toBe(24)
    expect(pricing?.unpricedModels).toEqual(["claude-haiku-5-5"])
    expect(
      variantsDetail(book, [
        ["gpt-6.3-astra", million],
        ["gpt-6.3-astra|fast", million],
      ])
    ).toEqual({
      breakdown: { input: 2_000_000, output: 0, cacheRead: 0, cacheWrite: 0 },
      charges: { input: 24, output: 0, cacheRead: 0, cacheWrite: 0 },
    })
  })

  it("applies the multipliers to a user's own rate", () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "usage-prices-"))
    try {
      fs.writeFileSync(
        path.join(dataDir, "model-prices.json"),
        JSON.stringify({ "gpt-6.3-astra": { input: 1, output: 2 } })
      )
      expect(
        new PriceBook(dataDir).rateFor("gpt-6.3-astra|fast")
      ).toMatchObject({ input: 2, output: 4 })
    } finally {
      fs.rmSync(dataDir, { recursive: true, force: true })
    }
  })
})

describe("priceModels", () => {
  const book = new PriceBook(null)

  it("does not price Codex rollouts containing only a rate-limit update", () => {
    const empty = tokens()
    const model = "gpt-6-sol"
    const { pricing, costByModel } = priceModels(
      book,
      new Map([[model, empty]])
    )
    expect(pricing).toBeNull()
    expect(costByModel.has(model)).toBe(false)
    expect(dayCost(book, [[model, empty]])).toBeNull()
    expect(modelDetail(book, model, empty)).toEqual({})
  })

  it("counts unpriced models instead of dropping them", () => {
    const { pricing, costByModel } = priceModels(
      book,
      new Map([
        ["claude-opus-5", tokens({ input: 1_000_000 })],
        ["some-unreleased-model", tokens({ input: 4_000_000 })],
      ])
    )
    expect(pricing?.total).toBe(5)
    expect(pricing?.pricedTokens).toBe(1_000_000)
    expect(pricing?.unpricedTokens).toBe(4_000_000)
    expect(pricing?.unpricedModels).toEqual(["some-unreleased-model"])
    expect(costByModel.get("claude-opus-5")).toBe(5)
    expect(costByModel.has("some-unreleased-model")).toBe(false)
  })

  it("reports nothing when no model has a rate", () => {
    const { pricing } = priceModels(
      book,
      new Map([["some-unreleased-model", tokens({ input: 1_000_000 })]])
    )
    expect(pricing).toBeNull()
  })

  it("adds up what cache reads saved against the input rate", () => {
    // Opus 5 input $5, cache read $0.50: a million cached tokens save $4.50.
    // Opus 5.5 input $4, cache read $0.20: half a million save $1.90.
    const { pricing } = priceModels(
      book,
      new Map([
        ["claude-opus-5", tokens({ cacheRead: 1_000_000 })],
        ["claude-opus-5-5", tokens({ cacheRead: 500_000 })],
        ["some-unreleased-model", tokens({ cacheRead: 9_000_000 })],
      ])
    )
    expect(pricing?.cacheSavings).toBeCloseTo(6.4, 6)
  })
})

describe("dayCost", () => {
  const book = new PriceBook(null)

  it("prices a day's models and skips those without a rate", () => {
    expect(
      dayCost(book, [
        ["claude-opus-5", tokens({ input: 1_000_000 })],
        ["some-unreleased-model", tokens({ input: 1_000_000 })],
      ])
    ).toBe(5)
  })

  it("leaves a day unpriced when no model on it has a rate", () => {
    expect(
      dayCost(book, [["some-unreleased-model", tokens({ input: 1 })]])
    ).toBeNull()
    expect(dayCost(book, [])).toBeNull()
  })
})

describe("price overrides", () => {
  let dataDir = ""

  beforeEach(() => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "usage-prices-"))
  })

  afterEach(() => {
    fs.rmSync(dataDir, { recursive: true, force: true })
  })

  function write(body: unknown): void {
    fs.writeFileSync(
      path.join(dataDir, "model-prices.json"),
      JSON.stringify(body),
      "utf8"
    )
  }

  it("preserves a zero-priced model when a real token tally is present", () => {
    write({ free: { input: 0, output: 0 } })
    const book = new PriceBook(dataDir)
    const tally = tokens({ input: 123 })
    const { pricing, costByModel } = priceModels(
      book,
      new Map([["free", tally]])
    )
    expect(pricing).toMatchObject({ total: 0, pricedTokens: 123 })
    expect(costByModel.get("free")).toBe(0)
    expect(dayCost(book, [["free", tally]])).toBe(0)
    expect(modelDetail(book, "free", tally)).toMatchObject({
      breakdown: { input: 123 },
      charges: { input: 0 },
    })
  })

  it("prices a model the bundled table does not know", () => {
    write({ "some-unreleased-model": { input: 2, output: 8 } })
    const book = new PriceBook(dataDir)
    expect(book.hasOverrides).toBe(true)
    expect(
      book.cost(
        "some-unreleased-model",
        tokens({ input: 1_000_000, output: 1_000_000 })
      )
    ).toMatchObject({ input: 2, output: 8 })
    // Cache rates fall out of the same multipliers when not given.
    expect(book.rateFor("some-unreleased-model")).toMatchObject({
      cacheRead: 0.2,
      cacheWrite5m: 2.5,
    })
  })

  it("wins over a bundled rate and keeps explicit cache rates", () => {
    write({
      "claude-opus-5": { input: 1, output: 2, cacheRead: 0.5, cacheWrite1h: 9 },
    })
    const rate = new PriceBook(dataDir).rateFor("claude-opus-5")
    expect(rate).toMatchObject({ input: 1, cacheRead: 0.5, cacheWrite1h: 9 })
    // Unspecified write rate still follows the 1.25x rule.
    expect(rate?.cacheWrite5m).toBe(1.25)
  })

  it("ignores malformed entries and an unreadable file", () => {
    write({ good: { input: 1, output: 1 }, bad: { input: "free" } })
    const book = new PriceBook(dataDir)
    expect(book.rateFor("good")).not.toBeNull()
    expect(book.rateFor("bad")).toBeNull()
    expect(new PriceBook(path.join(dataDir, "missing")).hasOverrides).toBe(
      false
    )
  })
})
