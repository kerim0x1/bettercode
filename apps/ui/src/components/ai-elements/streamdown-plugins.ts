import { useEffect, useState } from "react"
import { cjk } from "@streamdown/cjk"

/**
 * Streamdown plugin set, with the heavy renderers loaded lazily.
 *
 * Three plugins carry libraries most sessions never need before the first frame:
 * `@streamdown/code` pulls shiki (~290 bundled TextMate grammars),
 * `@streamdown/math` pulls katex (~250 KB), and `@streamdown/mermaid` pulls
 * mermaid's wrapper + diagram glue (~800 KB). Importing any of them statically
 * put all of it on the launch critical path for every user, including one who
 * never opens a chat containing code, math, or a diagram.
 *
 * Loading them after mount costs nothing visible: until they resolve, code
 * fences and diagrams render as plain preformatted text and formulas as their
 * source — the same progressive behaviour the code block itself already has.
 *
 * `cjk` stays eager because it is small and affects prose typography directly.
 */
const BASE_PLUGINS = { cjk }

type StreamdownPlugins = typeof BASE_PLUGINS & {
  code?: Awaited<typeof import("@streamdown/code")>["code"]
  math?: Awaited<typeof import("@streamdown/math")>["math"]
  mermaid?: Awaited<typeof import("@streamdown/mermaid")>["mermaid"]
}

/**
 * One import and one resolved object shared by every message on screen —
 * per-component imports would each allocate a new plugins object and defeat
 * the memo comparison on the message renderer.
 */
let resolvedPlugins: StreamdownPlugins = BASE_PLUGINS
let loadPromise: Promise<void> | null = null
const listeners = new Set<(plugins: StreamdownPlugins) => void>()

function loadDeferredPlugins(): void {
  if (loadPromise) return
  // `allSettled`, not `all`: a failed highlighter must not also cost the reader
  // their formulas or diagrams, and vice versa.
  loadPromise = Promise.allSettled([
    import("@streamdown/code"),
    import("@streamdown/math"),
    import("@streamdown/mermaid"),
  ]).then(([codeResult, mathResult, mermaidResult]) => {
    const next: StreamdownPlugins = { ...BASE_PLUGINS }
    if (codeResult.status === "fulfilled") next.code = codeResult.value.code
    if (mathResult.status === "fulfilled") next.math = mathResult.value.math
    if (mermaidResult.status === "fulfilled") {
      next.mermaid = mermaidResult.value.mermaid
    }
    resolvedPlugins = next
    for (const listener of listeners) listener(resolvedPlugins)
  })
}

export function useStreamdownPlugins(): StreamdownPlugins {
  const [plugins, setPlugins] = useState(resolvedPlugins)
  useEffect(() => {
    if (resolvedPlugins !== plugins) setPlugins(resolvedPlugins)
    listeners.add(setPlugins)
    loadDeferredPlugins()
    return () => {
      listeners.delete(setPlugins)
    }
    // Subscribing once per mount is the point; `plugins` is only read to
    // catch a load that finished between render and effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return plugins
}

/**
 * Warms the chunks once the app is idle so the plain-text phase is over before
 * a transcript is on screen.
 */
export function prefetchStreamdownCodePlugin(): void {
  loadDeferredPlugins()
}
