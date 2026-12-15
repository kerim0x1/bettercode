import type { ToolCallData } from "@/components/chat/tool-call-item"

/** Providers can stream output for minutes before reporting a result.
 * Use the lifecycle, including legacy recordings with native states. */
export function toolStepState(tool: ToolCallData) {
  if (tool.error) return "failed"
  switch (tool.state) {
    case "output-denied":
    case "output-error":
    case "failed":
    case "error":
    case "interrupted":
    case "cancelled":
    case "canceled":
      return "failed"
    case "completed":
    case "output-available":
      return "complete"
    default:
      return !tool.state && (tool.output !== undefined || tool.completedAt)
        ? "complete"
        : "pending"
  }
}
