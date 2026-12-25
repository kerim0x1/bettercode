// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { ThreadAutonomy } from "@betterc0de/schema"
import { useChatStore } from "@/lib/chat-store"
import { AutonomousWorkDialog } from "./autonomous-work-dialog"

const initial = useChatStore.getState()
const submit = vi.fn()
let host: HTMLElement
let root: Root
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  host = document.body.appendChild(document.createElement("section"))
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  useChatStore.setState(initial, true)
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

const open = async (done: boolean[]) => {
  const run = {
    tasks: done.map((value, index) => ({
      id: `t${index}`,
      text: `Task number ${index}`,
      done: value,
    })),
    maxIterations: 7,
    timeBudgetMin: 15,
  } as ThreadAutonomy
  useChatStore.setState({
    activeThreadId: "chat",
    autonomyByThread: { chat: run },
  })
  await act(async () =>
    root.render(
      <AutonomousWorkDialog open onOpenChange={vi.fn()} handleSubmit={submit} />
    )
  )
}
const texts = () =>
  [
    ...document.querySelectorAll<HTMLInputElement>(
      'input[placeholder^="Task"]'
    ),
  ].map((input) => input.value)
const start = () =>
  [...document.querySelectorAll("button")].find(
    (button) => button.textContent === "Start run"
  )!

it("starts only the tasks that are still open", async () => {
  await open([true, false, true, false])
  expect(texts()).toEqual(["Task number 1", "Task number 3"])
  await act(async () => start().click())
  const payload = submit.mock.calls[0]![0]
  expect(payload.autonomy).toEqual({
    tasks: [
      { id: "t1", text: "Task number 1" },
      { id: "t3", text: "Task number 3" },
    ],
    maxIterations: 7,
    timeBudgetMin: 15,
  })
  expect(payload.text).not.toContain("Task number 0")
})

it("offers an empty list after a finished run", async () => {
  await open([true, true])
  expect(texts()).toEqual([""])
  expect(start().disabled).toBe(true)
})
