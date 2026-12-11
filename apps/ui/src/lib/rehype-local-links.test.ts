import { describe, expect, it } from "vitest"
import {
  INLINE_DATA_IMAGE_PREFIX,
  LOCAL_IMAGE_PREFIX,
  LOCAL_LINK_PREFIX,
  inlineDataImageUrl,
  isLocalFileHref,
  localImagePath,
  localLinkPath,
  rehypeLocalLinks,
} from "./rehype-local-links"

describe("isLocalFileHref", () => {
  it("takes drive, absolute, file: and relative paths", () => {
    for (const href of [
      "C:/Users/me/candy-cane.png",
      "D:\\game\\Spiel starten.cmd",
      "/home/me/app/src/index.ts",
      "file:///C:/x/y.png",
      "src/app.ts",
      "./notes.md",
      "app.ts:12",
    ]) {
      expect(isLocalFileHref(href)).toBe(true)
    }
  })

  it("leaves web addresses, other schemes and anchors alone", () => {
    for (const href of [
      "https://example.com",
      "http://localhost:5173/",
      "mailto:a@b.c",
      "#top",
      "//cdn.example.com/x.js",
      "www.example.com",
      "",
    ]) {
      expect(isLocalFileHref(href)).toBe(false)
    }
  })
})

describe("localLinkPath", () => {
  it("reads back the path a rewritten link carries", () => {
    const path = "C:/Users/me/My Project/candy-cane.png"
    expect(
      localLinkPath(`${LOCAL_LINK_PREFIX}${encodeURIComponent(path)}`)
    ).toBe(path)
    expect(localLinkPath("#top")).toBeNull()
    expect(localLinkPath(undefined)).toBeNull()
    expect(localLinkPath(`${LOCAL_LINK_PREFIX}%E0%A4%A`)).toBeNull()
  })

  it("reads back rewritten local image paths via localImagePath", () => {
    const path = "C:/Users/me/My Project/hero.png"
    expect(
      localImagePath(`${LOCAL_IMAGE_PREFIX}${encodeURIComponent(path)}`)
    ).toBe(path)
    expect(localImagePath("https://example.com/a.png")).toBeNull()
    expect(localImagePath(undefined)).toBeNull()
  })

  it("rewrites local and raster data-URI images in HAST while leaving SVG data URIs blocked", () => {
    const pngData =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII="
    const svgData = "data:image/svg+xml;base64,PHN2Zy8+"
    const tree = {
      type: "root",
      children: [
        {
          type: "element",
          tagName: "img",
          properties: { src: "C:/Users/me/shot.png", alt: "shot" },
          children: [],
        },
        {
          type: "element",
          tagName: "img",
          properties: { src: pngData, alt: "png" },
          children: [],
        },
        {
          type: "element",
          tagName: "img",
          properties: { src: svgData, alt: "svg" },
          children: [],
        },
      ],
    }

    rehypeLocalLinks()(tree)

    const localSrc = tree.children[0]!.properties.src
    expect(localSrc.startsWith(LOCAL_IMAGE_PREFIX)).toBe(true)
    expect(localImagePath(localSrc)).toBe("C:/Users/me/shot.png")

    const dataSrc = tree.children[1]!.properties.src
    expect(dataSrc.startsWith(INLINE_DATA_IMAGE_PREFIX)).toBe(true)
    expect(inlineDataImageUrl(dataSrc)).toBe(pngData)

    // SVG data URIs must NOT be smuggled past Streamdown's sanitizer.
    expect(tree.children[2]!.properties.src).toBe(svgData)
  })
})
