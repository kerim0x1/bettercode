// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, expect, it, vi } from "vitest"
import { useChatStore } from "@/lib/chat-store"
import { SearchChatsDialog } from "./search-chats-dialog"

vi.mock("@/lib/projects-store", () => {
  const projects = [{ id: "p", name: "Shop", path: "C:\\Work\\Shop" }]
  return {
    getCachedProjects: () => projects,
    loadProjectsCached: async () => projects,
  }
})

const initial = useChatStore.getState()
afterEach(() => {
  useChatStore.setState(initial, true)
  vi.unstubAllGlobals()
})

it("shows the text around the match and opens a project's latest chat", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const setActiveThread = vi.fn()
  const createThread = vi.fn(() => "new")
  useChatStore.setState({
    threads: [
      {
        id: "chat",
        title: "Prices",
        projectName: "Shop",
        projectPath: "c:/work/shop",
        updatedAt: "2026-10-01T00:00:00Z",
        messages: [
          {
            content: `${"intro ".repeat(150)}the voucher total${" end".repeat(60)}`,
          },
        ],
      },
    ],
    setActiveThread,
    createThread,
  } as unknown as Partial<typeof initial>)
  const host = document.body.appendChild(document.createElement("section"))
  const root = createRoot(host)
  const search = (chatSearch: string) =>
    act(async () =>
      root.render(
        <SearchChatsDialog
          chatSearch={chatSearch}
          setChatSearch={vi.fn()}
          minimalChat={false}
        />
      )
    )
  await search("voucher")
  expect(document.body.textContent).toContain("…")
  expect(document.body.textContent).toContain("the voucher total")

  await search("shop")
  const project = [...document.querySelectorAll("button")].find((item) =>
    item.textContent?.endsWith("Project")
  )!
  await act(async () => project.click())
  expect(setActiveThread).toHaveBeenCalledWith("chat")
  expect(createThread).not.toHaveBeenCalled()
  act(() => root.unmount())
  host.remove()
})
