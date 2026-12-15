import { create } from "zustand"

export const CANVAS_COMMAND = /^\/canvas(?:\s+|$)/i

/** Present only while the editable Canvas surface is mounted in this window. */
export interface CanvasAgentBridge {
  threadId: string | null
  selected: number
  issue: string | null
  start: (threadId: string, messageId: string) => string
}

export const useCanvasAgentBridge = create<CanvasAgentBridge | null>(() => null)
