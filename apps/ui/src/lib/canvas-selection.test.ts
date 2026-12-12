import { describe, expect, it } from "vitest"
import { createCanvasNote, type CanvasNote } from "@/lib/canvas-notes"
import { createCanvasObject, type CanvasObject } from "@/lib/canvas-objects"
import {
  alignRects,
  boundsOf,
  clipboardKeys,
  clipboardText,
  cloneClipboard,
  distributeRects,
  itemsInMarquee,
  movingGroup,
  parseSelectionKey,
  readClipboard,
  snapRect,
  toggleSelection,
  writeClipboard,
} from "@/lib/canvas-selection"

function object(
  kind: CanvasObject["kind"],
  id: string,
  x: number,
  y: number,
  patch: Partial<CanvasObject> = {}
): CanvasObject {
  return { ...createCanvasObject(kind, { x, y }), id, ...patch } as CanvasObject
}

function note(id: string, x: number, y: number): CanvasNote {
  return { ...createCanvasNote({ x, y }), id }
}

const frame = object("frame", "frame", 0, 0)
const inside = object("text", "inside", 40, 40)
const lockedInside = object("shape", "locked-inside", 60, 120, {
  locked: true,
})
const far = object("text", "far", 2000, 2000)
const lockedFar = object("text", "locked-far", 2400, 2000, { locked: true })
const looseNote = note("note", 30, 200)
const objects = [frame, inside, lockedInside, far, lockedFar]

describe("selection keys", () => {
  it("read back what they name, and nothing else", () => {
    expect(parseSelectionKey("object:a:b")).toEqual({
      kind: "object",
      id: "a:b",
    })
    expect(parseSelectionKey("card:a")).toBeNull()
    expect(parseSelectionKey("plain")).toBeNull()
  })

  it("toggle one key in or out", () => {
    expect(toggleSelection(["a", "b"], "a")).toEqual(["b"])
    expect(toggleSelection(["a"], "b")).toEqual(["a", "b"])
  })
})

describe("movingGroup", () => {
  it("lets a frame carry everything inside it, locked or not", () => {
    const group = movingGroup({ kind: "object", id: "frame" }, [], objects, [
      looseNote,
    ])
    expect([...group.objects].sort()).toEqual(["inside", "locked-inside"])
    expect([...group.notes]).toEqual(["note"])
  })

  it("moves the rest of the selection but leaves picked locked objects", () => {
    const group = movingGroup(
      { kind: "object", id: "far" },
      ["object:far", "object:locked-far", "note:note"],
      objects,
      [looseNote]
    )
    expect([...group.objects]).toEqual([])
    expect([...group.notes]).toEqual(["note"])
  })

  it("moves the lead alone when it is not part of the selection", () => {
    const group = movingGroup(
      { kind: "note", id: "note" },
      ["object:far"],
      objects,
      [looseNote]
    )
    expect(group.objects.size + group.notes.size).toBe(0)
  })
})

describe("itemsInMarquee", () => {
  it("picks what it touches, but a frame only when taken whole", () => {
    expect(
      itemsInMarquee({ x: 10, y: 10, width: 100, height: 100 }, [
        { key: "touched", x: 90, y: 90, width: 50, height: 50 },
        {
          key: "frame-crossed",
          x: 0,
          y: 0,
          width: 400,
          height: 400,
          frame: true,
        },
        {
          key: "frame-whole",
          x: 20,
          y: 20,
          width: 50,
          height: 50,
          frame: true,
        },
        { key: "missed", x: 300, y: 300, width: 10, height: 10 },
      ])
    ).toEqual(["touched", "frame-whole"])
  })
})

const row = [
  { key: "a", x: 0, y: 0, width: 100, height: 50 },
  { key: "b", x: 200, y: 30, width: 60, height: 60 },
  { key: "c", x: 500, y: 10, width: 40, height: 20 },
]

describe("alignRects", () => {
  it("lines items up on the selection's own edges and centres", () => {
    expect(Object.fromEntries(alignRects(row, "left"))).toEqual({
      a: { x: 0, y: 0 },
      b: { x: 0, y: 30 },
      c: { x: 0, y: 10 },
    })
    expect(Object.fromEntries(alignRects(row, "right"))).toMatchObject({
      a: { x: 440 },
      c: { x: 500 },
    })
    expect(Object.fromEntries(alignRects(row, "middle"))).toMatchObject({
      a: { y: 20 },
      b: { y: 15 },
      c: { y: 35 },
    })
  })
})

