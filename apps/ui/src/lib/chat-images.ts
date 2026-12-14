/**
 * Pure extraction helpers for images produced, edited, or inspected by agent
 * tool calls across Codex CLI, Claude CLI, and Antigravity (`agy` ACP).
 */

export type ChatImageRole = "generated" | "edited" | "viewed" | "attached"

export interface ChatImageItem {
  readonly id: string
  /** Local file path (absolute or workspace-relative) when backed by disk. */
  readonly path?: string
  /** Direct URL (`https://` or `data:image/...`) when not backed by local disk. */
  readonly url?: string
  readonly mimeType?: string
  readonly bytes?: number
  readonly prompt?: string
  readonly alt?: string
  readonly role: ChatImageRole
  readonly toolId?: string
  readonly toolName?: string
  /** True while an image-generation tool call is still running. */
  readonly generating?: boolean
  readonly startedAtMs?: number | null
}

export interface ChatImageToolLike {
  readonly id?: string
  readonly name?: string
  readonly title?: string
  readonly kind?: string
  readonly input?: unknown
  readonly output?: unknown
  readonly state?: string
  readonly error?: string
  readonly startedAt?: string
}

const IMAGE_EXT_PATTERN = /\.(png|jpe?g|webp|gif|avif|bmp|svg|ico)(?:[?#].*)?$/i

const RASTER_DATA_URL_PATTERN =
  /^data:image\/(png|jpe?g|webp|gif|avif|bmp);base64,[A-Za-z0-9+/=\s]+$/i

const IMAGE_PATH_IN_TEXT_PATTERN =
  /(?:file:\/\/\/(?:[A-Za-z]:\/)?[^\s"'`<>()]+|[A-Za-z]:[\\/][^\s"'`<>()]+\.(?:png|jpe?g|webp|gif|avif|bmp)|\/(?:Users|home|tmp|var|opt|mnt|Volumes|private)\/[^\s"'`<>()]+\.(?:png|jpe?g|webp|gif|avif|bmp))/gi

const RELATIVE_SAVED_IMAGE_PATTERN =
  /(?:SAVED:|saved(?:\s+to)?|wrote(?:\s+to)?|output(?:\s+path)?|file(?:\s+path)?)\s*[:=]?\s*[`"'<]?([^\s"'`<>()[\]]+\.(?:png|jpe?g|webp|gif|avif|bmp))[`"'<>]?/gi

const MARKDOWN_IMAGE_PATTERN =
  /!\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g

export function isImageFilePath(value: string | null | undefined): boolean {
  if (!value) return false
  const cleaned = normalizeImagePath(value)
  if (!cleaned) return false
  return IMAGE_EXT_PATTERN.test(cleaned)
}

export function isSafeRasterDataUrl(value: string | null | undefined): boolean {
  if (!value) return false
  return RASTER_DATA_URL_PATTERN.test(value.trim())
}

export function isHttpImageUrl(value: string | null | undefined): boolean {
  if (!value) return false
  return /^https?:\/\//i.test(value.trim())
}

export function imageMimeTypeForPath(filePath: string): string {
  const lower = filePath.toLowerCase().split(/[?#]/, 1)[0] ?? ""
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg"
  if (lower.endsWith(".webp")) return "image/webp"
  if (lower.endsWith(".gif")) return "image/gif"
  if (lower.endsWith(".avif")) return "image/avif"
  if (lower.endsWith(".bmp")) return "image/bmp"
  if (lower.endsWith(".svg")) return "image/svg+xml"
  if (lower.endsWith(".ico")) return "image/x-icon"
  return "image/png"
}

export function normalizeImagePath(raw: string): string {
  let value = raw.trim()
  if (!value) return ""
  if (
    (value.startsWith("<") && value.endsWith(">")) ||
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'")) ||
    (value.startsWith("`") && value.endsWith("`"))
  ) {
    value = value.slice(1, -1).trim()
  }
  if (/^file:\/\//i.test(value)) {
    value = value.replace(/^file:\/\//i, "")
    // file:///C:/foo -> C:/foo ; file:///home/foo -> /home/foo
    if (/^\/[A-Za-z]:[\\/]/.test(value)) {
      value = value.slice(1)
    }
    try {
      value = decodeURIComponent(value)
    } catch {
      // Keep original path if percent encoding is malformed.
    }
  }
  return value.replace(/\\/g, "/").replace(/[.,;:!?]+$/, "")
}

export function imageFileName(pathOrUrl: string | undefined): string {
  if (!pathOrUrl) return "image"
  if (pathOrUrl.startsWith("data:")) return "generated-image.png"
  const clean = normalizeImagePath(pathOrUrl).split(/[?#]/, 1)[0] ?? ""
  const parts = clean.split("/").filter(Boolean)
  return parts[parts.length - 1] || "image"
}

export function formatImageByteSize(bytes: number | undefined): string | null {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) {
    return null
  }
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024)
    return `${(bytes / 1024).toFixed(bytes < 10_240 ? 1 : 0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function readString(
  record: Record<string, unknown> | null,
  keys: readonly string[]
): string | undefined {
  if (!record) return undefined
  for (const key of keys) {
    const val = record[key]
    if (typeof val === "string" && val.trim()) return val.trim()
  }
  return undefined
}

function readNumber(
  record: Record<string, unknown> | null,
  keys: readonly string[]
): number | undefined {
  if (!record) return undefined
  for (const key of keys) {
    const val = record[key]
    if (typeof val === "number" && Number.isFinite(val) && val > 0) return val
  }
  return undefined
}

function tryParseJsonObject(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "string") return null
  const trimmed = value.trim()
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) return null
  try {
    return asRecord(JSON.parse(trimmed))
  } catch {
    return null
  }
}

export function isImageGenerationToolName(
  toolName: string | undefined,
  input?: unknown
): boolean {
  const lower = (toolName ?? "").toLowerCase()
  if (
    lower === "image_generation" ||
    lower === "imagegeneration" ||
    lower === "generate_image" ||
    lower === "create_image" ||
    lower === "edit_image" ||
    lower === "render_image" ||
    lower === "image-generator" ||
    lower.includes("generate_image") ||
    lower.includes("image_generation") ||
    lower.includes("image-generator")
  ) {
    return true
  }
  // Subagent invocation targeting Antigravity/Claude image-generator.
  if (
    lower === "invoke_subagent" ||
    lower === "agent" ||
    lower === "task" ||
    lower === "collab_agent"
  ) {
    const inp = asRecord(input)
    const target = (
      readString(inp, [
        "TypeName",
        "typeName",
        "type_name",
        "subagent_type",
        "subagentType",
        "agent",
        "role",
        "Role",
      ]) ?? ""
    ).toLowerCase()
    if (target.includes("image-generator") || target.includes("image_gen")) {
      return true
    }
  }
  return false
}

function isImageViewToolName(toolName: string | undefined): boolean {
  const lower = (toolName ?? "").toLowerCase()
  return (
    lower === "view_image" ||
    lower === "image_view" ||
    lower === "imageview" ||
    lower === "viewimage" ||
    lower === "local_image"
  )
}

function inferImageRole(
  toolName: string | undefined,
  input?: unknown
): ChatImageRole {
  if (isImageGenerationToolName(toolName, input)) return "generated"
  const lower = (toolName ?? "").toLowerCase()
  if (
    lower.includes("write") ||
    lower.includes("edit") ||
    lower.includes("patch") ||
    lower.includes("replace")
  ) {
    return "edited"
  }
  return "viewed"
}

function canonicalImageKey(
  item: { path?: string; url?: string },
  workspaceRoot?: string | null
): string | null {
  if (item.path) {
    const normalized = normalizeImagePath(item.path)
    if (!normalized) return null
    const isAbsolute =
      normalized.startsWith("/") || /^[A-Za-z]:\//.test(normalized)
    if (!isAbsolute && workspaceRoot?.trim()) {
      const root = workspaceRoot.trim().replace(/\\/g, "/").replace(/\/+$/, "")
      const cleanRel = normalized.replace(/^\.\/+/, "").replace(/^\/+/, "")
      return `path:${`${root}/${cleanRel}`.toLowerCase()}`
    }
    return `path:${normalized.toLowerCase()}`
  }
  if (item.url) return `url:${item.url.trim()}`
  return null
}

function dedupeKey(
  item: { path?: string; url?: string },
  workspaceRoot?: string | null
): string | null {
  return canonicalImageKey(item, workspaceRoot)
}

function extractPathsFromText(text: string): string[] {
  const found: string[] = []
  const seen = new Set<string>()
  const push = (candidate: string) => {
    const normalized = normalizeImagePath(candidate)
    if (!normalized || !isImageFilePath(normalized)) return
    const key = normalized.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    found.push(normalized)
  }

  for (const match of text.matchAll(IMAGE_PATH_IN_TEXT_PATTERN)) {
    if (match[0]) push(match[0])
  }
  for (const match of text.matchAll(RELATIVE_SAVED_IMAGE_PATTERN)) {
    if (match[1]) push(match[1])
  }
  return found
}

function collectStructuredImages(
  source: unknown,
  role: ChatImageRole,
  meta: {
    toolId?: string
    toolName?: string
    prompt?: string
  },
  out: ChatImageItem[]
): void {
  const record = asRecord(source) ?? tryParseJsonObject(source)
  if (!record) return

  const prompt =
    readString(record, ["revisedPrompt", "revised_prompt", "prompt"]) ??
    meta.prompt

  // 1. Explicit `images[]` array (Codex image_generation, Claude MCP image blocks, ACP images).
  if (Array.isArray(record.images)) {
    const start = out.length
    for (let i = 0; i < record.images.length; i += 1) {
      const entry = asRecord(record.images[i])
      if (!entry) continue
      const imgPath = readString(entry, [
        "path",
        "absolutePath",
        "absolute_path",
        "savedPath",
        "saved_path",
        "relativePath",
        "relative_path",
        "filePath",
        "file_path",
      ])
      const imgUrl = readString(entry, ["dataUrl", "data_url", "url", "uri"])
      const imgPrompt =
        readString(entry, ["prompt", "revisedPrompt", "alt"]) ?? prompt
      const mimeType = readString(entry, ["mimeType", "mime_type", "mediaType"])
      const bytes =
        readNumber(entry, ["bytes", "byteLength", "size"]) ??
        (record.images.length === 1
          ? readNumber(record, ["bytes", "byteLength", "size"])
          : undefined)
      if (imgPath) {
        const normalized = normalizeImagePath(imgPath)
        out.push({
          id: `${meta.toolId ?? "img"}:${i}:${normalized}`,
          path: normalized,
          mimeType: mimeType ?? imageMimeTypeForPath(normalized),
          bytes,
          prompt: imgPrompt,
          alt: imgPrompt ?? imageFileName(normalized),
          role,
          toolId: meta.toolId,
          toolName: meta.toolName,
        })
      } else if (
        imgUrl &&
        (isSafeRasterDataUrl(imgUrl) || isHttpImageUrl(imgUrl))
      ) {
        out.push({
          id: `${meta.toolId ?? "img"}:${i}:url`,
          url: imgUrl,
          mimeType,
          bytes,
          prompt: imgPrompt,
          alt: imgPrompt ?? "Generated image",
          role,
          toolId: meta.toolId,
          toolName: meta.toolName,
        })
      }
    }
    // Codex keeps the original CLI savedPath alongside the app-owned copy
    // in images[]. They describe the same result, including in old chats.
    // Only fall back to the single-image fields if the list yielded nothing.
    if (out.length > start && /^image_?generation$/i.test(meta.toolName ?? ""))
      return
  }

  // 2. ACP / MCP `content[]` blocks containing image entries.
  if (Array.isArray(record.content)) {
    for (let i = 0; i < record.content.length; i += 1) {
      const entry = asRecord(record.content[i])
      if (!entry) continue
      const candidate =
        entry.type === "content" ? asRecord(entry.content) : entry
      if (!candidate || candidate.type !== "image") continue
      const imgPath = readString(candidate, ["path", "filePath", "uri"])
      const data = readString(candidate, ["data"])
      const mimeType =
        readString(candidate, ["mimeType", "mime_type", "mediaType"]) ??
        "image/png"
      const bytes = readNumber(candidate, ["bytes", "byteLength"])
      if (imgPath && !isHttpImageUrl(imgPath)) {
        const normalized = normalizeImagePath(imgPath)
        out.push({
          id: `${meta.toolId ?? "img"}:c:${i}:${normalized}`,
          path: normalized,
          mimeType: imageMimeTypeForPath(normalized),
          bytes,
          prompt,
          alt: prompt ?? imageFileName(normalized),
          role,
          toolId: meta.toolId,
          toolName: meta.toolName,
        })
      } else if (imgPath && isHttpImageUrl(imgPath)) {
        out.push({
          id: `${meta.toolId ?? "img"}:c:${i}:url`,
          url: imgPath,
          mimeType,
          bytes,
          prompt,
          alt: prompt ?? "Image",
          role,
          toolId: meta.toolId,
          toolName: meta.toolName,
        })
      } else if (
        data &&
        /^image\/(png|jpe?g|webp|gif|avif|bmp)$/i.test(mimeType)
      ) {
        const dataUrl = data.startsWith("data:")
          ? data
          : `data:${mimeType};base64,${data.replace(/\s+/g, "")}`
        if (isSafeRasterDataUrl(dataUrl)) {
          out.push({
            id: `${meta.toolId ?? "img"}:c:${i}:data`,
            url: dataUrl,
            mimeType,
            bytes,
            prompt,
            alt: prompt ?? "Generated image",
            role,
            toolId: meta.toolId,
            toolName: meta.toolName,
          })
        }
      }
    }
  }

  // 3. Direct single-image result shapes (Claude `generate_image`, Codex `imageGeneration`, `view_image`).
  const directPath = readString(record, [
    "absolutePath",
    "absolute_path",
    "savedPath",
    "saved_path",
    "imagePath",
    "image_path",
    "relativePath",
    "relative_path",
    "path",
    "filePath",
    "file_path",
  ])
  if (directPath && isImageFilePath(directPath)) {
    const normalized = normalizeImagePath(directPath)
    out.push({
      id: `${meta.toolId ?? "img"}:direct:${normalized}`,
      path: normalized,
      mimeType:
        readString(record, ["mimeType", "mime_type", "mediaType"]) ??
        imageMimeTypeForPath(normalized),
      bytes: readNumber(record, ["bytes", "byteLength", "size"]),
      prompt,
      alt: prompt ?? imageFileName(normalized),
      role,
      toolId: meta.toolId,
      toolName: meta.toolName,
    })
  }

  const directDataUrl = readString(record, [
    "imageDataUrl",
    "image_data_url",
    "dataUrl",
    "data_url",
  ])
  if (directDataUrl && isSafeRasterDataUrl(directDataUrl)) {
    out.push({
      id: `${meta.toolId ?? "img"}:direct-data`,
      url: directDataUrl,
      mimeType: readString(record, ["mimeType", "mime_type"]),
      bytes: readNumber(record, ["bytes", "byteLength"]),
      prompt,
      alt: prompt ?? "Generated image",
      role,
      toolId: meta.toolId,
      toolName: meta.toolName,
    })
  }

  // 4. Nested JSON in `record.text` (e.g. Claude MCP `generate_image` returns JSON string inside text block).
  if (typeof record.text === "string" && record.text.trim()) {
    const nested = tryParseJsonObject(record.text)
    if (nested) {
      collectStructuredImages(nested, role, { ...meta, prompt }, out)
    }
  }
}

export function extractImagesFromToolCall(
  tool: ChatImageToolLike,
  workspaceRoot?: string | null,
  options?: { readonly streaming?: boolean }
): ChatImageItem[] {
  const inp = asRecord(tool.input)
  const isImageGen = isImageGenerationToolName(tool.name, tool.input)
  const isImageView = isImageViewToolName(tool.name)
  const role = inferImageRole(tool.name, tool.input)
  const prompt = readString(inp, [
    "prompt",
    "Prompt",
    "revisedPrompt",
    "revised_prompt",
    "description",
    "instruction",
  ])
  const meta = {
    toolId: tool.id,
    toolName: tool.name,
    prompt,
  }

  const collected: ChatImageItem[] = []
  const hasError = Boolean(tool.error) || tool.state === "output-error"
  const isDone =
    tool.output !== undefined || tool.state === "output-available" || hasError

  // Extract from output when available.
  if (tool.output !== undefined && !hasError) {
    collectStructuredImages(tool.output, role, meta, collected)

    // Subagents or CLI tools that return saved file paths in prose (e.g. Antigravity image-generator).
    if (collected.length === 0 && isImageGen) {
      const outputRecord = asRecord(tool.output)
      const textCandidate =
        typeof tool.output === "string"
          ? tool.output
          : readString(outputRecord, ["text", "output", "result", "message"])
      if (textCandidate) {
        for (const extractedPath of extractPathsFromText(textCandidate)) {
          collected.push({
            id:
              canonicalImageKey({ path: extractedPath }, workspaceRoot) ??
              `${tool.id ?? "img"}:text:${extractedPath}`,
            path: extractedPath,
            mimeType: imageMimeTypeForPath(extractedPath),
            prompt,
            alt: prompt ?? imageFileName(extractedPath),
            role: "generated",
            toolId: tool.id,
            toolName: tool.name,
          })
        }
      }
    }
  }

  // Extract from input for file read/write/view tools targeting an image file.
  if (collected.length === 0 && inp && !hasError) {
    const inputPath = readString(inp, [
      "file_path",
      "filePath",
      "path",
      "Path",
      "TargetFile",
      "AbsolutePath",
      "image_path",
      "imagePath",
      "save_path",
      "savedPath",
    ])
    if (
      inputPath &&
      isImageFilePath(inputPath) &&
      (isImageView || isDone || role === "viewed" || role === "edited")
    ) {
      // Only show input path for write/generate once completed (so we don't 404 before file is written).
      if (isDone || role === "viewed") {
        const normalized = normalizeImagePath(inputPath)
        collected.push({
          id:
            canonicalImageKey({ path: normalized }, workspaceRoot) ??
            `${tool.id ?? "img"}:input:${normalized}`,
          path: normalized,
          mimeType: imageMimeTypeForPath(normalized),
          prompt,
          alt: prompt ?? imageFileName(normalized),
          role,
          toolId: tool.id,
          toolName: tool.name,
        })
      }
    }
  }

  // Generating placeholder card while an image-generation tool is in flight.
  if (
    collected.length === 0 &&
    isImageGen &&
    !isDone &&
    !hasError &&
    options?.streaming !== false
  ) {
    const targetPath = readString(inp, [
      "save_path",
      "savedPath",
      "path",
      "file_path",
    ])
    const startedAtMs = tool.startedAt ? Date.parse(tool.startedAt) : Number.NaN
    collected.push({
      id: `${tool.id ?? "img"}:generating`,
      path: targetPath ? normalizeImagePath(targetPath) : undefined,
      prompt,
      alt: prompt ?? "Generating image",
      role: "generated",
      toolId: tool.id,
      toolName: tool.name,
      generating: true,
      startedAtMs: Number.isFinite(startedAtMs) ? startedAtMs : null,
    })
  }

  return dedupeChatImages(
    collected.map((item) => {
      if (item.generating) return item
      const canonical = canonicalImageKey(item, workspaceRoot)
      return canonical ? { ...item, id: canonical } : item
    }),
    workspaceRoot
  )
}

function rolePriority(role: ChatImageRole): number {
  switch (role) {
    case "generated":
      return 4
    case "edited":
      return 3
    case "viewed":
      return 2
    case "attached":
      return 1
  }
}

export function dedupeChatImages(
  items: readonly ChatImageItem[],
  workspaceRoot?: string | null
): ChatImageItem[] {
  const byKey = new Map<string, ChatImageItem>()
  const result: ChatImageItem[] = []

  for (const item of items) {
    if (item.generating) {
      result.push(item)
      continue
    }
    const key = dedupeKey(item, workspaceRoot)
    if (!key) continue
    const existing = byKey.get(key)
    if (!existing) {
      byKey.set(key, item)
      result.push(item)
      continue
    }
    // Merge richer metadata into the existing slot.
    const preferredRole =
      rolePriority(item.role) > rolePriority(existing.role)
        ? item.role
        : existing.role
    const merged: ChatImageItem = {
      ...existing,
      role: preferredRole,
      prompt: existing.prompt ?? item.prompt,
      bytes: existing.bytes ?? item.bytes,
      mimeType: existing.mimeType ?? item.mimeType,
      alt: existing.alt ?? item.alt,
    }
    byKey.set(key, merged)
    const idx = result.indexOf(existing)
    if (idx >= 0) result[idx] = merged
  }

  return result
}

export function extractMarkdownImageKeys(
  markdown: string,
  workspaceRoot?: string | null
): Set<string> {
  const keys = new Set<string>()
  if (!markdown || !markdown.includes("![")) return keys
  for (const match of markdown.matchAll(MARKDOWN_IMAGE_PATTERN)) {
    const raw = match[1]?.trim()
    if (!raw) continue
    if (isHttpImageUrl(raw) || isSafeRasterDataUrl(raw)) {
      keys.add(`url:${raw}`)
    } else {
      const normalized = normalizeImagePath(raw)
      const canonical = canonicalImageKey({ path: normalized }, workspaceRoot)
      if (canonical) keys.add(canonical)
      if (normalized) {
        keys.add(`path:${normalized.toLowerCase()}`)
        const leaf = imageFileName(normalized).toLowerCase()
        if (leaf) keys.add(`leaf:${leaf}`)
      }
    }
  }
  return keys
}

export const markdownEmbeddedImageKeys = extractMarkdownImageKeys

export function extractImagesFromTools(
  tools: readonly ChatImageToolLike[],
  workspaceRoot?: string | null,
  options?: {
    readonly streaming?: boolean
    readonly onlyCreatedOrEdited?: boolean
    readonly excludeMarkdownContent?: string
  }
): ChatImageItem[] {
  if (!tools || tools.length === 0) return []
  const all: ChatImageItem[] = []
  for (const tool of tools) {
    const extracted = extractImagesFromToolCall(tool, workspaceRoot, {
      streaming: options?.streaming,
    })
    for (const item of extracted) {
      if (
        options?.onlyCreatedOrEdited &&
        item.role !== "generated" &&
        item.role !== "edited" &&
        !isImageViewToolName(item.toolName)
      ) {
        continue
      }
      all.push(item)
    }
  }
  const deduped = dedupeChatImages(all, workspaceRoot)
  const excludeKeys = options?.excludeMarkdownContent
    ? extractMarkdownImageKeys(options.excludeMarkdownContent, workspaceRoot)
    : null
  if (!excludeKeys || excludeKeys.size === 0) return deduped
  return deduped.filter((item) => {
    if (item.generating) return true
    if (excludeKeys.has(item.id)) return false
    const key = dedupeKey(item, workspaceRoot)
    if (key && excludeKeys.has(key)) return false
    if (item.path) {
      const leaf = imageFileName(item.path).toLowerCase()
      if (leaf && excludeKeys.has(`leaf:${leaf}`)) return false
    }
    return true
  })
}

export function extractImagesFromToolCalls(
  tools: readonly ChatImageToolLike[],
  options?: {
    readonly workspaceRoot?: string | null
    readonly excludeMarkdownContent?: string
  }
): ChatImageItem[] {
  return extractImagesFromTools(tools, options?.workspaceRoot, {
    excludeMarkdownContent: options?.excludeMarkdownContent,
  })
}
