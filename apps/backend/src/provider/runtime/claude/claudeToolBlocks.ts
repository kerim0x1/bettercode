import { randomUUID } from "node:crypto"
import { isDeepStrictEqual } from "node:util"
import { asRecord, readString } from "@betterc0de/schema"

export interface ActiveClaudeTool {
  id: string
  name: string
  parentToolId?: string
  input: Record<string, unknown>
  partialInputJson: string
}

export function isClaudeToolBlockType(type: string | undefined): boolean {
  return (
    type === "tool_use" || type === "server_tool_use" || type === "mcp_tool_use"
  )
}

const resultTypes = new Set([
  "tool_result",
  "mcp_tool_result",
  "advisor_tool_result",
  "bash_code_execution_tool_result",
  "code_execution_tool_result",
  "text_editor_code_execution_tool_result",
  "tool_search_tool_result",
  "web_fetch_tool_result",
  "web_search_tool_result",
])

export function isClaudeToolResult(block: Record<string, unknown>): boolean {
  return typeof block.type === "string" && resultTypes.has(block.type)
}

// A user message can carry the command output alongside an empty result.
// The envelope is ambiguous with multiple tools and can also contain complete
// files or MCP metadata. Only use its display streams for a single call.
export function claudeCommandOutput(
  message: Record<string, unknown>,
  blocks: unknown[]
): string | undefined {
  const result = message.tool_use_result ?? message.toolUseResult
  if (
    !result ||
    blocks.filter((value) => isClaudeToolResult(asRecord(value))).length !== 1
  ) {
    return undefined
  }
  const { stdout, stderr } = asRecord(result)
  return (
    [stdout, stderr]
      .filter((value) => typeof value === "string" && value)
      .join("\n") || undefined
  )
}

// Server tools can return encrypted payloads, document sources and file bytes.
// Only project display fields, never the entire provider block.
function serverOutput(block: Record<string, unknown>): unknown {
  const content = asRecord(block.content)
  if (Array.isArray(block.content)) {
    return block.content
      .map((item) => {
        const { title, url } = asRecord(item)
        return [title, url].filter((v) => typeof v === "string").join("\n")
      })
      .filter(Boolean)
      .join("\n")
  }
  switch (content.type) {
    case "advisor_result":
      return readString(content, "text")
    case "web_fetch_result":
      return readString(content, "url")
    case "tool_search_tool_search_result":
      return Array.isArray(content.tool_references)
        ? content.tool_references
            .map((ref) => readString(asRecord(ref), "tool_name"))
            .filter(Boolean)
            .join("\n")
        : undefined
    case "text_editor_code_execution_view_result":
      return content.file_type === "text"
        ? readString(content, "content")
        : readString(content, "file_type")
    case "text_editor_code_execution_create_result":
      return content.is_file_update ? "File updated" : "File created"
    case "text_editor_code_execution_str_replace_result":
      return Array.isArray(content.lines)
        ? content.lines.filter((line) => typeof line === "string").join("\n")
        : undefined
    case "code_execution_result":
    case "bash_code_execution_result":
    case "encrypted_code_execution_result":
      return {
        stdout: readString(content, "stdout") ?? "",
        stderr: readString(content, "stderr") ?? "",
        ...(typeof content.return_code === "number"
          ? { return_code: content.return_code }
          : {}),
      }
    default:
      return readString(content, "error_message", "error_code")
  }
}

function toolError(
  block: Record<string, unknown>,
  output: unknown
): string | null {
  const content = asRecord(block.content)
  if (readString(content, "type")?.endsWith("_tool_result_error")) {
    return readString(content, "error_message", "error_code") ?? "Tool failed"
  }
  const error =
    readString(block, "error") ?? readString(asRecord(block.error), "message")
  // Server execution results carry the process status inside the display
  // result. A successful tool transport can still report a failed command.
  if (
    block.type === "bash_code_execution_tool_result" ||
    block.type === "code_execution_tool_result"
  ) {
    const code = asRecord(output).return_code
    if (typeof code === "number" && Number.isInteger(code) && code !== 0)
      return error ?? `Process exited with code ${code}`
  }
  if (block.is_error === true || block.isError === true) {
    return (
      (typeof output === "string" && output) ||
      readString(asRecord(output), "text") ||
      error ||
      "Tool failed"
    )
  }
  return error ?? null
}

/** The SDK and JSONL can report the same tool in partial and final messages. */
export class ClaudeToolBlocks {
  private readonly tools = new Map<string, ActiveClaudeTool>()
  private readonly completed = new Set<string>()

  observe(block: Record<string, unknown>, parentToolId?: string) {
    const id = readString(block, "id") ?? randomUUID()
    if (this.completed.has(id)) return
    const input = asRecord(block.input)
    const known = this.tools.get(id)
    if (known) {
      if (
        Object.keys(input).length === 0 ||
        isDeepStrictEqual(known.input, input)
      ) {
        return { tool: known, phase: "unchanged" as const }
      }
      known.input = input
      return { tool: known, phase: "update" as const }
    }
    const tool: ActiveClaudeTool = {
      id,
      name: readString(block, "name") ?? "unknown",
      ...(parentToolId && parentToolId !== id ? { parentToolId } : {}),
      input,
      partialInputJson: "",
    }
    this.tools.set(id, tool)
    return { tool, phase: "start" as const }
  }

  finish(
    block: Record<string, unknown>,
    parentToolId: string | undefined,
    readOutput: (block: Record<string, unknown>) => unknown,
    commandOutput?: string
  ) {
    const toolId = readString(block, "tool_use_id", "toolUseId") ?? randomUUID()
    // A subagent can echo the launch result of its parent. The caller's
    // own result settles that row.
    if (toolId === parentToolId || this.completed.has(toolId)) return
    this.completed.add(toolId)
    const known = this.tools.get(toolId)
    this.tools.delete(toolId)
    const toolName =
      readString(block, "name", "tool_name", "toolName") ??
      known?.name ??
      "unknown"
    let output =
      block.type === "tool_result" || block.type === "mcp_tool_result"
        ? readOutput(block)
        : serverOutput(block)
    if (
      block.type === "tool_result" &&
      commandOutput &&
      (block.content == null || !output)
    ) {
      output = commandOutput
    }
    return {
      toolId,
      toolName,
      parentToolId: known?.parentToolId ?? parentToolId,
      input: known?.input,
      output,
      error: toolError(block, output),
    }
  }
}
