import { describe, expect, it } from "vitest"
import { buildReasoningSummary } from "@/lib/reasoning-summary"

describe("buildReasoningSummary", () => {
  it("prefers markdown headings", () => {
    expect(buildReasoningSummary("# Inspecting provider runtime")).toBe(
      "Inspecting provider runtime"
    )
  })

  it("falls back to the first useful line", () => {
    expect(
      buildReasoningSummary(
        "I should inspect the settings wiring first.\n\nNext"
      )
    ).toBe("I should inspect the settings wiring first.")
  })

  it("keeps real identifiers, filenames, flags and issue numbers in the step label", () => {
    expect(
      buildReasoningSummary("**Comparing** `project_name` in src/chat-item.tsx")
    ).toBe("Comparing project_name in src/chat-item.tsx")
    expect(
      buildReasoningSummary("- #422 · mcp__github__search --verbose")
    ).toBe("#422 · mcp__github__search --verbose")
    expect(buildReasoningSummary("## Check `__init__.py`")).toBe(
      "Check __init__.py"
    )
  })

  it("returns null for empty reasoning", () => {
    expect(buildReasoningSummary(" \n ")).toBeNull()
  })
})
