/**
 * Links and images pointing to files on this computer, kept through
 * Streamdown's sanitize and harden steps. Agents link files they wrote as
 * `[name](C:/path/name.png)`, `![alt](C:/path/name.png)`, `file:///…` or a
 * relative path. The sanitizer drops a `C:` or `file:` href/src and harden
 * then prints "[blocked]". This plugin runs first and moves local hrefs into
 * `#bc-file=<encoded>` and local/inline-raster `<img src>` into a `.invalid`
 * sentinel URL that passes sanitize and harden intact; the message renderer
 * reads them back and renders/opens them cleanly.
 */

/** The fragment a local file link travels in. */
export const LOCAL_LINK_PREFIX = "#bc-file="

/**
 * Sentinel HTTPS URL carrying a local image path past Streamdown's sanitize
 * and harden steps (which block non-HTTP `img[src]` values and `#fragment`
 * image URLs). Uses RFC 2606 `.invalid` so it can never resolve over the
 * network even outside our custom `img` renderer.
 */
export const LOCAL_IMAGE_PREFIX = "https://bc-local.invalid/#bc-file="
export const INLINE_DATA_IMAGE_PREFIX = "https://bc-local.invalid/#bc-data="

const RASTER_DATA_IMAGE =
  /^data:image\/(png|jpe?g|webp|gif|avif|bmp);base64,[A-Za-z0-9+/=\s]+$/i
const MAX_INLINE_DATA_IMAGES = 128
const inlineDataImages = new Map<string, string>()
let inlineDataImageSeq = 0

function registerInlineDataImage(dataUrl: string): string {
  const id = `img-${++inlineDataImageSeq}`
  inlineDataImages.set(id, dataUrl)
  if (inlineDataImages.size > MAX_INLINE_DATA_IMAGES) {
    const oldest = inlineDataImages.keys().next().value
    if (oldest) inlineDataImages.delete(oldest)
  }
  return `${INLINE_DATA_IMAGE_PREFIX}${id}`
}

/** The local file path a rewritten `<img src>` carries, or null otherwise. */
export function localImagePath(src: string | undefined): string | null {
  if (!src?.startsWith(LOCAL_IMAGE_PREFIX)) return null
  try {
    return decodeURIComponent(src.slice(LOCAL_IMAGE_PREFIX.length)) || null
  } catch {
    return null
  }
}

/** The inline raster `data:image/...` URL a rewritten `<img src>` carries. */
export function inlineDataImageUrl(src: string | undefined): string | null {
  if (!src?.startsWith(INLINE_DATA_IMAGE_PREFIX)) return null
  const id = src.slice(INLINE_DATA_IMAGE_PREFIX.length)
  return inlineDataImages.get(id) ?? null
}

const SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/
const DRIVE_PATH = /^[A-Za-z]:[\\/]/
/** `app.ts:12`: a file name with a line, not a URL scheme. */
const FILE_WITH_LINE = /^[^/\\:]+\.[A-Za-z0-9]+:\d+/

/**
 * Whether an href names a file on this computer: a drive or absolute path,
 * a `file:` URL or a relative path. Web addresses, `mailto:` and other
 * schemes, protocol-relative URLs and in-page anchors are not.
 */
export function isLocalFileHref(href: string): boolean {
  const value = href.trim()
  if (!value || value.startsWith("#") || value.startsWith("//")) return false
  if (DRIVE_PATH.test(value) || /^file:/i.test(value)) return true
  if (SCHEME.test(value)) return FILE_WITH_LINE.test(value)
  // A bare host typed without a scheme is a web address, not a file.
  return !/^www\./i.test(value)
}

/** The path a rewritten link carries, or null for any other href. */
export function localLinkPath(href: string | undefined): string | null {
  if (!href?.startsWith(LOCAL_LINK_PREFIX)) return null
  try {
    return decodeURIComponent(href.slice(LOCAL_LINK_PREFIX.length)) || null
  } catch {
    return null
  }
}

interface HastNode {
  type: string
  tagName?: string
  properties?: Record<string, unknown>
  children?: HastNode[]
}

function rewrite(node: HastNode) {
  if (node.type === "element" && node.tagName === "a") {
    const href = node.properties?.href
    if (typeof href === "string" && isLocalFileHref(href)) {
      node.properties!.href = `${LOCAL_LINK_PREFIX}${encodeURIComponent(href.trim())}`
    }
  } else if (node.type === "element" && node.tagName === "img") {
    const src = node.properties?.src
    if (typeof src === "string") {
      const trimmed = src.trim()
      if (isLocalFileHref(trimmed)) {
        node.properties!.src = `${LOCAL_IMAGE_PREFIX}${encodeURIComponent(trimmed)}`
      } else if (RASTER_DATA_IMAGE.test(trimmed)) {
        node.properties!.src = registerInlineDataImage(trimmed)
      }
    }
  }
  for (const child of node.children ?? []) rewrite(child)
}

/** The rehype plugin; it must run before Streamdown's sanitize and harden. */
export function rehypeLocalLinks() {
  return (tree: object) => {
    rewrite(tree as HastNode)
  }
}
