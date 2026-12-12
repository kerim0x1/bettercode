import { describe, expect, it, vi } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { CanvasSelectionBar } from "./canvas-selection-bar"

function render(canArrange: boolean, canDistribute: boolean) {
  return renderToStaticMarkup(
    <CanvasSelectionBar
      count={3}
      left={0}
      top={0}
      canArrange={canArrange}
      canDistribute={canDistribute}
      onAlign={vi.fn()}
      onDistribute={vi.fn()}
      onFrame={vi.fn()}
      onDuplicate={vi.fn()}
      onRemove={vi.fn()}
      onClear={vi.fn()}
    />
  )
}

describe("CanvasSelectionBar", () => {
  it("names the count and offers what only a selection of many can do", () => {
    const html = render(true, true)
    expect(html).toContain("3 selected")
    for (const label of [
      "Align left edges",
      "Align vertical centres",
      "Space evenly across",
      "Frame selection",
      "Duplicate",
      "Delete",
      "Clear selection",
    ])
      expect(html).toContain(`aria-label="${label}"`)
    expect(html).not.toContain('disabled=""')
  })

  it("greys out spacing until three things can move", () => {
    expect(render(true, false).match(/disabled=""/g)).toHaveLength(2)
    expect(render(false, false).match(/disabled=""/g)).toHaveLength(8)
  })
})
