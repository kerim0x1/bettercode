export interface RestorePointRequest {
  kind: "restore-point"
  threadId: string
  messageId: string
  imported: boolean
  initialScope: "chat" | "both"
}

/** Supplied by chat actions only, never inferred from dialog copy. */
export interface ChatReview {
  operation: "archive" | "delete"
  summary: string
  container?: { kind: "folder" | "project"; name: string }
  chats: string[]
  remaining: number
  warnings?: string[]
  undo?: string
}

export interface ActionConfirmation {
  kind?: "confirm"
  title: string
  description: string
  confirmLabel?: string
  review?: ChatReview
  action: () => void
}

/** Destructive operations are confirmed by the shell above every pane. */
export type ConfirmAction = RestorePointRequest | ActionConfirmation
