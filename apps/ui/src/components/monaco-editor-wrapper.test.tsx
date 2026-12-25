// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { loader } from "@monaco-editor/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { useEditorStore } from "@/lib/editor-store"
import { MonacoEditorWrapper } from "./monaco-editor-wrapper"

vi.mock("@/lib/monaco-setup", () => ({}))
vi.mock("@/components/theme-provider", () => ({
  useTheme: () => ({ theme: "dark" }),
}))

/** Answers every call and property that the test does not care about. */
function anything(known: object = {}): never {
  const proxy: object = new Proxy(function () {}, {
    get: (_target, key) =>
      key in known
        ? known[key as keyof typeof known]
        : key === "then" || typeof key === "symbol"
          ? undefined
          : anything(),
    apply: () => anything(),
  })
  return proxy as never
}

/** A model with the undo stack that the real one keeps. */
class Model {
  disposed = false
  undo: string[] = []
  listeners = new Set<() => void>()
  text: string
  readonly uri: ReturnType<typeof uri>
  constructor(text: string, id: ReturnType<typeof uri>) {
    this.text = text
    this.uri = id
  }
  getValue = (endOfLine?: number) =>
    endOfLine ? this.text.replace(/\r\n/g, "\n") : this.text
  isDisposed = () => this.disposed
  dispose = () => {
    this.disposed = true
    models.delete(this.uri.toString())
  }
  getFullModelRange = () => null
  pushStackElement = () => {}
  pushEditOperations = (_before: unknown, edits: { text: string }[]) =>
    this.write(edits[0]!.text)
  write(text: string) {
    this.undo.push(this.text)
    this.text = text
    for (const listener of this.listeners) listener()
  }
}
const models = new Map<string, Model>()
const editors = new Set<{ getModel: () => Model | null }>()
const uri = (value: string) => ({
  scheme: "file",
  path: value,
  toString: () => value,
})
const monaco = anything({
  Uri: { parse: uri },
  editor: anything({
    EndOfLinePreference: { LF: 1 },
    getModel: (id: object) => models.get(String(id)) ?? null,
    getModels: () => [...models.values()],
    getEditors: () => [...editors],
    createModel: (
      text: string,
      _language: string,
      id: ReturnType<typeof uri>
    ) => {
      const model = new Model(text, id)
      models.set(String(id), model)
      return model
    },
    create: (_element: Element, options: { model: Model }) => {
      const model = options.model
      const editor = anything({
        getModel: () => model,
        getValue: () => model.text,
        getDomNode: () => null,
        onDidChangeModelContent: (listener: () => void) => {
          model.listeners.add(listener)
          return { dispose: () => model.listeners.delete(listener) }
        },
        dispose: () => editors.delete(editor),
      }) as { getModel: () => Model }
      editors.add(editor)
      return editor
    },
  }),
})

const editorState = useEditorStore.getState()
const changed = vi.fn()
let host: HTMLElement
let root: Root
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  loader.config({ monaco })
  useEditorStore.setState({
    tabs: [{ id: "a", filePath: "/work/a.ts", fileName: "a.ts" }],
  } as unknown as Partial<typeof editorState>)
  host = document.body.appendChild(document.createElement("section"))
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  models.clear()
  useEditorStore.setState(editorState, true)
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

async function show(value: string | null) {
  await act(async () => {
    root.render(
      value === null ? null : (
        <MonacoEditorWrapper
          filePath="/work/a.ts"
          language="typescript"
          value={value}
          onChange={changed}
          onSave={vi.fn()}
        />
      )
    )
  })
  // The library loads Monaco, and models are released, after the render.
  await act(() => new Promise((resolve) => setTimeout(resolve, 5)))
}
const model = () => [...models.values()][0]

it("keeps the undo history of an open tab while its editor is away", async () => {
  await show("one")
  const first = model()!
  act(() => first.write("two"))
  expect(changed).toHaveBeenLastCalledWith("two")

  await show(null)
  expect(first.disposed).toBe(false)
  await show("two")
  expect(model()).toBe(first)
  expect(first.undo).toEqual(["one"])
})

it("shows the text that a tab got while its editor was away", async () => {
  await show("one\r\nend")
  const first = model()!
  await show(null)
  await show("one\nend")
  // Monaco has its own line endings; they are no change.
  expect(first.undo).toEqual([])

  await show(null)
  await show("written by the agent")
  expect(model()).toBe(first)
  expect(first.text).toBe("written by the agent")
  expect(first.undo).toHaveLength(1)
  expect(changed).not.toHaveBeenCalled()
})

it("releases the model of a file that no tab shows", async () => {
  useEditorStore.setState({ tabs: [] })
  await show("one")
  const first = model()!
  await show(null)
  expect(first.disposed).toBe(true)
})
