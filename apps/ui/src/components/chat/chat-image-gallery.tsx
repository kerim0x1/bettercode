import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
} from "react"
import {
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CopyIcon,
  DownloadIcon,
  ExternalLinkIcon,
  ImageIcon,
  ImageOffIcon,
  Maximize2Icon,
  RotateCcwIcon,
  SparklesIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from "lucide-react"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { cn } from "@/lib/utils"
import { copyText } from "@/lib/clipboard"
import { isAbsoluteEditorPath } from "@/lib/editor-path"
import { openSourceTarget } from "@/lib/source-opener"
import { readBinaryFile } from "@/services/backend/workspaceApi"
import {
  formatImageByteSize,
  imageFileName,
  imageMimeTypeForPath,
  normalizeImagePath,
  type ChatImageItem,
  type ChatImageRole,
} from "@/lib/chat-images"
import { inlineDataImageUrl, localImagePath } from "@/lib/rehype-local-links"
import { LiveElapsedTime } from "./live-elapsed-time"
import "./chat-image-gallery.css"

interface CachedBinaryImage {
  readonly src: string
  readonly bytes: number
  readonly objectUrl: boolean
  /** Mounted images that show it. Its URL is freed after the last one. */
  users: number
}

const MAX_IMAGE_CACHE_ENTRIES = 96
const resolvedImageCache = new Map<string, CachedBinaryImage>()
const inFlightImageLoads = new Map<string, Promise<CachedBinaryImage>>()
let fileChangeListenerInstalled = false

function cacheKeyForPath(resolvedPath: string): string {
  const path = resolvedPath.replace(/\\/g, "/")
  // Windows paths (C:/ and //server) ignore case, A.png and a.png on Linux don't.
  return /^([a-z]:|\/\/)/i.test(path) ? path.toLowerCase() : path
}

function freeImage(entry: CachedBinaryImage): void {
  if (entry.objectUrl && typeof URL.revokeObjectURL === "function") {
    URL.revokeObjectURL(entry.src)
  }
}

function dropCachedImage(key: string): void {
  const entry = resolvedImageCache.get(key)
  if (!entry) return
  resolvedImageCache.delete(key)
  if (entry.users === 0) freeImage(entry)
}

/** Keeps the picture's URL valid until the returned function is called. */
function holdImage(key: string, entry: CachedBinaryImage): () => void {
  entry.users += 1
  return () => {
    entry.users -= 1
    if (entry.users === 0 && resolvedImageCache.get(key) !== entry) {
      freeImage(entry)
    }
  }
}

function installFileChangeInvalidation(): void {
  if (fileChangeListenerInstalled || typeof window === "undefined") return
  fileChangeListenerInstalled = true
  window.addEventListener("betterc0de:file-changed", (event: Event) => {
    const detail = (event as CustomEvent<{ path?: string }>).detail
    if (detail?.path) dropCachedImage(cacheKeyForPath(detail.path))
  })
}

function putCachedImage(key: string, value: CachedBinaryImage): void {
  if (resolvedImageCache.has(key)) {
    resolvedImageCache.delete(key)
  }
  resolvedImageCache.set(key, value)
  while (resolvedImageCache.size > MAX_IMAGE_CACHE_ENTRIES) {
    const oldestKey = resolvedImageCache.keys().next().value
    if (!oldestKey) break
    dropCachedImage(oldestKey)
  }
}

function base64ToBlobUrl(
  base64: string,
  mimeType: string
): { src: string; objectUrl: boolean } {
  if (
    typeof atob === "function" &&
    typeof Blob === "function" &&
    typeof URL !== "undefined" &&
    typeof URL.createObjectURL === "function"
  ) {
    const binary = atob(base64)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i)
    }
    const blob = new Blob([bytes], { type: mimeType })
    return { src: URL.createObjectURL(blob), objectUrl: true }
  }
  return { src: `data:${mimeType};base64,${base64}`, objectUrl: false }
}

function resolveDiskPath(
  filePath: string,
  workspaceRoot?: string | null
): string {
  const normalized = normalizeImagePath(filePath)
  if (!normalized) return ""
  if (isAbsoluteEditorPath(normalized)) return normalized
  const root = workspaceRoot?.trim().replace(/\\/g, "/").replace(/\/+$/, "")
  if (!root) return normalized
  const cleanRel = normalized.replace(/^\.\/+/, "").replace(/^\/+/, "")
  return `${root}/${cleanRel}`
}

