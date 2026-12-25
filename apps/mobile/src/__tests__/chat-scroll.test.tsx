import { afterEach, describe, expect, it, jest } from "@jest/globals"
import { fireEvent, screen } from "@testing-library/react-native"
import { renderRouter } from "expo-router/testing-library"
import { FlatList } from "react-native"
import ChatScreen from "@/app/chat/[id]"
import { useAppStore } from "@/store/app-store"
import { useSessionStore } from "@/store/session-store"
import type { ChatMessage } from "@/types/remote"
import { pairWithTestDesktop } from "./support/sessions"

const THREAD = "demo-release-notes"
/** The visible part of the list. */
const HEIGHT = 600

afterEach(async () => {
  jest.restoreAllMocks()
  await useSessionStore.getState().forget()
  useAppStore.getState().reset()
})

const messages = Array.from(
  { length: 6 },
  (_, index): ChatMessage => ({
    id: `message-${index}`,
    role: index % 2 ? "assistant" : "user",
    content: `Message ${index}`,
    createdAt: "2026-09-24T10:00:00.000Z",
  })
)

/** Opens a chat with six messages; layout is reported by the test. */
async function openChat(running: boolean) {
  const scrollToEnd = jest
    .spyOn(FlatList.prototype, "scrollToEnd")
    .mockImplementation(() => undefined)
  pairWithTestDesktop({ api: { listMessages: async () => messages } })
  if (running)
    useAppStore.setState({
      streamsByThread: {
        [THREAD]: {
          turnId: "turn",
          content: "Writing",
          reasoning: "",
          running: true,
          error: null,
          startedAt: new Date().toISOString(),
        },
      },
    })
  await renderRouter(
    { "chat/[id]": ChatScreen },
    { initialUrl: `/chat/${THREAD}` }
  )
  expect(await screen.findByText("Message 0")).toBeTruthy()
  const list = screen.getByTestId("chat-messages")
  const event = (y: number, height: number) => ({
    nativeEvent: {
      contentOffset: { x: 0, y },
      contentSize: { width: 320, height },
      layoutMeasurement: { width: 320, height: HEIGHT },
    },
  })
  return {
    /** The list's content now has this height; the calls it leads to. */
    grow: async (height: number) => {
      scrollToEnd.mockClear()
      await fireEvent(list, "contentSizeChange", 320, height)
      return scrollToEnd.mock.calls
    },
    scroll: (y: number, height: number) =>
      fireEvent(list, "scroll", event(y, height)),
    beginDrag: (y: number, height: number) =>
      fireEvent(list, "scrollBeginDrag", event(y, height)),
    endDrag: (y: number, height: number) =>
      fireEvent(list, "scrollEndDrag", event(y, height)),
  }
}

describe("where a chat is scrolled to", () => {
  it("is its newest message when it opens", async () => {
    const chat = await openChat(false)
    expect(await chat.grow(2_000)).toEqual([[{ animated: false }]])
  })

  it("follows a reply until the reader scrolls up, and again at the end", async () => {
    const chat = await openChat(true)
    expect(await chat.grow(2_000)).toEqual([[{ animated: true }]])
    await chat.scroll(1_400, 2_000)

    // Held just above the end: the reply must not pull it back.
    await chat.beginDrag(1_400, 2_000)
    await chat.scroll(1_370, 2_000)
    expect(await chat.grow(2_050)).toEqual([])
    await chat.scroll(900, 2_050)
    await chat.endDrag(900, 2_050)
    expect(await chat.grow(2_100)).toEqual([])

    await chat.scroll(1_500, 2_100)
    expect(await chat.grow(2_150)).toEqual([[{ animated: true }]])
  })

  it("keeps following when the reply grew during its own scrolling", async () => {
    const chat = await openChat(true)
    await chat.grow(2_000)
    await chat.scroll(1_400, 2_000)
    // Moving down, and the end is already further away.
    await chat.scroll(1_450, 2_400)
    expect(await chat.grow(2_450)).toEqual([[{ animated: true }]])
    // Moving up without a finger on the list is a fling or the status bar.
    await chat.scroll(200, 2_450)
    expect(await chat.grow(2_500)).toEqual([])
  })
})
