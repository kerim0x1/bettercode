import { useContext } from "react"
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
import { canAddChatFolder, folderOfThread } from "@/lib/chat-folders"
import { ChatFolderMenuContext } from "./use-chat-folders"
import { moveChatsToFolder } from "@/lib/chat-list-actions"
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
}

/** Pin and Snooze, in Folder list Move to folder, then rename, copy,
 *  archive and delete; shared by the card and the rows. */
export function ChatRowActions({
  threadId,
  title,
  handleRename,
  handleShare,
  handleArchive,
  deleteThread,
  onConfirm,
}: Props) {
  const menu = useContext(ChatFolderMenuContext)
  const folders = menu?.folders
  const current = folders ? folderOfThread(folders, threadId) : undefined
  return (
    <>
      <ChatOrganizeMenuItems threadId={threadId} />
      {menu && folders ? (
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
                    moveChatsToFolder([threadId], { folderId: folder.id })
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
                disabled={!canAddChatFolder(folders)}
                onClick={(e) => {
                  e.stopPropagation()
                  void menu.newFolder([threadId])
                }}
              >
                <FolderPlusIcon className="size-3.5" />
                New folder…
              </DropdownMenuItem>
              {current ? (
                <DropdownMenuItem
                  onClick={(e) => {
                    e.stopPropagation()
                    moveChatsToFolder([threadId], null)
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
