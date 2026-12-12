import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { describe, expect, it } from "vitest"
import {
  isAllowedChatImageExtension,
  resolveAllowedImageBinaryRoot,
  saveInlineBase64Image,
} from "./chat-images"

// Minimal valid 1x1 transparent PNG (67 bytes).
const ONE_PIXEL_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII="

describe("chat-images", () => {
  it("persists valid inline PNG images content-addressed and rejects non-images", async () => {
    const dataDir = await fs.mkdtemp(
      path.join(os.tmpdir(), "bc0de-chat-images-")
    )
    try {
      const first = saveInlineBase64Image({
        data: ONE_PIXEL_PNG_BASE64,
        mimeType: "image/png",
        dataDir,
      })
      expect(first).not.toBeNull()
      expect(first?.mimeType).toBe("image/png")
      expect(first?.bytes).toBe(68)
      expect(first?.path.endsWith(".png")).toBe(true)

      // Data-URI form of the exact same bytes resolves to the same content-addressed file.
      const second = saveInlineBase64Image({
        data: `data:image/png;base64,${ONE_PIXEL_PNG_BASE64}`,
        dataDir,
      })
      expect(second?.path).toBe(first?.path)

      // Non-image payloads are rejected so arbitrary files can never be written.
      const nonImage = saveInlineBase64Image({
        data: Buffer.from("<script>alert(1)</script>").toString("base64"),
        mimeType: "image/png",
        dataDir,
      })
      expect(nonImage).toBeNull()
    } finally {
      await fs.rm(dataDir, { recursive: true, force: true })
    }
  })

  it("authorizes chat-images binary reads only for raster image extensions", async () => {
    const dataDir = await fs.mkdtemp(
      path.join(os.tmpdir(), "bc0de-chat-images-auth-")
    )
    const outside = await fs.mkdtemp(
      path.join(os.tmpdir(), "bc0de-chat-images-outside-")
    )
    try {
      const saved = saveInlineBase64Image({
        data: ONE_PIXEL_PNG_BASE64,
        dataDir,
      })
      expect(saved).not.toBeNull()
      const imagesDir = path.dirname(saved!.path)
      const fileName = path.basename(saved!.path)

      const allowed = await resolveAllowedImageBinaryRoot({
        dataDir,
        requestedCwd: imagesDir,
        relativePath: fileName,
        allowAntigravityBrain: false,
      })
      expect(allowed).toBe(await fs.realpath(imagesDir))

      // Non-image files inside chat-images stay blocked.
      expect(
        await resolveAllowedImageBinaryRoot({
          dataDir,
          requestedCwd: imagesDir,
          relativePath: "secret.txt",
          allowAntigravityBrain: true,
        })
      ).toBeNull()

      // Arbitrary outside directories stay blocked even for .png extensions.
      expect(
        await resolveAllowedImageBinaryRoot({
          dataDir,
          requestedCwd: outside,
          relativePath: "leak.png",
          allowAntigravityBrain: true,
        })
      ).toBeNull()

      expect(isAllowedChatImageExtension("hero.webp")).toBe(true)
      expect(isAllowedChatImageExtension("notes.md")).toBe(false)
    } finally {
      await fs.rm(dataDir, { recursive: true, force: true })
      await fs.rm(outside, { recursive: true, force: true })
    }
  })
})
