import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { FileGlyph } from "./patch-ui"

describe("workspace Material icons", () => {
  it.each([
    ["src/view.tsx", "react_ts"],
    ["C:\\repo\\styles\\theme.CSS", "css"],
    ["public/index.html", "html"],
    ["package.json", "nodejs"],
    ["models.d.ts", "typescript-def"],
    ["LICENSE.unknownextension", "file"],
    ["src/", "folder-src"],
    ["C:\\repo\\.github\\workflows\\", "folder-gh-workflows"],
    ["folder.with.dots/", "folder"],
  ])("renders a decorative local icon for %s", (path, icon) => {
    const markup = renderToStaticMarkup(<FileGlyph name={path} />)
    expect(markup).toContain('src="/file-icons/' + icon + '.svg"')
    expect(markup).toContain('alt=""')
    expect(markup).toContain('draggable="false"')
    expect(markup).not.toContain("<span")
  })

  it("uses the expanded folder variant and supports named project roots", () => {
    const markup = renderToStaticMarkup(
      <>
        <FileGlyph name="src" folder />
        <FileGlyph name="src" folder expanded />
        <FileGlyph name="my-project" root expanded />
        <FileGlyph name="C:\\repo\\docs" root />
      </>
    )
    expect(markup).toContain('src="/file-icons/folder-src.svg"')
    expect(markup).toContain('src="/file-icons/folder-src-open.svg"')
    expect(markup).toContain('src="/file-icons/folder-root-open.svg"')
    expect(markup).toContain('src="/file-icons/folder-docs.svg"')
  })
})
