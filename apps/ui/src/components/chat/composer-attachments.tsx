import { useRef, useState } from "react"
import { FileIcon, ImageOffIcon, Maximize2Icon, XIcon } from "lucide-react"
import {
  PromptInputHeader,
  type PromptAttachment,
  usePromptInputAttachments,
} from "@/components/ai-elements/prompt-input"
import {
  AttachmentPreviewDialog,
  isPreviewableImage,
} from "@/components/chat/message-attachments"
import { Button } from "@/components/ui/button"
import { formatImageByteSize } from "@/lib/chat-images"
import { affectUI } from "@/lib/ui-preview"
import { cn } from "@/lib/utils"
import { FileGlyph } from "@/preview/patch-ui"

function AttachmentCard({
  file,
  onRemove,
}: {
  file: PromptAttachment
  onRemove: () => void
}) {
  const name = file.filename?.trim() || "Attachment"
  const extension = name.match(/\.([a-z0-9]{1,10})$/i)?.[1]
  const image =
    isPreviewableImage(file) ||
    (!file.mediaType &&
      /^(png|jpe?g|gif|webp|avif|bmp|svg)$/i.test(extension ?? ""))
  const format = (
    extension ||
    file.mediaType.split("/")[1]?.split("+")[0] ||
    "File"
  ).toUpperCase()
  const size = file.size === 0 ? "0 B" : formatImageByteSize(file.size)
  const [dimensions, setDimensions] = useState("")
  const [failed, setFailed] = useState(false)
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const meta = [format, size, dimensions].filter(Boolean).join(" · ")
  const details = (
    <span className="block min-w-0 text-left">
      <span className="block truncate text-xs leading-4 font-medium text-foreground">
        {name}
      </span>
      <span className="mt-0.5 block truncate text-[11px] leading-4 font-normal text-muted-foreground tabular-nums">
        {meta}
      </span>
    </span>
  )

  return (
    <div
      className={cn(
        "relative shrink-0 overflow-hidden rounded-xl border border-border bg-muted/50",
        image
          ? "w-[11.75rem] max-w-full"
          : "flex max-w-[min(100%,16rem)] items-center gap-2 py-2 pr-9 pl-2.5"
      )}
      title={name + "\n" + meta}
    >
      {image ? (
        <button
          type="button"
          className="group/image block w-full cursor-zoom-in rounded-[inherit] text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:cursor-default"
          aria-label={
            failed ? `Preview unavailable for ${name}` : `Preview ${name}`
          }
          aria-description={meta}
          ref={trigger}
          disabled={failed}
          onClick={() => setOpen(true)}
        >
          <span className="relative flex h-[clamp(4.5rem,14vh,7rem)] w-full items-center justify-center bg-background/70">
            {failed ? (
              <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <ImageOffIcon className="size-4" /> No preview
              </span>
            ) : (
              <>
                <img
                  src={file.url}
                  alt=""
                  className="size-full object-contain"
                  onLoad={({ currentTarget: img }) =>
                    setDimensions(`${img.naturalWidth} × ${img.naturalHeight}`)
                  }
                  onError={() => setFailed(true)}
                />
                <span className="absolute bottom-1.5 left-1.5 rounded-md bg-background/90 p-1.5 text-foreground opacity-0 shadow-sm group-hover/image:opacity-100 group-focus-visible/image:opacity-100 motion-safe:transition-opacity">
                  <Maximize2Icon className="size-3" />
                </span>
              </>
            )}
          </span>
          <span className="block border-t border-border/60 px-2.5 py-1.5">
            {details}
          </span>
        </button>
      ) : (
        <>
          {affectUI ? (
            <FileGlyph name={name} size={22} />
          ) : (
            <FileIcon className="size-5 shrink-0 text-muted-foreground" />
          )}
          {details}
        </>
      )}
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={`Remove ${name}`}
        title={`Remove ${name}`}
        className={cn(
          "absolute right-1.5 rounded-full",
          image
            ? "top-1.5 bg-background/90 text-foreground shadow-sm ring-1 ring-border/50 hover:bg-background"
            : "inset-y-0 my-auto text-muted-foreground"
        )}
        onClick={onRemove}
      >
        <XIcon />
      </Button>
      {open && (
        <AttachmentPreviewDialog
          preview={{ attachment: file, label: name, meta }}
          returnFocusRef={trigger}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  )
}

export function ComposerAttachments({ simple }: { simple: boolean }) {
  const attachments = usePromptInputAttachments()
  if (attachments.files.length === 0) return null

  return (
    <PromptInputHeader
      aria-label="Selected attachments"
      className={cn(
        "w-full min-w-0 flex-nowrap items-start justify-start gap-2 overflow-x-auto overscroll-x-contain",
        simple ? "px-2.5 pt-2.5 pb-0" : "px-3 pt-3 pb-0"
      )}
    >
      {attachments.files.map((file) => (
        <AttachmentCard
          key={file.id}
          file={file}
          onRemove={() => attachments.remove(file.id)}
        />
      ))}
    </PromptInputHeader>
  )
}