async function loadLocalImageBinary(
  resolvedPath: string,
  mimeType: string
): Promise<CachedBinaryImage> {
  installFileChangeInvalidation()
  const key = cacheKeyForPath(resolvedPath)
  const cached = resolvedImageCache.get(key)
  if (cached) {
    // Refresh LRU position.
    resolvedImageCache.delete(key)
    resolvedImageCache.set(key, cached)
    return cached
  }
  const existing = inFlightImageLoads.get(key)
  if (existing) return existing

  const pending = readBinaryFile(resolvedPath)
    .then((result) => {
      const { src, objectUrl } = base64ToBlobUrl(result.base64, mimeType)
      const entry: CachedBinaryImage = {
        src,
        bytes: result.size,
        objectUrl,
        users: 0,
      }
      putCachedImage(key, entry)
      return entry
    })
    .finally(() => {
      inFlightImageLoads.delete(key)
    })

  inFlightImageLoads.set(key, pending)
  return pending
}

/** Test helper to clear cached blob URLs between unit tests. */
export function __resetChatImageCacheForTests(): void {
  for (const entry of resolvedImageCache.values()) {
    if (entry.objectUrl && typeof URL.revokeObjectURL === "function") {
      URL.revokeObjectURL(entry.src)
    }
  }
  resolvedImageCache.clear()
  inFlightImageLoads.clear()
}

interface ResolvedImageState {
  readonly status: "idle" | "loading" | "ready" | "error"
  readonly src: string | null
  readonly bytes?: number
}

function useResolvedChatImage(
  item: Pick<
    ChatImageItem,
    "path" | "url" | "mimeType" | "bytes" | "generating"
  >,
  workspaceRoot?: string | null
) {
  const [attempt, setAttempt] = useState(0)
  const directUrl = item.url?.trim() || null
  const resolvedDisk = useMemo(
    () =>
      !directUrl && item.path ? resolveDiskPath(item.path, workspaceRoot) : "",
    [directUrl, item.path, workspaceRoot]
  )
  const mimeType =
    item.mimeType ||
    (resolvedDisk ? imageMimeTypeForPath(resolvedDisk) : "image/png")

  const initialCached = resolvedDisk
    ? resolvedImageCache.get(cacheKeyForPath(resolvedDisk))
    : undefined

  const [state, setState] = useState<ResolvedImageState>(() => {
    if (item.generating) return { status: "idle", src: null }
    if (directUrl) return { status: "ready", src: directUrl, bytes: item.bytes }
    if (initialCached) {
      return {
        status: "ready",
        src: initialCached.src,
        bytes: item.bytes ?? initialCached.bytes,
      }
    }
    if (resolvedDisk) return { status: "loading", src: null }
    return { status: "error", src: null }
  })

  useEffect(() => {
    if (item.generating) {
      setState({ status: "idle", src: null })
      return
    }
    if (directUrl) {
      setState({ status: "ready", src: directUrl, bytes: item.bytes })
      return
    }
    if (!resolvedDisk) {
      setState({ status: "error", src: null })
      return
    }
    const key = cacheKeyForPath(resolvedDisk)
    const cached = resolvedImageCache.get(key)
    if (cached) {
      setState({
        status: "ready",
        src: cached.src,
        bytes: item.bytes ?? cached.bytes,
      })
      return holdImage(key, cached)
    }
    let cancelled = false
    let release: (() => void) | undefined
    setState({ status: "loading", src: null })
    void loadLocalImageBinary(resolvedDisk, mimeType)
      .then((loaded) => {
        if (!cancelled) {
          release = holdImage(key, loaded)
          setState({
            status: "ready",
            src: loaded.src,
            bytes: item.bytes ?? loaded.bytes,
          })
        }
      })
      .catch(() => {
        if (!cancelled) {
          setState({ status: "error", src: null })
        }
      })
    return () => {
      cancelled = true
      release?.()
    }
  }, [directUrl, item.bytes, item.generating, mimeType, resolvedDisk, attempt])

  function failed() {
    // A successful binary read can still contain undecodable image data.
    // Don't hand the same failed blob back to the next attempt.
    if (resolvedDisk) {
      const key = cacheKeyForPath(resolvedDisk)
      if (resolvedImageCache.get(key)?.src === state.src) dropCachedImage(key)
    }
    setState({ status: "error", src: null })
  }
  return { ...state, failed, retry: () => setAttempt((n) => n + 1) }
}

const CHECKERBOARD_STYLE: CSSProperties = {
  backgroundImage:
    "repeating-conic-gradient(color-mix(in srgb, var(--foreground) 5%, transparent) 0% 25%, transparent 0% 50%)",
  backgroundSize: "14px 14px",
}

