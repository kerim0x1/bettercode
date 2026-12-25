// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  buildOpenEditorContentSearch,
  type OpenEditorContentSearchInput,
} from "@/lib/editor-content-search"
import {
  EDITOR_REGEX_SEARCH_BUDGET_MS,
  type EditorRegexSearchReply,
} from "@/lib/editor-regex-search"
import { useEditorStore, type EditorTab } from "@/lib/editor-store"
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

describe("a regular expression over the open files", () => {
  const workers: FakeWorker[] = []
  /** Answers when told to: a runaway pattern never does. */
  class FakeWorker {
    onmessage: ((event: { data: EditorRegexSearchReply }) => void) | null = null
    onerror: (() => void) | null = null
    input!: OpenEditorContentSearchInput
    terminate = vi.fn()
    constructor() {
      workers.push(this)
    }
    postMessage(input: OpenEditorContentSearchInput) {
      this.input = structuredClone(input)
    }
    answer() {
      let data: EditorRegexSearchReply
      try {
        data = { data: buildOpenEditorContentSearch(this.input) }
      } catch (error) {
        data = { error: (error as Error).message }
      }
      this.onmessage!({ data })
    }
  }
  let host: HTMLDivElement
  let root: ReturnType<typeof createRoot>
  const wait = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms)
    })
  const type = async (value: string) => {
    const input = host.querySelector<HTMLInputElement>(
      'input[aria-label="Search workspace code"]'
    )!
    act(() => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      )!.set!.call(input, value)
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
    await wait(200)
  }

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    vi.stubGlobal("Worker", FakeWorker)
    vi.useFakeTimers()
    vi.mocked(searchContentDetailed).mockResolvedValue({
      truncated: false,
      results: [],
    })
    useEditorStore.setState({
      tabs: [
        {
          filePath: "/work/src/open.ts",
          fileName: "open.ts",
          content: "loadUser()\nloadTeam()",
          isLoading: false,
        } as EditorTab,
      ],
    })
    host = document.createElement("div")
    document.body.appendChild(host)
    root = createRoot(host)
    act(() => root.render(<EditorSearchSidebarView projectPath="/work" />))
    act(() =>
      host
        .querySelector<HTMLButtonElement>(
          'button[aria-label="Use regular expression"]'
        )!
        .click()
    )
  })

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    workers.length = 0
    useEditorStore.setState({ tabs: [] })
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it("runs in a worker and lists what it finds", async () => {
    await type("load(User|Team)")
    expect(workers).toHaveLength(1)
    expect(host.textContent).toContain("Searching…")
    act(() => workers[0]!.answer())
    await wait(0)
    expect(host.textContent).toContain("2 matches in 1 file")
    expect(workers[0]!.terminate).toHaveBeenCalled()
  })

  it("is stopped when it takes too long", async () => {
    await type("(a+)+$")
    await wait(EDITOR_REGEX_SEARCH_BUDGET_MS)
    expect(workers[0]!.terminate).toHaveBeenCalled()
    expect(host.querySelector("[role=alert]")?.textContent).toContain(
      "takes too long"
    )
  })

  it("is stopped when the pattern changes", async () => {
    await type("(a+)+$")
    await type("load[")
    expect(workers[0]!.terminate).toHaveBeenCalled()
    act(() => workers[1]!.answer())
    await wait(0)
    expect(host.querySelector("[role=alert]")?.textContent).toContain(
      "Invalid search regex"
    )
  })
})
