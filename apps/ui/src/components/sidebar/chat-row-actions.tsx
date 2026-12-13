import {
  ArchiveIcon,
  CopyIcon,
  FolderIcon,
  FolderInputIcon,
  FolderMinusIcon,
  FolderPlusIcon,
  GitForkIcon,
  PencilIcon,
  Trash2Icon,
} from "lucide-react"
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu"
import {
  deleteChatDialog,
  runThreadAction,
  type ThreadConfirmDialog,
} from "@/lib/thread-confirm"
import {
  canAddChatFolder,
  folderOfThread,
  type ChatFolder,
} from "@/lib/chat-folders"
import { forkChatAndOpen } from "@/lib/fork-chat"
import { affectUI } from "@/lib/ui-preview"
import { FileGlyph } from "@/preview/patch-ui"
import { ChatOrganizeMenuItems } from "./chat-organize-menu"

interface Props {
  threadId: string
  title: string
  handleRename: (id: string, title: string) => void
  handleShare: (id: string) => void
  handleArchive: (id: string) => void
  deleteThread: (id: string) => void
  onConfirm?: (dialog: ThreadConfirmDialog) => void
  folders?: ChatFolder[]
  onMoveToFolder?: (threadId: string, folderId: string | null) => void
  onNewFolder?: (threadIds?: string[]) => void
}

/** Pin and Snooze, in the compact list Move to folder, then rename, copy,
 *  archive and delete; shared by the card and the rows. */
export function ChatRowActions({
  threadId,
  title,
  handleRename,
  handleShare,
  handleArchive,
  deleteThread,
  onConfirm,
  folders,
  onMoveToFolder,
  onNewFolder,
}: Props) {
  const current = folders ? folderOfThread(folders, threadId) : undefined
  return (
    <>
      <ChatOrganizeMenuItems threadId={threadId} />
      {onMoveToFolder && folders ? (
        <>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger onClick={(e) => e.stopPropagation()}>
              <FolderInputIcon className="size-3.5" />
              Move to folder
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="max-w-60">
              {folders.map((folder) => (
                <DropdownMenuItem
                  key={folder.id}
                  disabled={folder.id === current?.id}
                  onClick={(e) => {
                    e.stopPropagation()
                    onMoveToFolder(threadId, folder.id)
                  }}
                >
                  {affectUI ? (
                    <FileGlyph name={folder.name} folder />
                  ) : (
                    <FolderIcon className="size-3.5" />
                  )}
                  <span className="truncate">{folder.name}</span>
                </DropdownMenuItem>
              ))}
              {folders.length > 0 ? <DropdownMenuSeparator /> : null}
              <DropdownMenuItem
                disabled={!onNewFolder || !canAddChatFolder(folders)}
                onClick={(e) => {
                  e.stopPropagation()
                  void onNewFolder?.([threadId])
                }}
              >
                <FolderPlusIcon className="size-3.5" />
                New folder…
              </DropdownMenuItem>
              {current ? (
                <DropdownMenuItem
                  onClick={(e) => {
                    e.stopPropagation()
                    onMoveToFolder(threadId, null)
                  }}
                >
                  <FolderMinusIcon className="size-3.5" />
                  Take out of folder
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        </>
      ) : null}
      <DropdownMenuSeparator />
      <DropdownMenuItem
        onClick={(e) => {
          e.stopPropagation()
          void forkChatAndOpen(threadId)
        }}
      >
        <GitForkIcon className="size-3.5" />
        Fork
      </DropdownMenuItem>
      <DropdownMenuItem
        onClick={(e) => {
          e.stopPropagation()
          handleRename(threadId, title)
        }}
      >
        <PencilIcon className="size-3.5" />
        Rename
      </DropdownMenuItem>
      <DropdownMenuItem
        onClick={(e) => {
          e.stopPropagation()
          handleShare(threadId)
        }}
      >
        <CopyIcon className="size-3.5" />
        Copy to Clipboard
      </DropdownMenuItem>
      <DropdownMenuItem
        onClick={(e) => {
          e.stopPropagation()
          handleArchive(threadId)
        }}
      >
        <ArchiveIcon className="size-3.5" />
        Archive
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem
        variant="destructive"
        onClick={(e) => {
          e.stopPropagation()
          runThreadAction(
            "delete",
            deleteChatDialog(title, () => deleteThread(threadId)),
            onConfirm
          )
        }}
      >
        <Trash2Icon className="size-3.5" />
        Delete
      </DropdownMenuItem>
    </>
  )
}
