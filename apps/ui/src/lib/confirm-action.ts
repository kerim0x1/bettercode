export interface RestorePointRequest {
  kind: "restore-point"
  threadId: string
  messageId: string
  imported: boolean
  initialScope: "chat" | "both"
}

/** Destructive operations are confirmed by the shell above every pane. */
export type ConfirmAction =
  | RestorePointRequest
  | {
      kind?: "confirm"
      title: string
      description: string
      action: () => void
    }
