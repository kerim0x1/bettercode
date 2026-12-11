import { createHash, randomUUID } from "node:crypto"
import fsSync from "node:fs"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"

/**
 * Storage and read-authorization helpers for chat-generated and agent-produced
 * images.
 *
 * Inline base64 images from provider tool results (Codex `imageGeneration`,
 * Claude MCP `image` blocks, ACP `image` content blocks) are persisted once
 * under `<dataDir>/chat-images/<hash>.<ext>` instead of flowing raw base64
 * through the 64 KiB tool-output cap or bloating SQLite rows.
 */

export const CHAT_IMAGE_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".avif",
  ".bmp",
])

const MAX_INLINE_IMAGE_BYTES = 25 * 1024 * 1024
const MAX_INLINE_BASE64_CHARS = Math.ceil((MAX_INLINE_IMAGE_BYTES * 4) / 3) + 64
const DATA_IMAGE_URI_PATTERN =
  /^data:(image\/[a-z0-9.+-]+)(?:;[^;,]+)*;base64,([\s\S]+)$/i

export interface SavedChatImage {
  readonly path: string
  readonly mimeType: string
  readonly bytes: number
}

let configuredDataDir: string | null = null

export function setChatImagesBaseDir(dataDir: string | null | undefined): void {
  const trimmed = dataDir?.trim()
  configuredDataDir = trimmed ? path.resolve(trimmed) : null
}

export function resolveChatImagesDir(dataDir?: string | null): string {
  const base =
    dataDir?.trim() ||
    configuredDataDir ||
    process.env.BETTERC0DE_DATA_DIR?.trim()
  if (base) {
    return path.join(path.resolve(base), "chat-images")
  }
  return path.join(os.tmpdir(), "betterc0de-chat-images")
}

export function isAllowedChatImageExtension(filePath: string): boolean {
  const ext = path.extname(filePath.trim()).toLowerCase()
  return CHAT_IMAGE_EXTENSIONS.has(ext)
}

function sniffRasterImageFormat(
  buffer: Buffer
): { ext: string; mimeType: string } | null {
  if (buffer.length < 4) return null
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { ext: ".png", mimeType: "image/png" }
  }
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { ext: ".jpg", mimeType: "image/jpeg" }
  }
  // GIF: GIF87a / GIF89a
  if (
    buffer.length >= 6 &&
    buffer[0] === 0x47 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x38
  ) {
    return { ext: ".gif", mimeType: "image/gif" }
  }
  // WEBP: RIFF....WEBP
  if (
    buffer.length >= 12 &&
    buffer.toString("ascii", 0, 4) === "RIFF" &&
    buffer.toString("ascii", 8, 12) === "WEBP"
  ) {
    return { ext: ".webp", mimeType: "image/webp" }
  }
  // BMP: BM
  if (buffer[0] === 0x42 && buffer[1] === 0x4d) {
    return { ext: ".bmp", mimeType: "image/bmp" }
  }
  // AVIF / HEIF ISO BMFF container: ....ftypavif / avis / mif1
  if (buffer.length >= 12 && buffer.toString("ascii", 4, 8) === "ftyp") {
    const brand = buffer.toString("ascii", 8, 12)
    if (brand === "avif" || brand === "avis" || brand === "mif1") {
      return { ext: ".avif", mimeType: "image/avif" }
    }
  }
  return null
}

/**
 * Decodes and persists an inline base64 raster image to the app-owned
 * `chat-images` store using content-addressed naming. Returns `null` if the
 * payload is not a valid raster image or exceeds size limits.
 */
