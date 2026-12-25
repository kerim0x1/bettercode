import type {
  OpenEditorContentSearch,
  OpenEditorContentSearchInput,
} from "./editor-content-search"

/** How long one pattern may search the open editors, all files together. */
export const EDITOR_REGEX_SEARCH_BUDGET_MS = 3_000

export type EditorRegexSearchReply =
  | { readonly data: OpenEditorContentSearch }
  | { readonly error: string }

/**
 * Searches the open editors for a regular expression in a worker. Some
 * patterns backtrack for minutes on one short line and cannot be interrupted,
 * so the worker is stopped when the budget is spent or `signal` aborts. An
 * aborted search never settles.
 */
export function searchOpenEditorsByRegex(
  { tabs, ...input }: OpenEditorContentSearchInput,
  signal: AbortSignal
): Promise<OpenEditorContentSearch> {
  if (tabs.length === 0)
    return Promise.resolve({ results: [], searchedPathKeys: new Set() })
  return new Promise((resolve, reject) => {
    const worker = new Worker(
      new URL("./editor-regex-search.worker.ts", import.meta.url),
      { type: "module", name: "editor-regex-search" }
    )
    const stop = () => {
      clearTimeout(timer)
      signal.removeEventListener("abort", stop)
      worker.terminate()
    }
    const timer = setTimeout(() => {
      stop()
      reject(
        new Error(
          "This pattern takes too long to search the open files. Try a simpler one."
        )
      )
    }, EDITOR_REGEX_SEARCH_BUDGET_MS)
    signal.addEventListener("abort", stop)
    worker.onmessage = (event: MessageEvent<EditorRegexSearchReply>) => {
      stop()
      if ("error" in event.data) reject(new Error(event.data.error))
      else resolve(event.data.data)
    }
    worker.onerror = (event) => {
      event.preventDefault()
      stop()
      reject(
        new Error(event.message || "The search of the open files stopped.")
      )
    }
    worker.postMessage({
      ...input,
      // Without the other copies of the text a tab holds.
      tabs: tabs.map(
        ({ filePath, fileName, content, diff, fileKind, isLoading }) => ({
          filePath,
          fileName,
          content,
          diff,
          fileKind,
          isLoading,
        })
      ),
    } satisfies OpenEditorContentSearchInput)
  })
}