describe("distributeRects", () => {
  it("evens the gaps and keeps the outermost two where they are", () => {
    expect(Object.fromEntries(distributeRects(row, "horizontal"))).toEqual({
      a: { x: 0, y: 0 },
      b: { x: 270, y: 30 },
      c: { x: 500, y: 10 },
    })
  })

  it("has nothing to do with fewer than three", () => {
    expect(distributeRects(row.slice(0, 2), "vertical").size).toBe(0)
  })
})

describe("snapRect", () => {
  it("pulls onto the nearest edge on each axis and draws the guides", () => {
    const snap = snapRect(
      { x: 103, y: 400, width: 50, height: 50 },
      [
        { x: 100, y: 0, width: 80, height: 40 },
        { x: 0, y: 402, width: 20, height: 20 },
      ],
      6
    )
    expect(snap.dx).toBe(-3)
    expect(snap.dy).toBe(2)
    expect(snap.guides).toEqual([
      { axis: "x", at: 100, from: 0, to: 452 },
      { axis: "y", at: 402, from: 0, to: 150 },
    ])
  })

  it("leaves a rectangle alone when nothing is close enough", () => {
    expect(
      snapRect(
        { x: 300, y: 300, width: 10, height: 10 },
        [{ x: 0, y: 0, width: 50, height: 50 }],
        6
      )
    ).toEqual({ dx: 0, dy: 0, guides: [] })
  })
})

describe("clipboard", () => {
  const pinned: CanvasNote = {
    ...note("pinned", 5, 5),
    pinnedTo: "thread",
    pinOffset: { x: 1, y: 2 },
  }
  const clip = writeClipboard(
    [frame, inside],
    [pinned],
    [
      {
        id: "kept",
        from: { kind: "object", id: "frame" },
        to: { kind: "note", id: "pinned" },
      },
      {
        id: "dropped",
        from: { kind: "object", id: "frame" },
        to: { kind: "card", id: "thread" },
      },
    ]
  )

  it("keeps only the lines between copied things, and unpins notes", () => {
    expect(clip.connections.map((edge) => edge.id)).toEqual(["kept"])
    expect(clip.notes[0].pinnedTo).toBeUndefined()
    expect(clip.notes[0].pinOffset).toBeUndefined()
  })

  it("reads its own payload back and nothing else", () => {
    const back = readClipboard(JSON.stringify(clip))
    expect(back?.objects).toHaveLength(2)
    expect(back?.notes).toHaveLength(1)
    expect(back?.connections).toHaveLength(1)
    expect(readClipboard("not json")).toBeNull()
    expect(readClipboard(JSON.stringify({ version: 2 }))).toBeNull()
  })

  it("pastes fresh, unlocked copies with their lines rewired", () => {
    let next = 0
    const copy = cloneClipboard(
      { ...clip, objects: [{ ...frame, locked: true }, inside] },
      { x: 24, y: 24 },
      () => `id${++next}`
    )
    expect(copy.objects.map((item) => [item.id, item.x, item.locked])).toEqual([
      ["id1", 24, false],
      ["id2", 64, false],
    ])
    expect(copy.notes[0]).toMatchObject({ id: "id3", x: 29, y: 29 })
    expect(copy.connections).toEqual([
      {
        id: "edge-id4",
        from: { kind: "object", id: "id1" },
        to: { kind: "note", id: "id3" },
      },
    ])
    expect(clipboardKeys(copy)).toEqual([
      "object:id1",
      "object:id2",
      "note:id3",
    ])
  })

  it("leaves words for apps that cannot read the board", () => {
    expect(
      clipboardText(
        [{ ...inside, text: "Hello" } as CanvasObject, frame],
        [{ ...looseNote, text: "a note" }]
      )
    ).toBe("Hello\n\nFrame\n\na note")
  })
})

describe("boundsOf", () => {
  it("wraps every rectangle, and has nothing to wrap when empty", () => {
    expect(
      boundsOf([
        { x: 1, y: 2, width: 3, height: 4 },
        { x: -5, y: 10, width: 1, height: 1 },
      ])
    ).toEqual({ x: -5, y: 2, width: 9, height: 9 })
    expect(boundsOf([])).toBeNull()
  })
})