export function saveInlineBase64Image(input: {
  readonly data: string
  readonly mimeType?: string | null
  readonly dataDir?: string | null
}): SavedChatImage | null {
  const raw = input.data.trim()
  if (!raw || raw.length > MAX_INLINE_BASE64_CHARS) return null

  let base64Payload = raw
  const dataUriMatch = DATA_IMAGE_URI_PATTERN.exec(raw)
  if (dataUriMatch) {
    base64Payload = dataUriMatch[2]
  }
  const normalizedBase64 = base64Payload.replace(/\s+/g, "")
  if (!normalizedBase64 || normalizedBase64.length > MAX_INLINE_BASE64_CHARS) {
    return null
  }
  // Quick structural sanity check so plain prose never gets decoded into random bytes.
  if (!/^[A-Za-z0-9+/=_-]+$/.test(normalizedBase64)) return null

  const buffer = Buffer.from(normalizedBase64, "base64")
  if (buffer.length === 0 || buffer.length > MAX_INLINE_IMAGE_BYTES) {
    return null
  }

  const detected = sniffRasterImageFormat(buffer)
  if (!detected) return null

  try {
    const dir = resolveChatImagesDir(input.dataDir)
    fsSync.mkdirSync(dir, { recursive: true })
    const hash = createHash("sha256").update(buffer).digest("hex").slice(0, 32)
    const filePath = path.join(dir, `${hash}${detected.ext}`)
    if (!fsSync.existsSync(filePath)) {
      const tempPath = path.join(dir, `.tmp-${process.pid}-${randomUUID()}`)
      try {
        fsSync.writeFileSync(tempPath, buffer)
        fsSync.renameSync(tempPath, filePath)
      } catch (error) {
        try {
          fsSync.rmSync(tempPath, { force: true })
        } catch {
          // ignore temp cleanup failure
        }
        if (!fsSync.existsSync(filePath)) throw error
      }
    }
    return {
      path: filePath,
      mimeType: detected.mimeType,
      bytes: buffer.length,
    }
  } catch {
    return null
  }
}

function isCanonicalPathInside(root: string, candidate: string): boolean {
  const normalizedRoot =
    process.platform === "win32" ? root.toLowerCase() : root
  const normalizedCandidate =
    process.platform === "win32" ? candidate.toLowerCase() : candidate
  const relative = path.relative(normalizedRoot, normalizedCandidate)
  return (
    relative === "" ||
    (!relative.startsWith("..") && !path.isAbsolute(relative))
  )
}

/**
 * Fallback root authorization for `/workspace/read-binary` when reading
 * generated images that live outside a registered git workspace:
 *
 * 1. `<dataDir>/chat-images` — app-owned store for inline base64 provider outputs
 *    (allowed for both local desktop and authenticated paired clients).
 * 2. `~/.gemini/antigravity-cli/brain` and `~/.gemini/antigravity/brain` —
 *    Antigravity CLI artifact directories (local desktop requests ONLY).
 *
 * Strictly restricted to known raster image extensions so no logs, transcripts,
 * or arbitrary files in those directories can ever be read.
 */
export async function resolveAllowedImageBinaryRoot(input: {
  readonly dataDir?: string | null
  readonly requestedCwd: string
  readonly relativePath: string
  readonly allowAntigravityBrain: boolean
}): Promise<string | null> {
  if (!isAllowedChatImageExtension(input.relativePath)) return null
  if (!input.requestedCwd || !path.isAbsolute(input.requestedCwd)) return null

  const candidateRoots: string[] = []
  const dataDir = input.dataDir?.trim()
  if (dataDir) {
    candidateRoots.push(path.join(path.resolve(dataDir), "chat-images"))
  }
  if (input.allowAntigravityBrain) {
    const home = os.homedir()
    if (home) {
      candidateRoots.push(
        path.join(home, ".gemini", "antigravity-cli", "brain"),
        path.join(home, ".gemini", "antigravity", "brain")
      )
    }
  }
  if (candidateRoots.length === 0) return null

  const canonicalRequested = await fs
    .realpath(path.resolve(input.requestedCwd))
    .catch(() => null)
  if (!canonicalRequested) return null

  for (const root of candidateRoots) {
    const canonicalRoot = await fs.realpath(root).catch(() => null)
    if (
      canonicalRoot &&
      isCanonicalPathInside(canonicalRoot, canonicalRequested)
    ) {
      return canonicalRequested
    }
  }
  return null
}
