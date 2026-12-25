// @vitest-environment jsdom
import { act, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import type { BundledLanguage } from "shiki"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { CodeBlockContent, useHighlightedTokens } from "./code-block"

const { codeToTokens } = vi.hoisted(() => ({
  codeToTokens: vi.fn((code: string) => ({
    bg: "white",
    fg: "black",
    tokens: code
      .split("\n")
      .map((content) => [{ content, color: "red", offset: 0 }]),
  })),
}))
vi.mock("@/lib/shiki-highlighter", () => ({
  getHighlighter: async () => ({
    highlighter: { codeToTokens },
    language: "ts",
  }),
}))

const TS = "typescript" as BundledLanguage
const environment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
let host: HTMLElement
let root: Root

beforeEach(() => {
  environment.IS_REACT_ACT_ENVIRONMENT = true
  codeToTokens.mockClear()
  host = document.createElement("div")
  root = createRoot(host)
})
afterEach(async () => {
  environment.IS_REACT_ACT_ENVIRONMENT = true
  await act(async () => root.unmount())
})

function Tokens({ code }: { code: string }) {
  const tokens = useHighlightedTokens(code, TS)
  return (
    <pre data-highlighted={tokens !== null}>
      {tokens?.flat().map((token) => token.content)}
    </pre>
  )
}

const show = (node: ReactNode) => act(async () => root.render(node))

it("does not show the text of another block with the same start, end and length", async () => {
  const file = (timeout: number) =>
    `${"a".repeat(120)}\ntimeout: ${timeout}\n${"b".repeat(120)}`
  await show(<Tokens code={file(5000)} />)
  expect(host.textContent).toContain("timeout: 5000")
  await show(
    <>
      <Tokens code={file(3000)} />
      <CodeBlockContent code={file(4000)} language={TS} />
    </>
  )
  expect(host.textContent).toContain("timeout: 3000")
  expect(host.textContent).toContain("timeout: 4000")
  expect(host.textContent).not.toContain("timeout: 5000")
})

it("highlights a block once, also when it is shown twice", async () => {
  await show(
    <>
      <Tokens code="const once = 1" />
      <CodeBlockContent code="const once = 1" language={TS} />
    </>
  )
  expect(host.querySelector("[data-highlighted=true]")).not.toBeNull()
  expect(host.querySelector<HTMLElement>("code span span")?.style.color).toBe(
    "red"
  )
  expect(codeToTokens).toHaveBeenCalledTimes(1)
})

it("colors a block whose tokens were ready before its effect ran", async () => {
  // Outside act() React runs effects in a later task, after the microtasks of
  // a highlighter that is already loaded.
  environment.IS_REACT_ACT_ENVIRONMENT = false
  root.render(
    <>
      <Tokens code="const late = 1" />
      <CodeBlockContent code="const late = 2" language={TS} />
    </>
  )
  await vi.waitFor(() => {
    expect(host.querySelector("[data-highlighted=true]")).not.toBeNull()
    expect(host.querySelector<HTMLElement>("code span span")?.style.color).toBe(
      "red"
    )
  })
})
