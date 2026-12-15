// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { expect, it, vi } from "vitest"
import { useApprovalModalStore } from "@/lib/approval-modal-store"
import { useChatStore, type ThreadActivity } from "@/lib/chat-store"
import { usePreferencesStore } from "@/lib/preferences-store"
import { ApprovalRequestModal } from "./approval-request-modal"
import { ChatTranscript } from "./chat-transcript"

it("uses the requesting chat's permission for Always allow in both approval surfaces", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  )
  const activities: ThreadActivity[] = [
    {
      id: "request",
      threadId: "owner",
      kind: "approval.requested",
      tone: "approval",
      summary: "Edit request",
      createdAt: "2026-09-20T00:00:00Z",
      payload: {
        requestId: "edit",
        providerKind: "claude",
        toolName: "Edit",
        input: { file_path: "/project/file.ts" },
      },
    },
  ]
  const host = document.body.appendChild(document.createElement("div"))
  const root = createRoot(host)
  const expectRemember = (visible: boolean) => {
    for (const selector of [
      '[data-turn-panel="approval"]',
      "[data-approval-dialog]",
    ]) {
      const text = document.querySelector(selector)?.textContent
      expect(text, selector).toContain("Approval required")
      expect(text?.includes("Always allow"), selector).toBe(visible)
    }
  }
  try {
    usePreferencesStore.setState({ permissionLevel: "allow-edits" })
    useChatStore.setState({
      activeThreadId: "other",
      settingsByThread: { owner: { permissionLevel: "read-only" } },
      activitiesByThread: { owner: activities },
      messagesLoadedByThread: { owner: true },
    })
    useApprovalModalStore.getState().open({
      threadId: "owner",
      requestId: "edit",
      kind: "tool_approval",
    })
    await act(async () =>
      root.render(
        <>
          <ChatTranscript
            activeThreadId="owner"
            isVisible={false}
            messages={[]}
            activities={activities}
            isStreaming={false}
            minimalChat={false}
            handleSubmit={vi.fn()}
            setConfirmAction={vi.fn()}
            setPlanModalContent={vi.fn()}
            streamingText=""
            streamingPlanText=""
            streamingTools={[]}
            streamingDiffs={[]}
            streamingTasks={[]}
            reasoningText=""
            isReasoning={false}
            isPlanStreaming={false}
            chatMode="agent"
            shimmerPhase={0}
            selectedProvider={undefined}
          />
          <ApprovalRequestModal />
        </>
      )
    )
    expectRemember(false)
    await act(async () => {
      usePreferencesStore.setState({ permissionLevel: "read-only" })
      useChatStore.setState({
        settingsByThread: { owner: { permissionLevel: "ask-on-edit" } },
      })
    })
    expectRemember(true)
    await act(async () => useChatStore.setState({ settingsByThread: {} }))
    expectRemember(false)
    await act(async () =>
      usePreferencesStore.setState({ permissionLevel: "ask-on-edit" })
    )
    expectRemember(true)
  } finally {
    await act(async () => root.unmount())
    host.remove()
    useApprovalModalStore.getState().close()
    useChatStore.setState(useChatStore.getInitialState())
    usePreferencesStore.setState(usePreferencesStore.getInitialState())
    vi.unstubAllGlobals()
  }
})
