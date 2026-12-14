import { describe, expect, it } from "vitest"
import {
  extractImagesFromToolCall,
  extractImagesFromTools,
  extractMarkdownImageKeys,
  isImageFilePath,
  normalizeImagePath,
} from "./chat-images"

describe("chat-images", () => {
  it("recognizes image file paths and normalizes Windows & file:// paths", () => {
    expect(isImageFilePath("assets/hero.png")).toBe(true)
    expect(isImageFilePath("C:\\repo\\shot.webp")).toBe(true)
    expect(isImageFilePath("src/index.ts")).toBe(false)

    expect(normalizeImagePath("C:\\repo\\assets\\hero.png")).toBe(
      "C:/repo/assets/hero.png"
    )
    expect(normalizeImagePath("file:///C:/repo/a.png")).toBe("C:/repo/a.png")
  })

  it("extracts generating & completed images from Claude mcp__betterc0de__generate_image", () => {
    const running = extractImagesFromToolCall(
      {
        id: "t1",
        name: "mcp__betterc0de__generate_image",
        input: { prompt: "a blue rocket", save_path: "public/rocket.png" },
      },
      "/repo",
      { streaming: true }
    )
    expect(running).toHaveLength(1)
    expect(running[0]).toMatchObject({
      role: "generated",
      generating: true,
      path: "public/rocket.png",
      prompt: "a blue rocket",
    })

    const done = extractImagesFromToolCall(
      {
        id: "t1",
        name: "mcp__betterc0de__generate_image",
        state: "output-available",
        input: { prompt: "a blue rocket", save_path: "public/rocket.png" },
        output: JSON.stringify({
          ok: true,
          absolutePath: "/repo/public/rocket.png",
          relativePath: "public/rocket.png",
          bytes: 120_400,
        }),
      },
      "/repo"
    )
    expect(done).toHaveLength(1)
    expect(done[0]).toMatchObject({
      role: "generated",
      path: "/repo/public/rocket.png",
      bytes: 120_400,
      prompt: "a blue rocket",
    })
    expect(done[0]?.generating).toBeUndefined()
  })

  it("extracts images from Codex image_generation / view_image and Antigravity image-generator subagent", () => {
    const codexGen = extractImagesFromToolCall(
      {
        id: "c1",
        name: "image_generation",
        state: "output-available",
        input: { prompt: "neon logo" },
        output: {
          savedPath: "/repo/assets/logo.png",
          revisedPrompt: "minimalist neon logo",
        },
      },
      "/repo"
    )
    expect(codexGen[0]).toMatchObject({
      role: "generated",
      path: "/repo/assets/logo.png",
      prompt: "minimalist neon logo",
    })

    const agySubagent = extractImagesFromToolCall(
      {
        id: "a1",
        name: "invoke_subagent",
        state: "output-available",
        input: { TypeName: "image-generator", Prompt: "studio shot" },
        output: "Generated image saved to /Users/dev/assets/banana.png",
      },
      "/Users/dev"
    )
    expect(agySubagent[0]).toMatchObject({
      role: "generated",
      path: "/Users/dev/assets/banana.png",
    })
  })

  it.each(["image_generation", "imageGeneration"])(
    "prefers the app copy over the CLI savedPath for %s",
    (name) => {
      const savedPath =
        "C:/Users/test/.codex/generated_images/turn/exec-123.png"
      const path = "C:/Users/test/BetterC0de/chat-images/hero.png"
      const record = {
        savedPath,
        path,
        bytes: 2944558,
        images: [{ path, mimeType: "image/png" }],
      }
      for (const output of [record, JSON.stringify(record)]) {
        const images = extractImagesFromTools([{ id: "call", name, output }])
        expect(images).toHaveLength(1)
        expect(images[0]).toMatchObject({
          path,
          role: "generated",
          bytes: 2944558,
        })
      }
      const multiple = extractImagesFromToolCall({
        name,
        output: { ...record, images: [{ path }, { path: "/repo/second.png" }] },
      })
      expect(multiple.map((image) => image.path)).toEqual([
        path,
        "/repo/second.png",
      ])
      expect(
        extractImagesFromToolCall({
          name,
          output: { savedPath, images: [{}] },
        })[0]?.path
      ).toBe(savedPath)
    }
  )

  it("dedupes images across tools and suppresses images already embedded in Markdown", () => {
    const tools = [
      {
        id: "t1",
        name: "mcp__betterc0de__generate_image",
        state: "output-available",
        input: { prompt: "hero", save_path: "assets/hero.png" },
        output: JSON.stringify({
          ok: true,
          absolutePath: "/repo/assets/hero.png",
          bytes: 5000,
        }),
      },
      {
        id: "t2",
        name: "Read",
        state: "output-available",
        input: { file_path: "/repo/assets/hero.png" },
      },
    ]
    const list = extractImagesFromTools(tools, "/repo")
    expect(list).toHaveLength(1)
    expect(list[0]?.role).toBe("generated")

    const mdKeys = extractMarkdownImageKeys(
      "Look: ![Hero](assets/hero.png)",
      "/repo"
    )
    expect(mdKeys.has(list[0]!.id) || mdKeys.has("leaf:hero.png")).toBe(true)

    const dedupedAgainstMd = extractImagesFromTools(tools, "/repo", {
      excludeMarkdownContent: "Look: ![Hero](assets/hero.png)",
    })
    expect(dedupedAgainstMd).toHaveLength(0)
  })
})
