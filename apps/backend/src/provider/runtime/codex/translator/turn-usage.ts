import type { TokenUsage } from "@betterc0de/schema"
import type { ProviderRuntimeEvent } from "../../contracts"

type Snapshot = Extract<
  ProviderRuntimeEvent,
  { type: "thread.token-usage.updated" }
>["payload"]["usage"]

/**
 * A Codex turn can use the model several times. The context badge needs the
 * last request. The answer needs all requests since this turn began. A resumed
 * thread can start with millions of tokens already in its cumulative counters.
 */
export class CodexTurnUsage {
  private previous?: Snapshot
  private turn?: TokenUsage

  startTurn() {
    this.turn = undefined
  }

  observe(next: Snapshot) {
    const total = next.totalProcessedTokens
    if (total == null || !next.lastUsedTokens || total < next.lastUsedTokens)
      return
    const prior = this.previous
    if (prior?.totalProcessedTokens === total) return
    if (
      this.turn &&
      prior?.totalProcessedTokens != null &&
      total < prior.totalProcessedTokens
    )
      return
    // On the first observation only the last request is attributable. After
    // that, counter differences also include any intervening requests.
    const delta = (value?: number, before?: number, last = 0) =>
      this.turn && value != null && before != null && value >= before
        ? value - before
        : last
    const input = delta(
      next.inputTokens,
      prior?.inputTokens,
      next.lastInputTokens
    )
    const output = delta(
      next.outputTokens,
      prior?.outputTokens,
      next.lastOutputTokens
    )
    const cached = delta(
      next.cachedInputTokens,
      prior?.cachedInputTokens,
      next.lastCachedInputTokens
    )
    const reasoning = delta(
      next.reasoningOutputTokens,
      prior?.reasoningOutputTokens,
      next.lastReasoningOutputTokens
    )
    // The message statistics add these four buckets. Codex includes the
    // cache in input and reasoning in output, so store disjoint counts.
    this.turn = {
      totalTokens:
        (this.turn?.totalTokens ?? 0) +
        delta(total, prior?.totalProcessedTokens, next.lastUsedTokens),
      inputTokens: (this.turn?.inputTokens ?? 0) + Math.max(0, input - cached),
      cachedInputTokens: (this.turn?.cachedInputTokens ?? 0) + cached,
      outputTokens:
        (this.turn?.outputTokens ?? 0) + Math.max(0, output - reasoning),
      reasoningOutputTokens:
        (this.turn?.reasoningOutputTokens ?? 0) + reasoning,
    }
    this.previous = next
  }

  finish(event: ProviderRuntimeEvent, elapsed: unknown): ProviderRuntimeEvent {
    if (event.type !== "turn.completed") return event
    const durationMs =
      typeof elapsed === "number" &&
      Number.isSafeInteger(elapsed) &&
      elapsed > 0
        ? elapsed
        : undefined
    if (!this.turn && !durationMs) return event
    return {
      ...event,
      payload: {
        state: event.status ?? "completed",
        ...event.payload,
        usage: { ...this.turn, ...(durationMs ? { durationMs } : {}) },
      },
    }
  }
}
