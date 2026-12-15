import { describe, expect, it } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { ChatImageGallery } from "./chat-image-gallery"

describe("ChatImageGallery", () => {
  it("renders a completed image card with role badge, filename, and action buttons", () => {
    const html = renderToStaticMarkup(
      <ChatImageGallery
        images={[
          {
            id: "url:https://example.com/hero.png",
            url: "https://example.com/hero.png",
            bytes: 153_600,
            prompt: "Cyberpunk neon skyline",
            alt: "Cyberpunk neon skyline",
            role: "generated",
          },
        ]}
      />
    )
    expect(html).toContain('data-slot="chat-image-gallery"')
    expect(html).toContain('data-slot="chat-image-card"')
    expect(html).toContain("Generated")
    expect(html).toContain("hero.png")
    expect(html).toContain("150 KB")
    expect(html).toContain('aria-label="Zoom hero.png"')
    expect(html).toContain('aria-label="Download hero.png"')
  })

  it("renders a live generating placeholder card with prompt and target filename", () => {
    const html = renderToStaticMarkup(
      <ChatImageGallery
        images={[
          {
            id: "tool-1:generating",
            path: "assets/cover.png",
            prompt: "Minimalist Swiss poster",
            role: "generated",
            generating: true,
            startedAtMs: Date.now() - 2500,
          },
        ]}
      />
    )
    expect(html).toContain('data-slot="chat-image-generating"')
    expect(html).toContain("Generating image")
    expect(html).toContain("Minimalist Swiss poster")
    expect(html).toContain("cover.png")
  })

  it("keeps storage IDs out of the visible caption and offers a retry for an unavailable image", () => {
    const file = "exec-58f79952-50ac-4387-8005-0016c6f98c53.png"
    const html = renderToStaticMarkup(
      <ChatImageGallery
        images={[
          { id: "1", role: "generated", url: "https://example.com/" + file },
          { id: "2", role: "generated" },
        ]}
      />
    )
    expect(html.replace(/<[^>]+>/g, "")).not.toContain(file)
    expect(html).toContain("Image unavailable")
    expect(html).toContain("Retry")
    expect(html).toContain("PNG")
  })

  it("switches to a responsive multi-column grid for multiple images", () => {
    const html = renderToStaticMarkup(
      <ChatImageGallery
        images={[
          {
            id: "url:https://example.com/one.png",
            url: "https://example.com/one.png",
            role: "generated",
          },
          {
            id: "url:https://example.com/two.png",
            url: "https://example.com/two.png",
            role: "edited",
          },
        ]}
      />
    )
    expect(html).toContain("grid gap-2.5")
    expect(html.match(/data-slot="chat-image-card"/g)).toHaveLength(2)
    expect(html).toContain("one.png")
    expect(html).toContain("two.png")
    expect(html).toContain("Generated")
    expect(html).toContain("Edited")
  })
})