function roleBadgeLabel(role: ChatImageRole): string | null {
  switch (role) {
    case "generated":
      return "Generated"
    case "edited":
      return "Edited"
    case "viewed":
      return "Inspected"
    default:
      return null
  }
}

function triggerImageDownload(src: string, fileName: string): void {
  const link = document.createElement("a")
  link.href = src
  link.download = fileName
  link.rel = "noopener"
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
}

async function copyImageOrPath(
  src: string | null,
  filePath?: string
): Promise<boolean> {
  if (
    src &&
    typeof navigator !== "undefined" &&
    navigator.clipboard &&
    typeof ClipboardItem !== "undefined" &&
    typeof navigator.clipboard.write === "function"
  ) {
    try {
      const response = await fetch(src)
      const blob = await response.blob()
      if (blob.type === "image/png") {
        await navigator.clipboard.write([
          new ClipboardItem({ [blob.type]: blob }),
        ])
        return true
      }
    } catch {
      // Fall back to copying path/URL text when image clipboard write is restricted.
    }
  }
  const fallback = filePath ?? src
  return fallback ? copyText(fallback) : false
}

function ImageUnavailable({ retry, alt }: { retry: () => void; alt?: string }) {
  return (
    <span className="flex min-h-28 w-full flex-col items-center justify-center gap-2 bg-card px-2 py-4 text-center text-xs text-muted-foreground">
      <ImageOffIcon aria-hidden="true" className="size-4" />
      Image unavailable
      {alt ? <span className="max-w-[240px] truncate">{alt}</span> : null}
      <button
        type="button"
        className="inline-flex items-center gap-1.5 rounded-md border bg-background px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
        onClick={retry}
      >
        <RotateCcwIcon aria-hidden="true" className="size-3" />
        Retry
      </button>
    </span>
  )
}

// Keep content hashes and CLI execution IDs for file operations only.
function imageTitle(item: ChatImageItem) {
  const file = imageFileName(item.path ?? item.url)
  return item.role === "generated" &&
    /^(?:[a-f0-9]{32,}|exec-[a-f0-9-]{12,}|generated-image)\.[a-z0-9]+$/i.test(
      file
    )
    ? "Generated image"
    : file
}

const GeneratingImageCard = memo(function GeneratingImageCard({
  item,
  compact,
}: {
  item: ChatImageItem
  compact: boolean
}) {
  return (
    <div
      data-slot="chat-image-generating"
      data-compact={compact || undefined}
      className="image-render"
    >
      <div className="image-render-art" aria-hidden="true">
        <span className="image-render-sun" />
        <svg viewBox="0 0 480 78" preserveAspectRatio="none" fill="none">
          {Array.from({ length: 16 }, (_, i) => (
            <path
              key={i}
              d={`M-12 ${24 + 3 * i} C84 ${-16 + 6 * i} 138 ${85 - 2 * i} 250 ${43 + 2 * i} S395 ${-4 + 5 * i} 498 ${28 + 4 * i}`}
            />
          ))}
        </svg>
      </div>
      <div className="relative flex items-center gap-2 text-[13px] font-medium tracking-tight text-foreground">
        <span className="image-render-mark" aria-hidden="true">
          <SparklesIcon className="size-4" />
        </span>
        <span role="status">Generating image…</span>
        {typeof item.startedAtMs === "number" && (
          <LiveElapsedTime
            startedAt={item.startedAtMs}
            className="ml-auto text-[11px] font-normal text-muted-foreground"
          />
        )}
      </div>
      {item.prompt && (
        <span
          className="relative mt-2 line-clamp-2 text-xs leading-[1.5] text-muted-foreground"
          title={item.prompt}
        >
          {item.prompt}
        </span>
      )}
      {item.path && (
        <span className="relative mt-1.5 flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">
          <ImageIcon className="size-3 shrink-0" />
          <span className="truncate">{imageTitle(item)}</span>
        </span>
      )}
    </div>
  )
})

