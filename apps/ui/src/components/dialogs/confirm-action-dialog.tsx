import { lazy, Suspense, useId, useRef } from "react"
import {
  ArchiveIcon,
  CircleAlertIcon,
  FolderIcon,
  MessageSquareIcon,
  Trash2Icon,
  TriangleAlertIcon,
  Undo2Icon,
} from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import type { ChatReview, ConfirmAction } from "@/lib/confirm-action"
import { ActionHeading, focusScrollableDetails } from "./action-heading"

export type { ConfirmAction }

const RestorePointDialog = lazy(() => import("./restore-point-dialog"))

function ReviewChats({ review, id }: { review: ChatReview; id: string }) {
  const { container, chats, remaining, warnings, undo } = review
  return (
    <div id={id} className="grid gap-3">
      {warnings?.length ? (
        <div className="flex items-start gap-2 rounded-lg bg-warning/10 px-3 py-2 text-xs leading-relaxed">
          <TriangleAlertIcon
            aria-hidden="true"
            className="mt-0.5 size-4 shrink-0 text-warning"
          />
          <div>
            {warnings.map((warning) => (
              <p key={warning}>{warning}</p>
            ))}
          </div>
        </div>
      ) : null}
      <div data-action-target="">
        {container && (
          <div className="flex items-start gap-2 font-medium">
            <FolderIcon aria-hidden="true" />
            <bdi>{container.name}</bdi>
            <span className="ml-auto shrink-0 text-xs font-normal text-muted-foreground">
              {container.kind === "project" ? "Project" : "Folder"}
            </span>
          </div>
        )}
        {chats.length > 0 && (
          <ul aria-label="Chats">
            {chats.map((name, index) => (
              <li key={index} className="flex items-start gap-2">
                <MessageSquareIcon aria-hidden="true" />
                <bdi>{name}</bdi>
              </li>
            ))}
            {remaining > 0 && (
              <li className="pl-6 text-xs text-muted-foreground">
                + {remaining} more
              </li>
            )}
          </ul>
        )}
      </div>
      {undo && (
        <p data-action-hint="" className="flex items-start gap-2 text-xs">
          <Undo2Icon aria-hidden="true" className="size-4 shrink-0" />
          {undo}
        </p>
      )}
    </div>
  )
}

/**
 * Generic destructive-action confirmation dialog.
 *
 * The parent keeps a single `confirmAction | null` state and passes the
 * payload here when any destructive operation (delete thread, delete
 * project chats, discard changes, …) wants to go through a single shared
 * "Are you sure?" flow. Cancel just clears the state; Confirm runs the
 * payload's `action()` and clears the state.
 */
export function ConfirmActionDialog({
  action,
  onClear,
  minimalChat,
}: {
  action: ConfirmAction | null
  onClear: () => void
  minimalChat: boolean
}) {
  const cancel = useRef<HTMLButtonElement>(null)
  const summaryId = useId()
  const reviewId = useId()
  if (action?.kind === "restore-point") {
    return (
      <Suspense fallback={null}>
        <RestorePointDialog
          key={JSON.stringify([
            action.threadId,
            action.messageId,
            action.initialScope,
          ])}
          target={action}
          onClear={onClear}
        />
      </Suspense>
    )
  }
  const review = action?.review
  const archive = review?.operation === "archive"
  const Icon = archive ? ArchiveIcon : review ? Trash2Icon : CircleAlertIcon
  const describedBy = review ? `${summaryId} ${reviewId}` : summaryId
  return (
    <Dialog
      open={action !== null}
      onOpenChange={(open) => {
        if (!open) onClear()
      }}
    >
      <DialogContent
        data-action-dialog={archive ? "neutral" : "danger"}
        data-compact={minimalChat || undefined}
        showCloseButton={false}
        aria-describedby={describedBy}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          cancel.current?.focus({ preventScroll: true })
        }}
      >
        <div ref={focusScrollableDetails} data-action-body="">
          <ActionHeading icon={Icon}>
            <DialogTitle>{action?.title || "Are you sure?"}</DialogTitle>
            <DialogDescription>
              <span id={summaryId}>
                {review?.summary ?? action?.description}
              </span>
            </DialogDescription>
          </ActionHeading>
          {review && <ReviewChats id={reviewId} review={review} />}
        </div>
        <DialogFooter>
          <Button ref={cancel} variant="ghost" onClick={onClear}>
            Cancel
          </Button>
          <Button
            variant={archive ? "default" : "destructive"}
            aria-describedby={describedBy}
            onClick={() => {
              action?.action()
              onClear()
            }}
          >
            {action?.confirmLabel ?? "Confirm"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
