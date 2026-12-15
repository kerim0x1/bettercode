import { assistantParagraphSeparator } from "@betterc0de/schema"
import type { AcpEvent } from "./AcpRuntimeBase"

type Channel = "content" | "reasoning"

interface Segment {
  channel: Channel
  itemId: string
  messageId?: string
  text: string
}

/**
 * ACP appends chunks but replaces individual named messages. Our transcript
 * replaces a whole channel, so keep its parts only until the prompt settles.
 */
export class AcpTurnText {
  private readonly segments: Segment[] = []
  private current?: Segment
  private nextId = 0

  constructor(private readonly emit: (event: AcpEvent) => void) {}

  update(
    channel: Channel,
    text: string,
    messageId: string | undefined,
    snapshot: boolean,
    raw: unknown
  ): void {
    let segment = this.current?.channel === channel ? this.current : undefined
    if (messageId && messageId !== segment?.messageId) {
      segment =
        this.segments.find(
          (part) => part.channel === channel && part.messageId === messageId
        ) ?? (segment?.messageId ? undefined : segment)
    }
    if (segment && messageId) segment.messageId = messageId
    if (snapshot && segment?.text === text) return
    // Refilling a cleared segment must rebuild its boundary with earlier text.
    const refilling = segment?.text === ""
    // The renderer opens a new assistant bubble on assistant.started and
    // seals reasoning at tool/answer boundaries. Adjacent thought messages
    // have no such marker, so their first delta needs the paragraph break.
    const prefix =
      !segment &&
      channel === "reasoning" &&
      this.current?.channel === channel &&
      this.current.text
        ? assistantParagraphSeparator(this.current.text, text)
        : ""
    if (!segment) {
      // Suppress empty leading assistant bubbles, never spaces inside a chunk.
      if (!text || (channel === "content" && !text.trim())) return
      this.closeSegment()
      const itemId = `${channel === "content" ? "assistant" : "reasoning"}-${++this.nextId}`
      segment = { channel, itemId, messageId, text: "" }
      this.current = segment
      this.segments.push(segment)
      if (channel === "content")
        this.emit({ type: "assistant.started", itemId })
    }
    const previous = segment.text
    segment.text = snapshot ? text : previous + text
    const itemId = segment.itemId
    if (
      !refilling &&
      segment === this.current &&
      (!snapshot || text.startsWith(previous))
    ) {
      const delta = snapshot ? text.slice(previous.length) : text
      if (delta)
        this.emit({
          type: `${channel}.delta`,
          itemId,
          text: prefix + delta,
          raw,
        })
      return
    }
    // A correction, or a late update to a message before another item.
    let replacement = ""
    for (const part of this.segments) {
      if (part.channel !== channel || !part.text) continue
      if (replacement) {
        replacement += assistantParagraphSeparator(replacement, part.text)
      }
      replacement += part.text
    }
    this.emit({ type: `${channel}.replace`, itemId, text: replacement, raw })
  }

  closeSegment(): void {
    const segment = this.current
    this.current = undefined
    if (segment?.channel === "content") {
      this.emit({ type: "assistant.completed", itemId: segment.itemId })
    }
  }

  reset(): void {
    this.current = undefined
    this.segments.length = 0
  }
}
