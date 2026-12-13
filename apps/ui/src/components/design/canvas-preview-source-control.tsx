import { useId, useState } from "react"
import {
  CheckIcon,
  ChevronDownIcon,
  FileCode2Icon,
  FolderOpenIcon,
  GlobeIcon,
  Loader2Icon,
  RotateCwIcon,
  ServerIcon,
} from "lucide-react"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { affectUI } from "@/lib/ui-preview"
import { normalizePreviewUrl } from "@/lib/canvas-preview-source"
import { localhostPort } from "@/lib/running-dev-servers"
import type { useCanvasPreviewSource } from "@/hooks/use-canvas-preview-source"

export function CanvasPreviewSourceControl({
  preview,
}: {
  preview: ReturnType<typeof useCanvasPreviewSource>
}) {
  const inputId = useId()
  const [open, setOpen] = useState(false)
  const [value, setValue] = useState("")
  const [error, setError] = useState<string | null>(null)
  const { source } = preview
  const Icon =
    source.kind === "html"
      ? FileCode2Icon
      : source.kind === "server"
        ? ServerIcon
        : GlobeIcon
  const label =
    source.kind === "html"
      ? source.relativePath
      : preview.url?.replace(/^https?:\/\//, "").replace(/\/$/, "") ||
        "Choose a source"
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (next) {
          setValue(source.kind === "url" ? source.url : "")
          setError(null)
          preview.refreshServers()
        }
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Change preview source: ${label}`}
          title={label}
          className="group flex h-10 min-w-0 flex-1 items-center gap-2.5 rounded-lg border border-border/70 bg-background/50 px-3 text-left transition-colors hover:border-muted-foreground/40 hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-ring"
        >
          <Icon className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1">
            <span className="block text-[10px] leading-3.5 text-muted-foreground">
              {source.kind === "html"
                ? "HTML file"
                : source.kind === "server"
                  ? "Dev server · Auto"
                  : "Preview URL"}
            </span>
            <span className="block truncate text-xs leading-4 font-medium">
              {label}
            </span>
          </span>
          <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className={
          affectUI
            ? "max-h-(--radix-popover-content-available-height) w-80 max-w-[calc(100vw-16px)] gap-2 overflow-y-auto p-2"
            : "w-80 space-y-4 p-4"
        }
        data-canvas-controls
      >
        <div className={affectUI ? "px-2 pt-1.5" : undefined}>
          <p className="text-sm font-medium">Preview source</p>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            Connect a website or open an HTML file from this project.
          </p>
        </div>
        <form
          className={affectUI ? "space-y-1 px-2 pb-1" : "space-y-2"}
          onSubmit={(event) => {
            event.preventDefault()
            const url = normalizePreviewUrl(value)
            if (!url) {
              setError("Enter a valid http or https address.")
              return
            }
            preview.select({ kind: "url", url })
            setOpen(false)
          }}
        >
          <label htmlFor={inputId} className="text-xs font-medium">
            Website address
          </label>
          <div className="flex gap-2">
            <Input
              id={inputId}
              value={value}
              onChange={(event) => {
                setValue(event.target.value)
                setError(null)
              }}
              placeholder="localhost:3000"
              className="h-9 min-w-0 flex-1 text-xs"
              aria-invalid={Boolean(error)}
            />
            <Button type="submit" size="sm" className="h-9">
              Open
            </Button>
          </div>
          {error && (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
        </form>
        <div className="space-y-1 border-t border-border/60 pt-2">
          <button
            type="button"
            onClick={() => {
              preview.select({ kind: "server" })
              setOpen(false)
            }}
            data-active={source.kind === "server"}
            className="preview-menu-item flex w-full items-center gap-2.5 rounded-md p-2 text-left hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
          >
            <ServerIcon className="size-4 shrink-0 text-muted-foreground" />
            <span className="flex-1">
              <span className="block text-xs font-medium">
                Use project dev server
              </span>
              <span className="block text-[11px] text-muted-foreground">
                Connects to the server running in this project
              </span>
            </span>
            {source.kind === "server" && <CheckIcon className="size-3.5" />}
          </button>
          <button
            type="button"
            disabled={!preview.canChooseHtml || preview.busy}
            onClick={() => void preview.chooseHtml()}
            className="preview-menu-item flex w-full items-center gap-2.5 rounded-md p-2 text-left hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50"
          >
            {preview.busy ? (
              <Loader2Icon className="size-4 shrink-0 animate-spin motion-reduce:animate-none" />
            ) : (
              <FolderOpenIcon className="size-4 shrink-0 text-muted-foreground" />
            )}
            <span>
              <span className="block text-xs font-medium">
                Choose HTML file…
              </span>
              <span className="block text-[11px] text-muted-foreground">
                {preview.canChooseHtml
                  ? "Local preview · no server needed"
                  : "Requires a project folder in the desktop app"}
              </span>
            </span>
          </button>
        </div>
        {preview.canScanServers && (
          <RunningServers
            preview={preview}
            onPick={(url) => {
              preview.select({ kind: "url", url })
              setOpen(false)
            }}
          />
        )}
        {preview.error && (
          <p role="alert" className="text-xs break-words text-destructive">
            {preview.error}
          </p>
        )}
      </PopoverContent>
    </Popover>
  )
}

/**
 * Web servers running on this computer, the project's first. Picking one
 * pins the preview to its address.
 */
function RunningServers({
  preview,
  onPick,
}: {
  preview: ReturnType<typeof useCanvasPreviewSource>
  onPick: (url: string) => void
}) {
  const { servers, source } = preview
  const pinnedPort = source.kind === "url" ? localhostPort(source.url) : null
  return (
    <section
      aria-label="Running servers"
      className="space-y-1 border-t border-border/60 pt-2"
    >
      <div className="flex h-6 items-center justify-between pl-2">
        <p className="text-[11px] font-medium text-muted-foreground">
          Running on this computer
        </p>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label="Look for running servers again"
          title="Look again"
          disabled={preview.scanningServers}
          onClick={preview.refreshServers}
          className="text-muted-foreground"
        >
          <RotateCwIcon
            className={
              preview.scanningServers
                ? "size-3.5 animate-spin motion-reduce:animate-none"
                : "size-3.5"
            }
          />
        </Button>
      </div>
      {servers === null ? (
        <p className="flex items-center gap-2 px-2 py-1.5 text-[11px] text-muted-foreground">
          <Loader2Icon className="size-3.5 animate-spin motion-reduce:animate-none" />
          Looking for servers…
        </p>
      ) : servers.length === 0 ? (
        <p className="px-2 py-1.5 text-[11px] text-muted-foreground">
          No running web servers found.
        </p>
      ) : (
        <ul className="max-h-52 space-y-0.5 overflow-y-auto">
          {servers.map((server) => {
            const address = `localhost:${server.port}`
            return (
              <li key={server.port}>
                <button
                  type="button"
                  onClick={() => onPick(server.url)}
                  data-active={pinnedPort === server.port}
                  className="preview-menu-item flex w-full items-center gap-2.5 rounded-md p-2 text-left hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <GlobeIcon className="size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate text-xs font-medium">
                        {server.title ?? address}
                      </span>
                      {server.inProject && (
                        <span className="shrink-0 rounded bg-primary/15 px-1 text-[9.5px] leading-4 font-medium text-primary">
                          This project
                        </span>
                      )}
                    </span>
                    <span className="block truncate text-[11px] text-muted-foreground tabular-nums">
                      {server.title ? address : null}
                      {server.title && server.processName ? " · " : null}
                      {server.processName}
                    </span>
                  </span>
                  {pinnedPort === server.port && (
                    <CheckIcon className="size-3.5 shrink-0" />
                  )}
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
