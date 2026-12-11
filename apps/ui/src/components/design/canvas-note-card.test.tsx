import { describe, expect, it, vi } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { createCanvasNote, type CanvasNote } from "@/lib/canvas-notes"
import { CanvasNoteCard } from "./canvas-note-card"

function render(patch: Partial<CanvasNote> = {}, autoFocus = false) {
  const note = { ...createCanvasNote({ x: 0, y: 0 }), ...patch }
  return renderToStaticMarkup(
    <CanvasNoteCard
      note={note}
      origin={{ x: 0, y: 0 }}
      targets={[]}
      panActive={false}
      zoom={1}
      autoFocus={autoFocus}
      onChange={vi.fn()}
      onRemove={vi.fn()}
      onDuplicate={vi.fn()}
      onMoveStart={vi.fn()}
      onPin={vi.fn()}
      onUnpin={vi.fn()}
    />
  )
}

describe("CanvasNoteCard", () => {
  it("shows a written note as its lines, with boxes that can be ticked", () => {
    const html = render({ text: "# Plan\n- [ ] ship\n- [x] test\n- idea" })
    expect(html).not.toContain("<textarea")
    expect(html).toContain("Plan")
    expect(html).toContain('role="checkbox" aria-checked="false"')
    expect(html).toContain('role="checkbox" aria-checked="true"')
    expect(html).toContain("line-through")
    // The checklist's progress sits at the foot of the note.
    expect(html).toContain(">1/2<")
  })

  it("opens an empty or a just-added note ready to type", () => {
    expect(render()).toContain("<textarea")
    expect(render({ text: "words" }, true)).toContain("<textarea")
  })

  it("sets the words at the note's own size", () => {
    expect(render({ text: "big", size: "xl" })).toContain("text-[22px]")
  })

  it("offers duplicate and delete behind one menu, beside colour and size", () => {
    const html = render({ text: "x" })
    for (const label of [
      "Note colour",
      "Text size",
      "Add a checklist item",
      "Pin to a card",
      "More note actions",
    ])
      expect(html).toContain(`aria-label="${label}"`)
  })
})
