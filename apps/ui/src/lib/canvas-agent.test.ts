import { describe, expect, it } from "vitest"
import {
  canvasAgentSelection,
  createCanvasBatch,
  type CanvasBoard,
} from "./canvas-agent"
import { createCanvasObject } from "./canvas-objects"
import { createCanvasNote, pinNote } from "./canvas-notes"

const origin = { x: 100, y: 200 }
const cards = new Map([
  ["private-project", { ...origin, width: 300, height: 500 }],
])
const note = { ...createCanvasNote({ x: 125, y: 250 }), text: "Picked note" }
const board: CanvasBoard = {
  notes: [pinNote(note, origin, "private-project", cards)],
  objects: [
    createCanvasObject("shape", origin, { text: "Other object" }),
    createCanvasObject("task", origin, { title: "Locked task", locked: true }),
    createCanvasObject("embed", origin, { url: "https://private.test/path" }),
    createCanvasObject("image", origin, { assetId: "asset-secret" }),
  ],
  connections: [],
}
const selection = canvasAgentSelection(
  board,
  new Set([
    `note:${note.id}`,
    ...board.objects.slice(1).map((item) => `object:${item.id}`),
  ]),
  cards
)
const add = {
  op: "add",
  kind: "shape",
  id: "a",
  x: 320,
  y: 0,
  text: "Continue",
  shape: "ellipse",
  color: "amber",
}
const fence = (token: string, ...actions: unknown[]) =>
  [
    "```canvas-edit",
    JSON.stringify({ request: token }),
    ...actions.map((action) => JSON.stringify(action)),
    "```",
  ].join("\n")

describe("Canvas action batches", () => {
  it("only sends selected editable text and relative geometry, without persistent ids", () => {
    const { prompt } = createCanvasBatch(board, selection, cards)
    expect(selection.size).toBe(1)
    expect(prompt).toContain('"text":"Picked note","x":0,"y":0')
    for (const secret of [
      "Locked task",
      "Other object",
      "private-project",
      "private.test",
      "asset-secret",
      note.id,
    ])
      expect(prompt).not.toContain(secret)
  })

  it("streams each complete action once, keeps pinned offsets and commits connections together", () => {
    const { token, read } = createCanvasBatch(board, selection, cards)
    const text = fence(
      token,
      add,
      { op: "edit", id: "s1", x: 20, y: 12, text: "Updated" },
      { op: "connect", from: "s1", to: "a" }
    )
    const prefix = text.split("\n").slice(0, 3).join("\n") + "\n"
    expect(read("```")?.steps).toHaveLength(0)
    expect(read(prefix.slice(0, -2))?.steps).toHaveLength(0)
    expect(read(prefix)?.steps).toHaveLength(1)
    expect(read(prefix)?.board).toBeNull()
    const result = read(text)
    expect(result?.steps.map((step) => step.label)).toEqual([
      "Add shape",
      "Edit note",
      "Connect",
    ])
    expect(result?.board?.notes[0]).toMatchObject({
      text: "Updated",
      pinOffset: { x: 45, y: 62 },
    })
    const shape = result?.board?.objects.at(-1)
    expect(shape).toMatchObject({
      kind: "shape",
      shape: "ellipse",
      x: 445,
      y: 250,
      fill: "amber",
    })
    expect(shape?.id).not.toBe("a")
    expect(result?.board?.connections).toMatchObject([
      { from: { id: note.id }, to: { id: shape?.id } },
    ])
    expect(board.connections).toEqual([])
    expect(board.notes[0].text).toBe("Picked note")
  })

  it("supports new native cards, text and frames in clear space next to projects", () => {
    const { token, read } = createCanvasBatch(board, new Map(), cards)
    const result = read(
      fence(
        token,
        ...["frame", "text", "note", "task"].map((kind, i) => ({
          op: "add",
          id: kind,
          kind,
          x: i * 300,
          y: 0,
          text: kind,
        }))
      )
    )
    expect(result?.board?.objects.slice(-3).map((item) => item.kind)).toEqual([
      "frame",
      "text",
      "task",
    ])
    expect(result?.board?.notes.at(-1)).toMatchObject({ text: "note" })
    expect(result?.steps[0].rect.x).toBeGreaterThan(400)
  })

  it("rejects authentication mismatches, quoted content, nested code, rewrites and oversized batches", () => {
    const batch = createCanvasBatch(board, selection, cards)
    const valid = fence(batch.token, add)
    for (const prefix of [
      "> ",
      "    ",
      "Example\n",
      "```markdown\n",
      "```canvas-edit \n",
    ]) {
      expect(batch.read(prefix + valid)).toBeNull()
    }
    expect(createCanvasBatch(board, selection, cards).read(valid)).toBeNull()
    const limit = createCanvasBatch(board, selection, cards)
    expect(
      limit.read(
        fence(
          limit.token,
          ...Array.from({ length: 33 }, (_, i) => ({ ...add, id: "id" + i }))
        )
      )
    ).toBeNull()
    expect(batch.read(valid.slice(0, -3))?.steps.length).toBe(1)
    expect(batch.read(valid.replace("Continue", "Rewritten"))).toBeNull()
  })

  it.each([
    { ...add, kind: "embed", id: "b" },
    { ...add, id: "b", src: "https://unsafe.test" },
    { ...add, id: "b", x: 1e9 },
    { ...add, id: "b", color: "url(untrusted)" },
    { ...add, id: "a" },
    { ...add, id: "s1" },
    { op: "edit", id: board.objects[0].id, text: "Changed" },
    { op: "remove", id: "s1" },
    { op: "connect", from: "s1", to: "bad" },
  ])(
    "rejects a whole batch with an invalid or unauthorized action %j",
    (action) => {
      const { token, read } = createCanvasBatch(board, selection, cards)
      expect(read(fence(token, add, action))).toBeNull()
    }
  )
})
