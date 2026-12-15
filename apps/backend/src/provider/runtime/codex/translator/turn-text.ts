import { assistantParagraphSeparator } from "@betterc0de/schema"
import type { ProviderRuntimeEvent } from "../../contracts"

// Ingestion stores at most 4 MiB per answer. Bound the text retained between
// item notifications independently of the size of the native session.
const MAX_TEXT_CHARS = 4 * 1024 * 1024

class Sections {
  private readonly items = new Map<string, string>()
  private size = 0

  write(id: string, text: string, replace: boolean) {
    const previous = this.items.get(id) ?? ""
    const prefix = replace ? "" : previous
    this.size -= previous.length
    const next =
      prefix + text.slice(0, MAX_TEXT_CHARS - this.size - prefix.length)
    if (next || this.items.has(id)) this.items.set(id, next)
    this.size += next.length
  }

  discard(id: string) {
    this.size -= this.items.get(id)?.length ?? 0
    this.items.delete(id)
  }

  has(id: string) {
    return this.items.has(id)
  }

  reserve(id: string) {
    if (!this.items.has(id)) this.items.set(id, "")
  }

  bind(unidentified: string, id: string) {
    const text = this.items.get(unidentified)
    if (text !== undefined && !this.items.has(id)) {
      this.items.delete(unidentified)
      this.items.set(id, text)
    }
  }

  matches(id: string, text: string) {
    return this.items.get(id) === text
  }

  joined() {
    const parts: string[] = []
    let previous = ""
    for (const section of this.items.values()) {
      if (!section) continue
      if (previous) parts.push(assistantParagraphSeparator(previous, section))
      parts.push(section)
      previous = section
    }
    return parts.join("")
  }
}

/** Codex completes *one item* with its full text. Both transcript consumers
 * replace the whole turn. Reconstruct that snapshot without appending a
 * second copy of already streamed text or losing earlier progress notes. */
export class CodexTurnText {
  private readonly messages = new Sections()
  private readonly reasoning = new Sections()
  private readonly summaryParts = new Map<string, number>()
  private readonly stable = new Set<string>()
  private readonly superseded = new Set<string>()
  private readonly finalAnswers = new Set<string>()
  private streamingAnswer?: string
  private retriedAnswer?: string
  private completedAnswer?: string
  private realtimePart = 0

  observeItem(id: string, phase: unknown) {
    if (phase === "commentary" || phase === "partial_answer")
      this.stable.add(id)
    if (phase === "final_answer") this.finalAnswers.add(id)
  }

  reserveSummary(id: string) {
    // An empty completion can precede a later item's full summary. Keep its
    // place so a terminal snapshot can still fill it in native order.
    this.reasoning.bind("", id)
    this.reasoning.reserve(id)
  }

  apply(
    event: ProviderRuntimeEvent,
    realtime: boolean,
    summaryIndex?: number
  ): ProviderRuntimeEvent[] {
    if (event.type === "runtime.warning" && event.willRetry) {
      this.retriedAnswer = this.streamingAnswer
    }
    if (
      event.type === "item.completed" &&
      event.itemId &&
      this.superseded.has(event.itemId)
    )
      return []
    if (
      event.type === "reasoning.delta" ||
      event.type === "reasoning.replace"
    ) {
      const id = event.itemId ?? ""
      if (event.type === "reasoning.delta") {
        let delta = event.delta ?? ""
        if (
          event.streamKind === "reasoning_summary_text" &&
          summaryIndex !== undefined &&
          Number.isSafeInteger(summaryIndex) &&
          summaryIndex >= 0 &&
          delta
        ) {
          // On completion each summary array entry is a distinct step.
          // Keep the live stream readable even if no snapshot follows.
          const previous = this.summaryParts.get(id)
          if (previous !== undefined && summaryIndex > previous)
            delta = "\n\n" + delta
          this.summaryParts.set(id, summaryIndex)
        }
        this.reasoning.write(id, delta, false)
        if (delta !== event.delta) return [{ ...event, delta }]
      } else {
        this.summaryParts.delete(id)
        if (id) this.reasoning.bind("", id)
        this.reasoning.write(id, event.text ?? "", true)
        return [{ ...event, text: this.reasoning.joined() }]
      }
    }
    if (event.type !== "content.delta" && event.type !== "content.replace")
      return [event]
    const id = event.itemId ?? (realtime ? `realtime:${this.realtimePart}` : "")
    if (this.superseded.has(id)) return []
    const snapshot = event.type === "content.replace"
    const text = (snapshot ? event.text : event.delta) ?? ""
    // Older output/textDelta notifications can omit the id later supplied
    // by item/completed. The snapshot replaces that provisional section.
    if (snapshot && id && !realtime) this.messages.bind("", id)
    let corrected = false
    if (!this.stable.has(id)) {
      // Warnings alone do not retract a draft. Only a different answer that
      // actually produced text supersedes an unfinished retry candidate.
      if (this.retriedAnswer && this.retriedAnswer !== id && text) {
        this.messages.discard(this.retriedAnswer)
        this.superseded.add(this.retriedAnswer)
        this.retriedAnswer = undefined
        corrected = true
      }
      if (snapshot && this.retriedAnswer === id) this.retriedAnswer = undefined
      this.streamingAnswer = snapshot ? undefined : id
      if (snapshot && this.finalAnswers.has(id)) {
        if (
          this.completedAnswer &&
          this.completedAnswer !== id &&
          this.messages.matches(this.completedAnswer, text)
        ) {
          // A retry can report the same final answer with a fresh item id.
          // Only re-emit if a duplicate partial was already streamed.
          this.superseded.add(id)
          if (!this.messages.has(id)) return []
          this.messages.discard(id)
          return [{ ...event, text: this.messages.joined() }]
        }
        this.completedAnswer = id
      }
    }
    this.messages.write(id, text, snapshot)
    if (snapshot && realtime) this.realtimePart++
    if (snapshot) return [{ ...event, text: this.messages.joined() }]
    if (corrected) {
      const { delta: _delta, payload: _payload, ...rest } = event
      return [
        { ...rest, type: "content.replace", text: this.messages.joined() },
      ]
    }
    return [event]
  }
}
