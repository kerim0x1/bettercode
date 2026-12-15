// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { expect, it, vi } from "vitest"
import { openSourceTarget } from "@/lib/source-opener"
import { searchContentDetailed } from "@/services/backend/workspaceApi"
import { EditorSearchSidebarView } from "./editor-search-view"

vi.mock("@/lib/source-opener", () => ({ openSourceTarget: vi.fn() }))
vi.mock("@/services/backend/workspaceApi", () => ({
  searchContentDetailed: vi.fn(),
}))

it("applies the inline search options, opens a match, and restores input focus on clear", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  vi.useFakeTimers()
  const host = document.createElement("div")
  document.body.appendChild(host)
  const root = createRoot(host)
  const button = (label: string) =>
    host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!
  try {
    vi.mocked(searchContentDetailed).mockResolvedValue({
      truncated: false,
      results: [
        {
          path: "src/app.ts",
          name: "app.ts",
          matches: [
            {
              line: 42,
              column: 7,
              length: 4,
              previewColumn: 7,
              previewLength: 4,
              preview: "const Main = 1",
            },
          ],
        },
      ],
    })
    act(() => root.render(<EditorSearchSidebarView projectPath="/work" />))
    const input = host.querySelector<HTMLInputElement>(
      'input[aria-label="Search workspace code"]'
    )!
    act(() => {
      button("Match case").click()
      button("Match whole word").click()
      button("Use regular expression").click()
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      )!.set!.call(input, "Main")
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200)
    })
    expect(searchContentDetailed).toHaveBeenCalledWith(
      "/work",
      "Main",
      expect.objectContaining({
        caseSensitive: true,
        wholeWord: true,
        regex: true,
      })
    )
    expect(button("Match case").getAttribute("aria-pressed")).toBe("true")
    act(() => button("app.ts, line 42, column 7").click())
    expect(openSourceTarget).toHaveBeenCalledWith(
      expect.objectContaining({
        filePath: "src/app.ts",
        line: 42,
        column: 7,
        endColumn: 11,
      }),
      { workspacePath: "/work" }
    )
    act(() => button("Clear search").click())
    expect(document.activeElement).toBe(input)
    expect(input.value).toBe("")
    expect(host.querySelector("details")).toBeNull()
  } finally {
    act(() => root.unmount())
    host.remove()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  }
})
