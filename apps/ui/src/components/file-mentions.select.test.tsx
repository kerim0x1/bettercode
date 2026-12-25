// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { FileMentionMenu } from "@/components/file-mentions"

vi.mock("@/services/backend/workspaceApi", () => ({
  searchEntriesDetailed: vi.fn(async () => ({
    entries: [{ name: "app.ts", path: "src/app.ts", is_dir: false }],
    truncated: false,
  })),
}))

let host: HTMLElement
let root: Root
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  Element.prototype.scrollIntoView ??= () => {}
  host = document.body.appendChild(document.createElement("section"))
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

/** `|` marks the caret, before and after the first file is chosen. */
async function choose(marked: string): Promise<string> {
  const caret = marked.indexOf("|")
  await act(async () =>
    root.render(
      <>
        <div data-composer-thread="chat">
          <textarea name="message" defaultValue={marked.replace("|", "")} />
        </div>
        <FileMentionMenu
          threadId="chat"
          projectPath="C:/work/app"
          visible
          query=""
          onSelect={() => {}}
          onClose={() => {}}
          setInputText={() => {}}
        />
      </>
    )
  )
  const input = host.querySelector("textarea")!
  input.setSelectionRange(caret, caret)
  await act(async () =>
    input.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
      })
    )
  )
  return `${input.value.slice(0, input.selectionStart)}|${input.value.slice(input.selectionStart)}`
}

it.each([
  ["see @ap|", "see @src/app.ts |"],
  ["please fix @ap| in the login", "please fix @src/app.ts |in the login"],
  [
    "fix @ap|\nThen ask dev@example.com",
    "fix @src/app.ts |\nThen ask dev@example.com",
  ],
])("replaces only the mention in %j", async (before, after) => {
  expect(await choose(before)).toBe(after)
})