const ChatImageTile = memo(function ChatImageTile({
  item,
  workspaceRoot,
  compact,
  gridMode,
  onOpenLightbox,
}: {
  item: ChatImageItem
  workspaceRoot?: string | null
  compact: boolean
  gridMode: boolean
  onOpenLightbox: () => void
}) {
  const resolved = useResolvedChatImage(item, workspaceRoot)
  const [dimensions, setDimensions] = useState<{
    width: number
    height: number
  } | null>(null)
  const [copied, setCopied] = useState(false)

  const fileName = imageFileName(item.path ?? item.url)
  const sizeLabel = formatImageByteSize(resolved.bytes ?? item.bytes)
  const badge = roleBadgeLabel(item.role)
  const title = imageTitle(item)
  const automatic = title !== fileName
  const format = (item.mimeType || imageMimeTypeForPath(fileName))
    .split("/")[1]
    ?.toUpperCase()
  const resolvedDisk = item.path
    ? resolveDiskPath(item.path, workspaceRoot)
    : ""

  const handleCopy = useCallback(
    async (event: React.MouseEvent) => {
      event.stopPropagation()
      const ok = await copyImageOrPath(resolved.src, resolvedDisk || item.url)
      if (!ok) return
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    },
    [item.url, resolved.src, resolvedDisk]
  )

  const handleDownload = useCallback(
    (event: React.MouseEvent) => {
      event.stopPropagation()
      if (!resolved.src) return
      triggerImageDownload(resolved.src, fileName)
    },
    [fileName, resolved.src]
  )

  const handleOpenEditor = useCallback(
    (event: React.MouseEvent) => {
      event.stopPropagation()
      if (!item.path) return
      void openSourceTarget(
        { kind: "file", filePath: item.path },
        { workspacePath: workspaceRoot }
      )
    },
    [item.path, workspaceRoot]
  )

  if (item.generating) {
    return <GeneratingImageCard item={item} compact={compact} />
  }

  return (
    <div
      data-slot="chat-image-card"
      data-status={resolved.status}
      className={cn(
        "group/img relative flex max-w-full min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-card shadow-sm",
        gridMode
          ? "w-full"
          : compact
            ? "w-fit max-w-[min(100%,340px)]"
            : "w-fit max-w-[min(100%,460px)]"
      )}
    >
      {/* Interactive media canvas */}
      <div
        className={cn(
          "relative overflow-hidden bg-muted/20",
          gridMode && "aspect-[4/3] w-full"
        )}
        style={resolved.status === "ready" ? CHECKERBOARD_STYLE : undefined}
      >
        {resolved.status === "ready" && resolved.src ? (
          <button
            type="button"
            onClick={onOpenLightbox}
            aria-label={`Inspect ${title}`}
            className="block h-full w-full cursor-zoom-in text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-inset"
          >
            <img
              src={resolved.src}
              alt={item.alt === fileName ? title : item.alt || title}
              onError={resolved.failed}
              loading="lazy"
              decoding="async"
              onLoad={(event) => {
                const img = event.currentTarget
                if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                  setDimensions({
                    width: img.naturalWidth,
                    height: img.naturalHeight,
                  })
                }
              }}
              className={cn(
                "block transition-transform duration-200 motion-reduce:transition-none",
                gridMode
                  ? "h-full w-full object-cover motion-safe:group-hover/img:scale-[1.015]"
                  : compact
                    ? "max-h-[220px] max-w-full object-contain"
                    : "max-h-[380px] max-w-full object-contain"
              )}
            />
          </button>
        ) : resolved.status === "loading" ? (
          <div
            className={cn(
              "flex animate-pulse items-center justify-center bg-muted/30 text-muted-foreground motion-reduce:animate-none",
              gridMode
                ? "h-full w-full"
                : compact
                  ? "h-[140px] w-[220px]"
                  : "h-[200px] w-[300px]"
            )}
          >
            <ImageIcon className="size-5 opacity-50" />
          </div>
        ) : (
          <div className={gridMode ? "grid h-full" : "w-64 max-w-full"}>
            <ImageUnavailable retry={resolved.retry} />
          </div>
        )}

        {/* Top-right floating action pill */}
        {resolved.status === "ready" && resolved.src && (
          <div className="pointer-events-auto absolute top-2 right-2 flex items-center gap-0.5 rounded-lg border border-border/60 bg-background/85 p-0.5 shadow-sm backdrop-blur-md transition-opacity duration-150 group-hover/img:opacity-100 focus-within:opacity-100 sm:opacity-0">
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation()
                onOpenLightbox()
              }}
              title="Zoom image"
              aria-label={`Zoom ${title}`}
              className="flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors transition-transform hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none active:scale-[0.96]"
            >
              <Maximize2Icon className="size-3.5" />
            </button>
            {item.path && (
              <button
                type="button"
                onClick={handleOpenEditor}
                title={`Open ${item.path} in editor`}
                aria-label={`Open ${title} in editor`}
                className="flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors transition-transform hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none active:scale-[0.96]"
              >
                <ExternalLinkIcon className="size-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={handleCopy}
              title={copied ? "Copied" : "Copy image"}
              aria-label={`Copy ${title}`}
              className="flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors transition-transform hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none active:scale-[0.96]"
            >
              {copied ? (
                <CheckIcon className="size-3.5 text-success" />
              ) : (
                <CopyIcon className="size-3.5" />
              )}
            </button>
            <button
              type="button"
              onClick={handleDownload}
              title={`Download ${title}`}
              aria-label={`Download ${title}`}
              className="flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors transition-transform hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none active:scale-[0.96]"
            >
              <DownloadIcon className="size-3.5" />
            </button>
          </div>
        )}
      </div>

      <div className="image-caption">
        {item.role === "generated" ? (
          <SparklesIcon
            className="size-3.5 shrink-0 text-primary"
            aria-hidden="true"
          />
        ) : (
          <ImageIcon className="size-3.5 shrink-0" aria-hidden="true" />
        )}
        <span
          className="min-w-0 flex-1 truncate font-medium text-foreground"
          title={item.path || title}
        >
          {automatic ? badge : title}
        </span>
        {!automatic && badge && (
          <span className="image-caption-role">{badge}</span>
        )}
        {resolved.status === "ready" && (
          <>
            {automatic && format && (
              <span className="image-caption-format">{format}</span>
            )}
            {dimensions && (
              <span>
                {dimensions.width} × {dimensions.height}
              </span>
            )}
            {sizeLabel && <span>{sizeLabel}</span>}
          </>
        )}
      </div>
    </div>
  )
})

