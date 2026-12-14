import {
  asRecord,
  isRecord,
  readNumber,
  readString,
  readTrimmed,
} from "@betterc0de/schema"
import { truncateTextMiddle } from "@betterc0de/schema/output-bounds"
import { StringDecoder } from "node:string_decoder"
import type { AcpToolCallState } from "./AcpRuntimeBase"

interface Terminal {
  decoder: StringDecoder
  command?: string
  cwd?: string
  output: string
  exitCode?: number
  signal?: string
}

/** Leave space for the request, result metadata and rich content in the journal. */
export function boundedStreamOutput(text: string): string {
  return text.length > 128 * 1024
    ? truncateTextMiddle(text, 128 * 1024).text
    : text
}

function terminalIds(tool: AcpToolCallState): string[] {
  const entries = tool.data.content
  if (!Array.isArray(entries)) return []
  return entries.flatMap((entry) => {
    const block = asRecord(entry)
    if (block.type !== "terminal") return []
    return readTrimmed(block, "terminalId") ?? []
  })
}

/**
 * Agent-owned terminals are observations only. A peer can send their initial
 * output before the tool references them. Never attach an unrelated terminal
 * to the latest command or carry its bytes into the next prompt.
 */
export class AcpToolTerminals {
  private readonly terminals = new Map<string, Terminal>()

  clear(): void {
    this.terminals.clear()
  }

  update(update: Record<string, unknown>): string | undefined {
    const id = readTrimmed(update, "terminalId")
    if (!id) return
    const previous = this.terminals.get(id)
    const state: Terminal = previous
      ? { ...previous }
      : { decoder: new StringDecoder("utf8"), output: "" }
    const append = update.sessionUpdate === "terminal_output_chunk"
    const encoded = append ? update.data : asRecord(update.output).data
    if (!append) {
      for (const key of ["command", "cwd"] as const) {
        if (update[key] === null) delete state[key]
        else if (typeof update[key] === "string") state[key] = update[key]
      }
    }
    if (!append && update.output === null) {
      state.decoder = new StringDecoder("utf8")
      state.output = ""
    } else if (
      typeof encoded === "string" &&
      encoded.length % 4 !== 1 &&
      /^[a-z\d+/]*={0,2}$/i.test(encoded) &&
      (!encoded.endsWith("=") || encoded.length % 4 === 0)
    ) {
      // Frames are independently base64 encoded. UTF-8 code points need
      // not end at a frame boundary.
      if (!append) state.decoder = new StringDecoder("utf8")
      const text = state.decoder.write(Buffer.from(encoded, "base64"))
      state.output = boundedStreamOutput((append ? state.output : "") + text)
    }
    if (!append && update.exitStatus !== undefined) {
      const exit = asRecord(update.exitStatus)
      state.exitCode = readNumber(exit, "exitCode")
      state.signal = readTrimmed(exit, "signal")
      if (update.exitStatus !== null) state.output += state.decoder.end()
    }
    this.terminals.set(id, state)
    if (
      state.output === (previous?.output ?? "") &&
      state.command === previous?.command &&
      state.cwd === previous?.cwd &&
      state.exitCode === previous?.exitCode &&
      state.signal === previous?.signal
    )
      return
    return id
  }

  project(
    tool: AcpToolCallState,
    changedId?: string
  ): AcpToolCallState | undefined {
    const ids = [...new Set(terminalIds(tool))]
    if (changedId && !ids.includes(changedId)) return
    const linked = ids.flatMap((id) => this.terminals.get(id) ?? [])
    if (!linked.length) return tool
    const { command, cwd } = linked[0]!
    const exit =
      linked.find((terminal) => terminal.signal || terminal.exitCode) ??
      linked.at(-1)!
    const text = boundedStreamOutput(
      linked.map((terminal) => terminal.output).join("")
    )
    const data = { ...tool.data }
    if (command && data.rawInput === undefined)
      data.rawInput = { command, ...(cwd ? { cwd } : {}) }
    if (
      (text || exit.exitCode !== undefined || exit.signal) &&
      (data.rawOutput === undefined || isRecord(data.rawOutput))
    ) {
      const output = asRecord(data.rawOutput)
      data.rawOutput = {
        ...(text && !readString(output, "stdout", "stderr", "text", "output")
          ? { text }
          : {}),
        ...(exit.exitCode !== undefined ? { exitCode: exit.exitCode } : {}),
        ...(exit.signal ? { signal: exit.signal } : {}),
        ...output,
      }
    }
    return {
      ...tool,
      kind: tool.kind ?? "execute",
      detail: tool.command ?? command ?? tool.detail,
      data,
    }
  }
}
