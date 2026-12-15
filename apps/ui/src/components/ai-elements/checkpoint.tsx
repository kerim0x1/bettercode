"use client"

import { BookmarkIcon } from "lucide-react"
import type { ComponentProps } from "react"
import { MessageAction } from "./message"

/** Opens the restore options for an earlier answer. */
export function Checkpoint({
  disabled,
  onClick,
}: Pick<ComponentProps<typeof MessageAction>, "disabled" | "onClick">) {
  return (
    <MessageAction
      size="sm"
      className="ml-auto gap-1.5 px-2 text-xs font-normal text-muted-foreground hover:text-foreground motion-reduce:transition-none"
      aria-haspopup="dialog"
      tooltip="Restore checkpoint"
      disabled={disabled}
      onClick={onClick}
    >
      <BookmarkIcon aria-hidden="true" className="size-3.5" />
      <span aria-hidden="true" className="hidden @min-[26rem]/answer:inline">
        Restore checkpoint
      </span>
    </MessageAction>
  )
}