export function ChatImageLightbox({
  images,
  activeIndex,
  onSelectIndex,
  onClose,
  workspaceRoot,
}: {
  images: readonly ChatImageItem[]
  activeIndex: number | null
  onSelectIndex: (index: number) => void
  onClose: () => void
  workspaceRoot?: string | null
}) {
  const isOpen =
    activeIndex !== null && activeIndex >= 0 && activeIndex < images.length
  const activeItem = isOpen ? images[activeIndex]! : null
  const [zoom, setZoom] = useState(1)
  const [copied, setCopied] = useState(false)
  const [dimensions, setDimensions] = useState<{
    width: number
    height: number
  } | null>(null)

  const resolved = useResolvedChatImage(activeItem ?? {}, workspaceRoot)

  useEffect(() => {
    setZoom(1)
    setDimensions(null)
    setCopied(false)
  }, [activeIndex])

  useEffect(() => {
    if (!isOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "ArrowLeft" && images.length > 1) {
        event.preventDefault()
        onSelectIndex((activeIndex! - 1 + images.length) % images.length)
      } else if (event.key === "ArrowRight" && images.length > 1) {
        event.preventDefault()
        onSelectIndex((activeIndex! + 1) % images.length)
      } else if (event.key === "+" || event.key === "=") {
        event.preventDefault()
        setZoom((z) => Math.min(4, Math.round((z + 0.25) * 100) / 100))
      } else if (event.key === "-") {
        event.preventDefault()
        setZoom((z) => Math.max(0.25, Math.round((z - 0.25) * 100) / 100))
      } else if (event.key === "0") {
        event.preventDefault()
        setZoom(1)
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [activeIndex, images.length, isOpen, onSelectIndex])

  if (!activeItem) return null

  const fileName = imageFileName(activeItem.path ?? activeItem.url)
  const sizeLabel = formatImageByteSize(resolved.bytes ?? activeItem.bytes)
  const resolvedDisk = activeItem.path
    ? resolveDiskPath(activeItem.path, workspaceRoot)
    : ""

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        showCloseButton
        className="flex h-[90vh] w-[94vw] max-w-[1400px] flex-col gap-0 overflow-hidden rounded-2xl border border-border/60 bg-sidebar p-0 sm:max-w-[1400px]"
      >
        {/* Top bar */}
        <div className="flex shrink-0 items-center gap-3 border-b border-border/50 px-4 py-2.5 pr-12">
          <DialogTitle className="min-w-0 truncate font-mono text-xs font-medium text-foreground">
            {imageTitle(activeItem)}
          </DialogTitle>
          {images.length > 1 && (
            <span className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-[10.5px] text-muted-foreground tabular-nums">
              {(activeIndex ?? 0) + 1} / {images.length}
            </span>
          )}
          <div className="flex shrink-0 items-center gap-2 text-[11px] text-muted-foreground tabular-nums">
            {dimensions && (
              <span>
                {dimensions.width}×{dimensions.height}
              </span>
            )}
            {sizeLabel && <span>{sizeLabel}</span>}
          </div>
          <div className="flex-1" />
          <div className="flex items-center gap-1 rounded-lg border border-border/50 bg-background/60 p-0.5">
            <button
              type="button"
              onClick={() =>
                setZoom((z) =>
                  Math.max(0.25, Math.round((z - 0.25) * 100) / 100)
                )
              }
              title="Zoom out (-)"
              aria-label="Zoom out"
              className="flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              <ZoomOutIcon className="size-3.5" />
            </button>
            <span className="min-w-[44px] text-center font-mono text-[10.5px] text-foreground tabular-nums">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() =>
                setZoom((z) => Math.min(4, Math.round((z + 0.25) * 100) / 100))
              }
              title="Zoom in (+)"
              aria-label="Zoom in"
              className="flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              <ZoomInIcon className="size-3.5" />
            </button>
            {zoom !== 1 && (
              <button
                type="button"
                onClick={() => setZoom(1)}
                title="Reset zoom (0)"
                aria-label="Reset zoom"
                className="flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
              >
                <RotateCcwIcon className="size-3" />
              </button>
            )}
          </div>
          {activeItem.path && (
            <button
              type="button"
              onClick={() => {
                onClose()
                void openSourceTarget(
                  { kind: "file", filePath: activeItem.path! },
                  { workspacePath: workspaceRoot }
                )
              }}
              className="inline-flex h-7 items-center gap-1.5 rounded-md border border-border/50 bg-background/60 px-2.5 text-[11px] font-medium text-foreground transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              <ExternalLinkIcon className="size-3.5" />
              Open
            </button>
          )}
          <button
            type="button"
            onClick={async () => {
              const ok = await copyImageOrPath(
                resolved.src,
                resolvedDisk || activeItem.url
              )
              if (!ok) return
              setCopied(true)
              window.setTimeout(() => setCopied(false), 1800)
            }}
            className="inline-flex h-7 items-center gap-1.5 rounded-md border border-border/50 bg-background/60 px-2.5 text-[11px] font-medium text-foreground transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            {copied ? (
              <CheckIcon className="size-3.5 text-success" />
            ) : (
              <CopyIcon className="size-3.5" />
            )}
            {copied ? "Copied" : "Copy"}
          </button>
          {resolved.src && (
            <button
              type="button"
              onClick={() => triggerImageDownload(resolved.src!, fileName)}
              className="inline-flex h-7 items-center gap-1.5 rounded-md border border-border/50 bg-background/60 px-2.5 text-[11px] font-medium text-foreground transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              <DownloadIcon className="size-3.5" />
              Save
            </button>
          )}
        </div>

        {/* Viewport */}
        <div
          className="relative flex min-h-0 flex-1 items-center justify-center overflow-auto bg-background/70 p-6"
          style={CHECKERBOARD_STYLE}
        >
          {images.length > 1 && (
            <>
              <button
                type="button"
                onClick={() =>
                  onSelectIndex(
                    (activeIndex! - 1 + images.length) % images.length
                  )
                }
                aria-label="Previous image"
                className="absolute left-4 z-10 flex size-9 items-center justify-center rounded-full border border-border/60 bg-background/85 text-foreground shadow-md backdrop-blur-md transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
              >
                <ChevronLeftIcon className="size-4" />
              </button>
              <button
                type="button"
                onClick={() =>
                  onSelectIndex((activeIndex! + 1) % images.length)
                }
                aria-label="Next image"
                className="absolute right-4 z-10 flex size-9 items-center justify-center rounded-full border border-border/60 bg-background/85 text-foreground shadow-md backdrop-blur-md transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
              >
                <ChevronRightIcon className="size-4" />
              </button>
            </>
          )}

          {resolved.status === "ready" && resolved.src ? (
            <img
              src={resolved.src}
              alt={activeItem.alt || fileName}
              onError={resolved.failed}
              onLoad={(event) => {
                const img = event.currentTarget
                if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                  setDimensions({
                    width: img.naturalWidth,
                    height: img.naturalHeight,
                  })
                }
              }}
              style={
                zoom === 1
                  ? undefined
                  : {
                      transform: `scale(${zoom})`,
                      transformOrigin: "center center",
                    }
              }
              className="max-h-full max-w-full rounded-lg object-contain shadow-lg ring-1 ring-black/10 transition-transform duration-150 motion-reduce:transition-none dark:ring-white/10"
            />
          ) : resolved.status === "loading" ? (
            <span className="text-xs text-muted-foreground" role="status">
              Loading image…
            </span>
          ) : (
            <ImageUnavailable retry={resolved.retry} />
          )}
        </div>

        {/* Prompt / path footer */}
        {(activeItem.prompt || activeItem.path) && (
          <div className="flex shrink-0 flex-col gap-0.5 border-t border-border/50 bg-sidebar px-4 py-2.5 text-xs">
            {activeItem.prompt && (
              <p className="line-clamp-2 text-foreground/90">
                {activeItem.prompt}
              </p>
            )}
            {activeItem.path && (
              <span className="truncate font-mono text-[10.5px] text-muted-foreground">
                {activeItem.path}
              </span>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

export const ChatImageGallery = memo(function ChatImageGallery({
  images,
  workspaceRoot,
  variant = "default",
  compact: compactProp,
  className,
}: {
  images: readonly ChatImageItem[]
  workspaceRoot?: string | null
  variant?: "default" | "compact"
  compact?: boolean
  className?: string
}) {
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null)
  const previewable = useMemo(
    () => images.filter((item) => !item.generating),
    [images]
  )

  if (images.length === 0) return null

  const compact = compactProp ?? variant === "compact"
  const gridMode = images.length > 1

  return (
    <>
      <div
        data-slot="chat-image-gallery"
        className={cn(
          "not-prose",
          gridMode
            ? cn(
                "grid gap-2.5",
                images.length === 2
                  ? compact
                    ? "max-w-[440px]"
                    : "max-w-[560px]"
                  : compact
                    ? "max-w-[520px]"
                    : "max-w-[680px]"
              )
            : "flex flex-col gap-2",
          compact ? "my-1.5" : "my-2.5",
          className
        )}
      >
        {images.map((item) => {
          const previewIndex = previewable.indexOf(item)
          return (
            <ChatImageTile
              key={item.id}
              item={item}
              workspaceRoot={workspaceRoot}
              compact={compact}
              gridMode={gridMode}
              onOpenLightbox={() => {
                if (previewIndex >= 0) setLightboxIndex(previewIndex)
              }}
            />
          )
        })}
      </div>

      {previewable.length > 0 && (
        <ChatImageLightbox
          images={previewable}
          activeIndex={lightboxIndex}
          onSelectIndex={setLightboxIndex}
          onClose={() => setLightboxIndex(null)}
          workspaceRoot={workspaceRoot}
        />
      )}
    </>
  )
})

/**
 * Custom Streamdown `<img>` renderer. Uses `<span>` elements styled as blocks
 * so it stays valid inside Markdown `<p>` wrappers while providing the exact
 * same local-file loading, checkerboard backdrop, metadata bar, and lightbox
 * zoom as tool-call image galleries.
 */
export const ChatMarkdownImage = memo(function ChatMarkdownImage({
  src,
  alt,
  workspaceRoot,
  className,
}: {
  src?: string
  alt?: string
  workspaceRoot?: string | null
  className?: string
}) {
  const [lightboxOpen, setLightboxOpen] = useState(false)
  const [dimensions, setDimensions] = useState<{
    width: number
    height: number
  } | null>(null)
  const [copied, setCopied] = useState(false)

  const item = useMemo<ChatImageItem | null>(() => {
    if (!src) return null
    const localPath = localImagePath(src)
    if (localPath) {
      const normalized = normalizeImagePath(localPath)
      return {
        id: `md:${normalized}`,
        path: normalized,
        mimeType: imageMimeTypeForPath(normalized),
        alt: alt || imageFileName(normalized),
        role: "viewed",
      }
    }
    const inlineData = inlineDataImageUrl(src)
    if (inlineData) {
      return {
        id: `md:data:${src}`,
        url: inlineData,
        alt: alt || "Generated image",
        role: "generated",
      }
    }
    return {
      id: `md:url:${src}`,
      url: src,
      alt: alt || imageFileName(src),
      role: "viewed",
    }
  }, [alt, src])

  const resolved = useResolvedChatImage(item ?? {}, workspaceRoot)

  if (!item) return null

  const fileName = imageFileName(item.path ?? item.url)
  const sizeLabel = formatImageByteSize(resolved.bytes)
  const resolvedDisk = item.path
    ? resolveDiskPath(item.path, workspaceRoot)
    : ""

  return (
    <>
      <span
        data-slot="chat-markdown-image"
        className={cn(
          "group/img relative my-2.5 inline-flex max-w-[min(100%,460px)] flex-col overflow-hidden rounded-xl border border-border/60 bg-card/60 align-top ring-1 ring-black/10 dark:ring-white/10",
          className
        )}
      >
        <span
          className="relative block overflow-hidden bg-muted/20"
          style={CHECKERBOARD_STYLE}
        >
          {resolved.status === "ready" && resolved.src ? (
            <button
              type="button"
              onClick={() => setLightboxOpen(true)}
              aria-label={`Inspect ${alt || fileName}`}
              className="block w-full cursor-zoom-in text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-inset"
            >
              <img
                src={resolved.src}
                alt={alt || fileName}
                loading="lazy"
                decoding="async"
                onError={resolved.failed}
                onLoad={(event) => {
                  const img = event.currentTarget
                  if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                    setDimensions({
                      width: img.naturalWidth,
                      height: img.naturalHeight,
                    })
                  }
                }}
                className="block max-h-[380px] max-w-full object-contain"
              />
            </button>
          ) : resolved.status === "loading" ? (
            <span className="flex h-[180px] w-[280px] animate-pulse items-center justify-center bg-muted/30 text-muted-foreground motion-reduce:animate-none">
              <ImageIcon className="size-5 opacity-50" />
            </span>
          ) : (
            <ImageUnavailable retry={resolved.retry} alt={alt || fileName} />
          )}

          {resolved.status === "ready" && resolved.src && (
            <span className="pointer-events-auto absolute top-2 right-2 flex items-center gap-0.5 rounded-lg border border-border/60 bg-background/85 p-0.5 shadow-sm backdrop-blur-md transition-opacity duration-150 group-hover/img:opacity-100 focus-within:opacity-100 sm:opacity-0">
              <button
                type="button"
                onClick={() => setLightboxOpen(true)}
                title="Zoom image"
                aria-label={`Zoom ${fileName}`}
                className="flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors transition-transform hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none active:scale-[0.96]"
              >
                <Maximize2Icon className="size-3.5" />
              </button>
              {item.path && (
                <button
                  type="button"
                  onClick={() => {
                    void openSourceTarget(
                      { kind: "file", filePath: item.path! },
                      { workspacePath: workspaceRoot }
                    )
                  }}
                  title={`Open ${item.path} in editor`}
                  aria-label={`Open ${fileName} in editor`}
                  className="flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors transition-transform hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none active:scale-[0.96]"
                >
                  <ExternalLinkIcon className="size-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={async () => {
                  const ok = await copyImageOrPath(
                    resolved.src,
                    resolvedDisk || item.url
                  )
                  if (!ok) return
                  setCopied(true)
                  window.setTimeout(() => setCopied(false), 1800)
                }}
                title={copied ? "Copied" : "Copy image"}
                aria-label={`Copy ${fileName}`}
                className="flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors transition-transform hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none active:scale-[0.96]"
              >
                {copied ? (
                  <CheckIcon className="size-3.5 text-success" />
                ) : (
                  <CopyIcon className="size-3.5" />
                )}
              </button>
              <button
                type="button"
                onClick={() => triggerImageDownload(resolved.src!, fileName)}
                title={`Download ${fileName}`}
                aria-label={`Download ${fileName}`}
                className="flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors transition-transform hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none active:scale-[0.96]"
              >
                <DownloadIcon className="size-3.5" />
              </button>
            </span>
          )}
        </span>

        <span className="flex min-w-0 items-center justify-between gap-2 border-t border-border/40 bg-card/80 px-2.5 py-1 text-[10.5px]">
          <span
            className="truncate font-mono text-[10.5px] text-foreground/85"
            title={item.path ?? item.url}
          >
            {alt && alt !== "Image" && alt !== "Generated image"
              ? alt
              : fileName}
          </span>
          {(dimensions || sizeLabel) && (
            <span className="flex shrink-0 items-center gap-1.5 text-[10px] text-muted-foreground tabular-nums">
              {dimensions && (
                <span>
                  {dimensions.width}×{dimensions.height}
                </span>
              )}
              {dimensions && sizeLabel && <span aria-hidden="true">·</span>}
              {sizeLabel && <span>{sizeLabel}</span>}
            </span>
          )}
        </span>
      </span>

      {lightboxOpen && (
        <ChatImageLightbox
          images={[item]}
          activeIndex={0}
          onSelectIndex={() => {}}
          onClose={() => setLightboxOpen(false)}
          workspaceRoot={workspaceRoot}
        />
      )}
    </>
  )
})
