import { ImportIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Spinner } from "@/components/ui/spinner"
import { useConversationImport } from "@/hooks/use-conversation-import"
import { ConversationImportPicker } from "./conversation-import-picker"

/**
 * Settings → General → Chats & History: the conversation import picker in a
 * dialog. Its content mounts only while open, so the scan runs on opening.
 */
export function ConversationImportDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] flex-col gap-4 overflow-y-auto p-4 sm:max-w-2xl sm:p-5">
        <DialogHeader className="shrink-0 pr-8">
          <DialogTitle>Import chats</DialogTitle>
          <DialogDescription>
            Resume the original session where available. Copies use the chat as
            context.
          </DialogDescription>
        </DialogHeader>
        {open ? <ImportDialogBody onClose={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  )
}

function ImportDialogBody({ onClose }: { onClose: () => void }) {
  const state = useConversationImport()
  const finished = state.outcome !== null && state.selectedCount === 0
  return (
    <>
      <ConversationImportPicker
        state={state}
        listClassName="max-h-[min(45dvh,420px)]"
      />
      <DialogFooter className="shrink-0 flex-row flex-wrap justify-end border-t border-border/60 pt-3">
        <Button variant="ghost" size="sm" onClick={onClose}>
          {finished ? "Done" : state.importing ? "Stop after batch" : "Close"}
        </Button>
        <Button
          size="sm"
          className="gap-1.5"
          disabled={
            state.importing || state.loading || state.selectedCount === 0
          }
          aria-busy={state.importing || undefined}
          onClick={() => void state.runImport()}
        >
          {state.importing ? (
            <Spinner className="size-3.5 motion-reduce:animate-none" />
          ) : (
            <ImportIcon className="size-3.5" aria-hidden="true" />
          )}
          {state.selectedCount > 0
            ? `Import ${state.selectedCount} ${state.selectedCount === 1 ? "chat" : "chats"}`
            : "Import chats"}
        </Button>
      </DialogFooter>
    </>
  )
}
